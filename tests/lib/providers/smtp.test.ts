import { describe, it, expect, vi, beforeEach } from 'vitest';
import { sendEmail, isSafeEmailFailoverCondition } from '@/lib/email';
import type { EmailConfig } from '@/lib/notification-providers';

const mockSendMail = vi.fn();
const mockClose = vi.fn();
const mockOn = vi.fn();

vi.mock('nodemailer', () => ({
  default: {
    createTransport: vi.fn(() => ({
      sendMail: mockSendMail,
      close: mockClose,
      on: mockOn,
    })),
  },
  createTransport: vi.fn(() => ({
    sendMail: mockSendMail,
    close: mockClose,
    on: mockOn,
  })),
}));

vi.mock('@/lib/prisma', () => ({
  __esModule: true,
  default: {
    user: { findUnique: vi.fn() },
    incident: { findUnique: vi.fn() },
    notificationProvider: { findUnique: vi.fn(), findMany: vi.fn() },
  },
}));

vi.mock('@/lib/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

describe('SMTP Provider Transport Contract', () => {
  const validConfig: EmailConfig = {
    provider: 'smtp',
    enabled: true,
    host: 'smtp.internal.corp',
    port: 587,
    user: 'notifications@internal.corp',
    password: 'smtp_secure_password',
    fromEmail: 'noreply@internal.corp',
    secure: false,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delivers email successfully via SMTP and returns messageId', async () => {
    mockSendMail.mockResolvedValueOnce({
      messageId: '<smtp-msg-abc@internal.corp>',
    });

    const result = await sendEmail(
      {
        to: 'admin@internal.corp',
        subject: 'Backup Completed',
        html: '<p>Backup successful</p>',
      },
      validConfig
    );

    expect(result.success).toBe(true);
    expect(result.providerMessageId).toBe('<smtp-msg-abc@internal.corp>');
    expect(result.selectedProvider).toBe('smtp');
    expect(mockSendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'noreply@internal.corp',
        to: 'admin@internal.corp',
        subject: 'Backup Completed',
        html: '<p>Backup successful</p>',
      })
    );
  });

  it('fails early if SMTP host or port or credentials are missing', async () => {
    const incompleteConfig: EmailConfig = {
      provider: 'smtp',
      enabled: true,
      host: '',
      port: 0,
      user: '',
      password: '',
    };

    const result = await sendEmail(
      {
        to: 'admin@internal.corp',
        subject: 'Backup Completed',
        html: '<p>Backup successful</p>',
      },
      incompleteConfig
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('SMTP configuration incomplete');
    expect(mockSendMail).not.toHaveBeenCalled();
  });

  it('handles SMTP socket and network transmission errors', async () => {
    mockSendMail.mockRejectedValueOnce({
      message: 'connect ECONNREFUSED 10.0.0.5:587',
      code: 'ECONNREFUSED',
      command: 'CONN',
    });

    const result = await sendEmail(
      {
        to: 'admin@internal.corp',
        subject: 'Backup Completed',
        html: '<p>Backup successful</p>',
      },
      validConfig
    );

    expect(result.success).toBe(false);
    expect(result.errorCode).toBe('ECONNREFUSED');
    expect(result.error).toContain('connect ECONNREFUSED');
  });

  it('maps 429 SMTP responseCode with retryAfterMs', async () => {
    mockSendMail.mockRejectedValueOnce({
      message: 'Too many messages sent',
      responseCode: 429,
      code: 'EML429',
    });

    const result = await sendEmail(
      {
        to: 'admin@internal.corp',
        subject: 'Backup Completed',
        html: '<p>Backup successful</p>',
      },
      validConfig
    );

    expect(result.success).toBe(false);
    expect(result.statusCode).toBe(429);
    expect(result.retryAfterMs).toBe(60_000);
  });
  it.each(['CONNECT_TIMEOUT', 'GREETING_TIMEOUT', 'UPGRADE_TIMEOUT'])(
    'allows retry before SMTP submission at %s',
    async timeoutType => {
      mockSendMail.mockRejectedValueOnce({
        message: 'Timeout',
        code: 'ETIMEDOUT',
        command: 'CONN',
        timeoutType,
      });
      const result = await sendEmail(
        { to: 'admin@internal.corp', subject: 'x', html: '<p>x</p>' },
        validConfig
      );
      expect(result.errorCode).toBe('SMTP_SETUP_EXPIRED');
      expect(isSafeEmailFailoverCondition(result)).toBe(true);
    }
  );

  it.each([
    ['CONN', 'SOCKET_TIMEOUT'],
    ['CONN', undefined],
    ['DATA', 'CONNECT_TIMEOUT'],
  ])('keeps ambiguous SMTP failures fenced at %s / %s', async (command, timeoutType) => {
    mockSendMail.mockRejectedValueOnce({
      message: 'Timeout',
      code: 'ETIMEDOUT',
      command,
      timeoutType,
    });
    const result = await sendEmail(
      { to: 'admin@internal.corp', subject: 'x', html: '<p>x</p>' },
      validConfig
    );
    expect(result.errorCode).toBe('ETIMEDOUT');
    expect(isSafeEmailFailoverCondition(result)).toBe(false);
  });

  it('maps SMTP reply codes onto HTTP semantics (5xx rejection, 4xx transient)', async () => {
    mockSendMail.mockRejectedValueOnce({
      message: "Can't send mail - all recipients were rejected: 550 5.1.1 User unknown",
      responseCode: 550,
      code: 'EENVELOPE',
    });
    const rejected = await sendEmail(
      { to: 'nobody@internal.corp', subject: 'x', html: '<p>x</p>' },
      validConfig
    );
    expect(rejected.statusCode).toBe(422);
    expect(rejected.retryAfterMs).toBeUndefined();

    mockSendMail.mockRejectedValueOnce({
      message: '451 4.3.0 Temporary local problem',
      responseCode: 451,
      code: 'EMESSAGE',
    });
    const transient = await sendEmail(
      { to: 'admin@internal.corp', subject: 'x', html: '<p>x</p>' },
      validConfig
    );
    expect(transient.statusCode).toBe(429);
    expect(transient.retryAfterMs).toBe(60_000);
  });
});
