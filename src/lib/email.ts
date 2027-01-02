/** Email providers and canonical incident-email rendering. */

import prisma from './prisma';
import { getBaseUrl } from './env-validation';
import { getUserTimeZone, formatDateTime } from './timezone';
import { logger } from './logger';
import { emailHtmlToText, renderEmail } from '@/emails/render';
import { IncidentEmail, incidentPresentation } from '@/emails/templates/incident';
import { ShiftReminderEmail } from '@/emails/templates/shift-reminder';
import { ShiftHandoffEmail } from '@/emails/templates/shift-handoff';
import type { EmailConfig } from './notification-providers';
import { createNotificationActionToken } from './notifications/action-token';
import {
  decodeNotificationEnvelope,
  pageContextLines,
  parsePageContext,
} from './notification-payload';
import { announcementEmailDeliveryEligibility } from './status-pages/announcement-delivery-eligibility';

export type EmailOptions = {
  to: string;
  subject: string;
  html: string;
  text?: string;
  idempotencyKey?: string;
  /** Extra RFC 5322 headers, e.g. List-Unsubscribe / List-Unsubscribe-Post. */
  headers?: Record<string, string>;
};

export type EmailDeliveryResult = {
  success: boolean;
  skipped?: boolean;
  providerMessageId?: string;
  error?: string;
  statusCode?: number;
  errorCode?: string;
  retryAfterMs?: number;
  selectedProvider?: string;
  fallbackReason?: string;
  providerAttemptCount?: number;
};

function retryAfterMs(value: unknown): number | undefined {
  if (typeof value !== 'string' && typeof value !== 'number') return undefined;
  const raw = String(value).trim();
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.max(1_000, seconds * 1_000);
  const deadline = Date.parse(raw);
  return Number.isFinite(deadline) ? Math.max(1_000, deadline - Date.now()) : undefined;
}

type SmtpTransporter = {
  sendMail(options: Record<string, unknown>): Promise<{ messageId?: string }>;
  close?: () => void;
};
type SmtpTransportCache = {
  config: Pick<EmailConfig, 'host' | 'port' | 'user' | 'password' | 'secure'>;
  transporter: SmtpTransporter;
};
let cachedSmtpTransport: SmtpTransportCache | null = null;
/** Plain-text alternative for HTML-only payloads (fan-out templates, legacy callers). */
export function htmlToPlainText(html: string): string {
  return emailHtmlToText(html);
}

async function getSmtpTransport(emailConfig: EmailConfig): Promise<SmtpTransporter> {
  const config = {
    host: emailConfig.host,
    port: emailConfig.port,
    user: emailConfig.user,
    password: emailConfig.password,
    secure: emailConfig.secure,
  };
  if (
    cachedSmtpTransport &&
    cachedSmtpTransport.config.host === config.host &&
    cachedSmtpTransport.config.port === config.port &&
    cachedSmtpTransport.config.user === config.user &&
    cachedSmtpTransport.config.password === config.password &&
    cachedSmtpTransport.config.secure === config.secure
  )
    return cachedSmtpTransport.transporter;
  cachedSmtpTransport?.transporter.close?.();
  const nodemailerModule = (await import('nodemailer' as string)) as Record<string, unknown>;
  const nodemailer = (nodemailerModule.default || nodemailerModule) as {
    createTransport: (options: Record<string, unknown>) => SmtpTransporter & {
      on?: (event: string, handler: (err: unknown) => void) => void;
    };
  };
  const transporter = nodemailer.createTransport({
    host: emailConfig.host,
    port: parseInt(String(emailConfig.port), 10),
    secure: emailConfig.secure || false,
    auth: { user: emailConfig.user, pass: emailConfig.password },
    pool: true,
    maxConnections: 5,
    maxMessages: 100,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 30_000,
  }) as SmtpTransporter & { on?: (event: string, handler: (err: unknown) => void) => void };
  transporter.on?.('error', (error: unknown) => {
    logger.warn('[SMTP Transport Pool Error]', {
      error: error instanceof Error ? error.message : String(error),
    });
    cachedSmtpTransport = null;
  });
  cachedSmtpTransport = { config, transporter };
  return transporter;
}

/** Builds an RFC 5322 message (multipart/alternative) with nodemailer's stream transport. */
async function buildRawMimeMessage(message: {
  from?: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  headers: Record<string, string>;
}): Promise<Uint8Array> {
  const nodemailerModule = (await import('nodemailer' as string)) as Record<string, unknown>;
  const nodemailer = (nodemailerModule.default || nodemailerModule) as {
    createTransport: (options: Record<string, unknown>) => {
      sendMail(options: Record<string, unknown>): Promise<{ message: Buffer | string }>;
    };
  };
  const composer = nodemailer.createTransport({
    streamTransport: true,
    buffer: true,
    newline: 'windows',
  });
  const info = await composer.sendMail(message);
  return typeof info.message === 'string'
    ? Buffer.from(info.message)
    : new Uint8Array(info.message);
}

async function sendWithSingleProvider(
  options: EmailOptions,
  emailConfig: EmailConfig
): Promise<EmailDeliveryResult> {
  const textContent = options.text || htmlToPlainText(options.html);
  const headers =
    options.headers && Object.keys(options.headers).length ? options.headers : undefined;
  if (emailConfig.provider === 'resend') {
    try {
      const { Resend } = await import('resend');
      if (!emailConfig.fromEmail?.trim())
        return { success: false, error: 'Resend from email is not configured' };
      const resend = new Resend(emailConfig.apiKey || '');
      const payload = {
        from: emailConfig.fromEmail,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: textContent,
        ...(headers ? { headers } : {}),
      };
      const result = options.idempotencyKey
        ? await resend.emails.send(payload, {
            idempotencyKey: options.idempotencyKey.slice(0, 256),
          })
        : await resend.emails.send(payload);
      if (result.error) {
        const { error } = result;
        const statusCode =
          Number(error.statusCode || ('status' in error ? error.status : undefined)) || undefined;
        const legacyCode =
          'code' in error && typeof error.code === 'string' ? error.code : undefined;
        return {
          success: false,
          error: error.message || 'Resend API error',
          statusCode,
          errorCode: error.name || legacyCode,
          retryAfterMs:
            statusCode === 429
              ? (retryAfterMs(result.headers?.['retry-after']) ?? 60_000)
              : undefined,
        };
      }
      logger.info('Email sent via Resend', { id: result.data?.id });
      return { success: true, providerMessageId: result.data?.id };
    } catch (error: unknown) {
      const value = error as { code?: string; message?: string; name?: string };
      if (value.code === 'MODULE_NOT_FOUND' || value.code === 'ERR_MODULE_NOT_FOUND')
        return { success: false, error: 'Resend package not installed. Run: npm install resend' };
      return {
        success: false,
        error: value.message || 'Resend send error',
        errorCode: value.code || value.name,
      };
    }
  }
  if (emailConfig.provider === 'sendgrid') {
    try {
      const sgMailModule = await import('@sendgrid/mail');
      const sgMail = (sgMailModule.default || sgMailModule) as {
        setApiKey: (key: string) => void;
        send: (
          msg: unknown
        ) => Promise<
          Array<{ statusCode: number; headers?: Record<string, string>; body?: unknown }>
        >;
      };
      if (!emailConfig.apiKey?.trim())
        return { success: false, error: 'SendGrid API key is not configured' };
      if (!emailConfig.fromEmail?.trim())
        return { success: false, error: 'SendGrid from email is not configured' };
      sgMail.setApiKey(emailConfig.apiKey);
      const result = await sgMail.send({
        to: options.to,
        from: emailConfig.fromEmail,
        subject: options.subject,
        html: options.html,
        text: textContent,
        ...(headers ? { headers } : {}),
        trackingSettings: {
          clickTracking: { enable: false, enableText: false },
          openTracking: { enable: false },
        },
      });
      const response = result[0];
      const responseHeaders = response?.headers as
        Record<string, string | string[] | undefined> | undefined;
      const messageId = responseHeaders?.['x-message-id'];
      return response && response.statusCode >= 200 && response.statusCode < 300
        ? { success: true, providerMessageId: Array.isArray(messageId) ? messageId[0] : messageId }
        : {
            success: false,
            error: `SendGrid API returned status ${response?.statusCode}`,
            statusCode: response?.statusCode,
            retryAfterMs:
              response?.statusCode === 429
                ? (retryAfterMs(responseHeaders?.['retry-after']) ?? 60_000)
                : undefined,
          };
    } catch (error: unknown) {
      const value = error as {
        code?: string;
        message?: string;
        response?: { body?: unknown; statusCode?: number; headers?: Record<string, string> };
      };
      if (value.code === 'MODULE_NOT_FOUND' || value.code === 'ERR_MODULE_NOT_FOUND')
        return { success: false, error: 'SendGrid package not installed' };
      return {
        success: false,
        error: value.response?.body
          ? JSON.stringify(value.response.body)
          : value.message || 'SendGrid API error',
        statusCode: value.response?.statusCode,
        errorCode: value.code,
        retryAfterMs:
          value.response?.statusCode === 429
            ? (retryAfterMs(value.response.headers?.['retry-after']) ?? 60_000)
            : undefined,
      };
    }
  }
  if (emailConfig.provider === 'ses') {
    try {
      const sesModule = await import('@aws-sdk/client-ses');
      const { SESClient, SendEmailCommand } = sesModule;
      if (!emailConfig.apiKey || !emailConfig.host || !emailConfig.fromEmail)
        return { success: false, error: 'Amazon SES configuration incomplete' };
      const client = new SESClient({
        region: emailConfig.host,
        credentials: {
          accessKeyId: emailConfig.accessKeyId || process.env.AWS_ACCESS_KEY_ID || '',
          secretAccessKey: emailConfig.apiKey,
        },
      });
      // SendEmail cannot carry custom headers; List-Unsubscribe needs a raw MIME message.
      if (headers) {
        const { SendRawEmailCommand } = sesModule;
        const raw = await buildRawMimeMessage({
          from: emailConfig.fromEmail,
          to: options.to,
          subject: options.subject,
          html: options.html,
          text: textContent,
          headers,
        });
        const rawResult = await client.send(new SendRawEmailCommand({ RawMessage: { Data: raw } }));
        logger.info('Email sent via Amazon SES (raw)', { messageId: rawResult.MessageId });
        return { success: true, providerMessageId: rawResult.MessageId };
      }
      const result = await client.send(
        new SendEmailCommand({
          Destination: { ToAddresses: [options.to] },
          Message: {
            Body: {
              Html: { Charset: 'UTF-8', Data: options.html },
              Text: { Charset: 'UTF-8', Data: textContent },
            },
            Subject: { Charset: 'UTF-8', Data: options.subject },
          },
          Source: emailConfig.fromEmail,
        })
      );
      logger.info('Email sent via Amazon SES', { messageId: result.MessageId });
      return { success: true, providerMessageId: result.MessageId };
    } catch (error: unknown) {
      const value = error as {
        code?: string;
        name?: string;
        message?: string;
        $metadata?: { httpStatusCode?: number };
      };
      if (value.code === 'MODULE_NOT_FOUND' || value.code === 'ERR_MODULE_NOT_FOUND')
        return { success: false, error: 'AWS SES SDK package not installed' };
      const statusCode = value.$metadata?.httpStatusCode;
      const throttled = statusCode === 429 || /throttl/i.test(value.name || value.code || '');
      return {
        success: false,
        error: value.message || 'SES send error',
        statusCode: throttled ? 429 : statusCode,
        errorCode: value.name || value.code,
        retryAfterMs: throttled ? 60_000 : undefined,
      };
    }
  }
  if (emailConfig.provider === 'smtp') {
    try {
      if (!emailConfig.host || !emailConfig.port || !emailConfig.user || !emailConfig.password)
        return { success: false, error: 'SMTP configuration incomplete' };
      const transporter = await getSmtpTransport(emailConfig);
      const info = await transporter.sendMail({
        from: emailConfig.fromEmail,
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: textContent,
        ...(headers ? { headers } : {}),
      });
      logger.info('Email sent via SMTP', { messageId: info.messageId });
      return { success: true, providerMessageId: info.messageId };
    } catch (error: unknown) {
      cachedSmtpTransport = null;
      const value = error as {
        code?: string;
        message?: string;
        command?: string;
        timeoutType?: string;
        response?: string;
        responseCode?: number;
      };
      if (value.code === 'MODULE_NOT_FOUND' || value.code === 'ERR_MODULE_NOT_FOUND')
        return { success: false, error: 'Nodemailer package not installed' };
      // CONN also covers ambiguous in-flight socket timeouts. Only explicit
      // transport setup phases prove that the envelope was never submitted.
      if (
        value.code === 'ETIMEDOUT' &&
        value.command === 'CONN' &&
        value.responseCode == null &&
        !value.response &&
        (value.timeoutType === 'CONNECT_TIMEOUT' ||
          value.timeoutType === 'GREETING_TIMEOUT' ||
          value.timeoutType === 'UPGRADE_TIMEOUT')
      ) {
        return {
          success: false,
          error: 'SMTP setup expired before submission (' + value.timeoutType.split('_')[0] + ')',
          errorCode: 'SMTP_SETUP_EXPIRED',
        };
      }
      // responseCode is an SMTP reply code, not HTTP. Any reply means the server
      // definitively refused the message: 4xx is transient (retry later), 5xx is a
      // rejection. Map onto the HTTP semantics the delivery engine classifies by.
      const smtpCode = value.responseCode;
      const statusCode =
        typeof smtpCode === 'number' && smtpCode >= 400 && smtpCode < 500
          ? 429
          : typeof smtpCode === 'number' && smtpCode >= 500 && smtpCode < 600
            ? 422
            : undefined;
      return {
        success: false,
        error: [value.message || 'SMTP send error', value.code, value.command, value.response]
          .filter(Boolean)
          .join(' | '),
        statusCode,
        errorCode: value.code,
        retryAfterMs: statusCode === 429 ? 60_000 : undefined,
      };
    }
  }
  return { success: false, error: 'Unknown email provider' };
}

/**
 * Detects whether an error represents an in-flight, unconfirmed, or post-submission hazard
 * (e.g. socket drops, timeouts, connection resets).
 * CRITICAL: Ambiguous errors must NEVER trigger failover or second send to avoid duplicate emails.
 */
export function isAmbiguousDeliveryError(errorText: string): boolean {
  if (!errorText) return false;
  const normalized = errorText.toLowerCase();
  return (
    normalized.includes('ambiguous') ||
    normalized.includes('unconfirmed') ||
    normalized.includes('unknown') ||
    normalized.includes('etimedout') ||
    normalized.includes('timeout') ||
    normalized.includes('timed out') ||
    normalized.includes('esockettimedout') ||
    normalized.includes('econnreset') ||
    normalized.includes('socket hang up') ||
    normalized.includes('epipe') ||
    normalized.includes('und_err_socket') ||
    normalized.includes('und_err_connect_timeout') ||
    (normalized.includes('network') && !normalized.includes('enotfound')) ||
    (normalized.includes('connection') && !normalized.includes('econnrefused'))
  );
}

/**
 * Determines whether an email delivery failure condition is safe to failover to a subsequent provider.
 * CRITICAL INVARIANT: UNKNOWN, ambiguous outcomes, and invalid recipients must NEVER trigger failover
 * to avoid duplicate emails.
 * Only demonstrably pre-submission errors (ENOTFOUND, ECONNREFUSED, missing SDK package, unconfigured provider,
 * explicit 429) are safe to fail over. An HTTP 5xx can be returned after a
 * provider accepted a message, so cross-provider failover would risk duplicates.
 */
export function isSafeEmailFailoverCondition(result: EmailDeliveryResult): boolean {
  if (result.success) return false;

  const errorText = `${result.error || ''} ${result.errorCode || ''}`.toLowerCase();

  // 1. Halts on UNKNOWN or ambiguous outcomes where message might have been accepted by provider
  if (isAmbiguousDeliveryError(errorText)) {
    return false;
  }

  // 2. Halts on permanent invalid recipient / malformed payload / permanent rejections
  if (
    errorText.includes('invalid recipient') ||
    errorText.includes('invalid email') ||
    errorText.includes('does not exist') ||
    errorText.includes('mailbox unavailable') ||
    errorText.includes('recipient rejected') ||
    errorText.includes('bad request') ||
    errorText.includes('malformed')
  ) {
    return false;
  }

  // Pre-submission pinned provider unavailable (e.g. secret unreadable or provider disabled)
  // Even though it uses statusCode: 409, no request was dispatched to provider, so failover is safe.
  if (
    result.errorCode === 'SMTP_SETUP_EXPIRED' ||
    result.errorCode === 'PINNED_PROVIDER_UNAVAILABLE' ||
    errorText.includes('pinned_provider_unavailable') ||
    errorText.includes('pinned email provider')
  ) {
    return true;
  }

  // 3. 4xx client errors (except 429 rate limit) should NOT failover: bad API key, unverified domain
  if (
    typeof result.statusCode === 'number' &&
    result.statusCode >= 400 &&
    result.statusCode < 500 &&
    result.statusCode !== 429
  ) {
    return false;
  }

  // A 5xx is ambiguous: the provider may have accepted the message before
  // returning its error. Never duplicate a notification across providers.
  if (typeof result.statusCode === 'number' && result.statusCode >= 500) {
    return false;
  }

  // 2. 429 Rate limited
  if (result.statusCode === 429) {
    return true;
  }

  // 3. Demonstrably pre-submission errors:
  // - ENOTFOUND: DNS resolution failed before TCP connect
  // - ECONNREFUSED: port unreachable before TLS/HTTP connect
  // - Missing SDK package or provider unconfigured
  if (
    errorText.includes('enotfound') ||
    errorText.includes('econnrefused') ||
    errorText.includes('not installed') ||
    errorText.includes('not configured') ||
    errorText.includes('configuration incomplete') ||
    errorText.includes('no enabled email provider')
  ) {
    return true;
  }

  return false;
}

export async function sendEmail(
  options: EmailOptions,
  providedConfig?: unknown
): Promise<EmailDeliveryResult> {
  try {
    const eligibility = await announcementEmailDeliveryEligibility(options.idempotencyKey);
    if (eligibility.status === 'STALE') {
      logger.info('status_page.announcement_delivery_suppressed', {
        notificationId: options.idempotencyKey,
        reason: eligibility.reason,
      });
      return { success: true, skipped: true, error: eligibility.reason };
    }
    if (eligibility.status === 'NOT_DUE') {
      const retryAfter = Math.max(1_000, eligibility.retryAt.getTime() - Date.now());
      logger.info('status_page.announcement_delivery_deferred', {
        notificationId: options.idempotencyKey,
        retryAt: eligibility.retryAt,
      });
      return {
        success: false,
        statusCode: 425,
        errorCode: 'ANNOUNCEMENT_NOT_DUE',
        retryAfterMs: retryAfter,
        error: eligibility.reason,
      };
    }

    const configsToTry: EmailConfig[] = providedConfig
      ? [providedConfig as EmailConfig]
      : await import('./notification-providers').then(module =>
          module.getAllConfiguredEmailProviders()
        );

    const activeConfigs = configsToTry.filter(item => item.enabled && item.provider);
    if (activeConfigs.length === 0) {
      return { success: false, error: 'No enabled email provider configured' };
    }

    let lastResult: EmailDeliveryResult = {
      success: false,
      error: 'No email providers attempted',
    };
    let attemptCount = 0;

    for (const config of activeConfigs) {
      attemptCount++;
      const result = await sendWithSingleProvider(options, config);

      if (result.success) {
        if (attemptCount > 1) {
          logger.info('[Email] Delivered via fallback provider', {
            provider: config.provider,
            attempts: attemptCount,
          });
        }
        return {
          ...result,
          selectedProvider: config.provider || undefined,
          providerAttemptCount: attemptCount,
          fallbackReason: attemptCount > 1 ? `Fallback from earlier provider(s)` : undefined,
        };
      }

      logger.warn('[Email] Provider delivery failed', {
        provider: config.provider,
        attempt: attemptCount,
        error: result.error,
        statusCode: result.statusCode,
        errorCode: result.errorCode,
      });

      lastResult = {
        ...result,
        selectedProvider: config.provider || undefined,
        providerAttemptCount: attemptCount,
      };

      // Check if this failure condition is safe to failover to the next configured provider
      const canFailover = isSafeEmailFailoverCondition(result);
      if (!canFailover) {
        logger.warn(
          '[Email] Non-retryable or unsafe failure encountered; halting provider failover',
          {
            provider: config.provider,
            reason: result.error,
            statusCode: result.statusCode,
            errorCode: result.errorCode,
          }
        );
        return lastResult;
      }
    }

    return activeConfigs.length > 1
      ? {
          ...lastResult,
          error: `All configured email providers failed. Last error: ${lastResult.error}`,
        }
      : lastResult;
  } catch (error: unknown) {
    logger.error('Email send error', { component: 'email', error });
    return { success: false, error: error instanceof Error ? error.message : 'Email send error' };
  }
}

type IncidentEmailData = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  urgency: string;
  service: { name: string };
  assignee?: { name?: string | null; email?: string | null } | null;
  team?: { name?: string | null } | null;
  createdAt: Date;
  acknowledgedAt?: Date | null;
  resolvedAt?: Date | null;
  incidentUrl?: string;
  /** Precomputed leads from the page envelope (label + link). */
  leads?: Array<{ label: string; value: string }>;
};
export function generateIncidentEmailHTML(
  incident: IncidentEmailData,
  timeZone: string = 'UTC',
  eventType: 'triggered' | 'acknowledged' | 'resolved' | 'updated' = 'triggered',
  eventMessage?: string
): Promise<string> {
  return renderIncidentEmail(incident, timeZone, eventType, eventMessage).then(email => email.html);
}

/** Renders the incident lifecycle email (triggered / acknowledged / resolved / updated / escalation). */
export async function renderIncidentEmail(
  incident: IncidentEmailData,
  timeZone: string = 'UTC',
  eventType: 'triggered' | 'acknowledged' | 'resolved' | 'updated' = 'triggered',
  eventMessage?: string,
  actions?: Array<{ label: string; href: string }>
) {
  const presentation = incidentPresentation(eventType, incident.urgency, eventMessage);
  const baseUrl = getBaseUrl();
  const incidentUrl = incident.incidentUrl || `${baseUrl}/incidents/${incident.id}`;
  const serviceName = incident.service?.name || 'Service';
  const assigneeName =
    incident.assignee?.name ||
    incident.assignee?.email ||
    (incident.team?.name ? `${incident.team.name} (Team)` : '') ||
    'Unassigned';
  const details = [
    { label: 'Service', value: serviceName, highlight: true },
    { label: 'Status', value: incident.status },
    { label: 'Urgency', value: incident.urgency },
    { label: 'Assignee', value: assigneeName },
    {
      label: 'Created',
      value: formatDateTime(incident.createdAt, timeZone, { format: 'datetime' }),
    },
  ];
  if (incident.acknowledgedAt)
    details.push({
      label: 'Acknowledged',
      value: formatDateTime(incident.acknowledgedAt, timeZone, { format: 'datetime' }),
    });
  if (incident.resolvedAt)
    details.push({
      label: 'Resolved',
      value: formatDateTime(incident.resolvedAt, timeZone, { format: 'datetime' }),
    });
  details.push(...(incident.leads ?? []));

  // Skip event context that only echoes the title ("[Service] Title").
  const rawService = incident.service?.name || '';
  const message = (eventMessage || '').trim();
  const normalizedMessage = message.toLowerCase();
  const normalizedTitle = incident.title.trim().toLowerCase();
  const isEcho =
    normalizedMessage === normalizedTitle ||
    normalizedMessage === `[${rawService}] ${incident.title}`.trim().toLowerCase() ||
    (normalizedMessage.startsWith(`[${rawService.toLowerCase()}]`) &&
      normalizedMessage.endsWith(normalizedTitle));

  return renderEmail(
    IncidentEmail({
      presentation,
      title: incident.title,
      serviceName,
      description: incident.description,
      context: message && !isEcho ? message : undefined,
      details,
      incidentUrl,
      settingsUrl: baseUrl ? `${baseUrl}/settings/notifications` : undefined,
      actions,
    })
  );
}

export async function sendIncidentEmail(
  userId: string,
  incidentId: string,
  eventType: 'triggered' | 'acknowledged' | 'resolved' | 'updated',
  notificationId?: string,
  durableMessage?: string,
  providedConfig?: EmailConfig
): Promise<EmailDeliveryResult> {
  try {
    const [user, currentIncident] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId } }),
      prisma.incident.findUnique({
        where: { id: incidentId },
        include: { service: true, assignee: true, team: true },
      }),
    ]);
    if (!user || !currentIncident) return { success: false, error: 'User or incident not found' };
    const envelope = decodeNotificationEnvelope(durableMessage);
    const snapshot = envelope?.snapshot;
    const eventIncident = snapshot
      ? {
          id: snapshot.incidentId,
          title: snapshot.title,
          description: snapshot.description,
          status: snapshot.status,
          urgency: snapshot.urgency,
          service: { name: snapshot.service.name },
          assignee: snapshot.assignee,
          team: snapshot.team,
          createdAt: new Date(snapshot.createdAt),
          acknowledgedAt: snapshot.acknowledgedAt ? new Date(snapshot.acknowledgedAt) : null,
          resolvedAt: snapshot.resolvedAt ? new Date(snapshot.resolvedAt) : null,
        }
      : {
          ...currentIncident,
          status:
            eventType === 'resolved'
              ? 'RESOLVED'
              : eventType === 'acknowledged'
                ? 'ACKNOWLEDGED'
                : eventType === 'triggered'
                  ? 'OPEN'
                  : currentIncident.status,
          resolvedAt: eventType === 'resolved' ? currentIncident.resolvedAt : null,
        };
    const escalationLevel = snapshot?.escalationLevel ?? null;
    const subjectTag = escalationLevel
      ? `ESCALATION L${escalationLevel}`
      : eventType === 'resolved'
        ? 'RESOLVED'
        : eventType === 'acknowledged'
          ? 'ACKNOWLEDGED'
          : eventType === 'updated'
            ? 'UPDATED'
            : eventIncident.urgency === 'HIGH'
              ? 'CRITICAL'
              : eventIncident.urgency === 'MEDIUM'
                ? 'ELEVATED'
                : 'NEW';
    const incidentUrl = `${getBaseUrl()}/incidents/${incidentId}`;
    const leads = pageContextLines(parsePageContext(snapshot?.context), getBaseUrl());
    const userTimeZone = getUserTimeZone(user ?? undefined);
    // Pages carry signed, single-use acknowledge/resolve links that open a confirmation page.
    const actions =
      eventType === 'triggered' && notificationId
        ? (['ACKNOWLEDGE', 'RESOLVE'] as const).map(action => ({
            label: action === 'ACKNOWLEDGE' ? 'Acknowledge' : 'Resolve',
            href: `${getBaseUrl()}/api/notifications/action?token=${encodeURIComponent(
              createNotificationActionToken({ notificationId, userId, action })
            )}`,
          }))
        : [];
    const html = (
      await renderIncidentEmail(
        { ...eventIncident, incidentUrl, leads },
        userTimeZone,
        eventType,
        envelope?.displayMessage,
        actions
      )
    ).html;
    const displayMessage = envelope?.displayMessage;
    return sendEmail(
      {
        to: user.email,
        subject: `[${subjectTag}] ${eventIncident.title}`,
        html,
        text: `${eventIncident.title}\n\nService: ${eventIncident.service.name}\nStatus: ${eventIncident.status}\nUrgency: ${eventIncident.urgency}${displayMessage ? `\n\n${displayMessage}` : ''}${leads.map(lead => `\n${lead.label}: ${lead.value}`).join('')}\n\nView: ${incidentUrl}${actions.map(action => `\n${action.label}: ${action.href}`).join('')}`,
        idempotencyKey: notificationId,
      },
      providedConfig
    );
  } catch (error: unknown) {
    logger.error('Send incident email error', {
      component: 'email',
      error,
      incidentId,
      userId,
      eventType,
    });
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Send incident email error',
    };
  }
}

export type ShiftReminderData = {
  userName: string;
  scheduleName: string;
  scheduleUrl: string;
  shiftStart: Date;
  shiftEnd: Date;
  timeZone: string;
  minutesUntilStart: number;
};

export async function generateShiftReminderEmailHTML(data: ShiftReminderData): Promise<string> {
  const formattedStart = formatDateTime(data.shiftStart, data.timeZone, { format: 'datetime' });
  const formattedEnd = formatDateTime(data.shiftEnd, data.timeZone, { format: 'datetime' });
  const durationHours = Math.max(
    1,
    Math.round((data.shiftEnd.getTime() - data.shiftStart.getTime()) / (1000 * 60 * 60))
  );
  const { html } = await renderEmail(
    ShiftReminderEmail({
      userName: data.userName,
      scheduleName: data.scheduleName,
      scheduleUrl: data.scheduleUrl,
      minutesUntilStart: data.minutesUntilStart,
      details: [
        { label: 'Schedule', value: data.scheduleName, highlight: true },
        { label: 'Starts In', value: `~${data.minutesUntilStart} minute(s)` },
        { label: 'Shift Start', value: `${formattedStart} (${data.timeZone})` },
        { label: 'Shift End', value: `${formattedEnd} (${data.timeZone})` },
        { label: 'Duration', value: `${durationHours} hour(s)` },
      ],
    })
  );
  return html;
}

export async function sendShiftReminderEmail(
  data: ShiftReminderData & { to: string }
): Promise<EmailDeliveryResult> {
  const subject = `⏰ [Upcoming Shift] You are on-call for "${data.scheduleName}" in ~${data.minutesUntilStart}m`;
  const html = await generateShiftReminderEmailHTML(data);
  const text = `Upcoming On-Call Shift: You are scheduled to go on-call for "${data.scheduleName}" in approximately ${data.minutesUntilStart} minutes.\n\nSchedule: ${data.scheduleUrl}`;
  return sendEmail({
    to: data.to,
    subject,
    html,
    text,
  });
}

export type ShiftHandoffData = {
  userName: string;
  scheduleName: string;
  scheduleUrl: string;
  activeIncidents: Array<{
    id: string;
    title: string;
    status: string;
    incidentUrl: string;
  }>;
  timeZone: string;
  maxIncidents?: number;
};

export const DEFAULT_MAX_SHIFT_HANDOFF_INCIDENTS = 5;

export async function generateShiftHandoffEmailHTML(data: ShiftHandoffData): Promise<string> {
  const maxIncidents = data.maxIncidents ?? DEFAULT_MAX_SHIFT_HANDOFF_INCIDENTS;
  const displayed = data.activeIncidents.slice(0, maxIncidents);
  const { html } = await renderEmail(
    ShiftHandoffEmail({
      userName: data.userName,
      scheduleName: data.scheduleName,
      scheduleUrl: data.scheduleUrl,
      totalIncidents: data.activeIncidents.length,
      incidents: displayed,
      remainingCount: data.activeIncidents.length - displayed.length,
    })
  );
  return html;
}

export async function sendShiftHandoffEmail(
  data: ShiftHandoffData & { to: string }
): Promise<EmailDeliveryResult> {
  const subject = `🔄 [Shift Handoff] You are now On-Call for "${data.scheduleName}" (${data.activeIncidents.length} active incidents)`;
  const html = await generateShiftHandoffEmailHTML(data);
  const maxIncidents = data.maxIncidents ?? DEFAULT_MAX_SHIFT_HANDOFF_INCIDENTS;
  const displayed = data.activeIncidents.slice(0, maxIncidents);
  const remaining = data.activeIncidents.length - displayed.length;
  const incidentLines = displayed
    .map(i => `- ${i.title} (${i.status}): ${i.incidentUrl}`)
    .join('\n');
  const overflowLine = remaining > 0 ? `\n...and ${remaining} more active incident(s)` : '';
  const text = `Shift Handoff: You are now on-call for "${data.scheduleName}" with ${data.activeIncidents.length} active incident(s).\n\n${incidentLines}${overflowLine}\n\nSchedule: ${data.scheduleUrl}`;
  return sendEmail({
    to: data.to,
    subject,
    html,
    text,
  });
}
