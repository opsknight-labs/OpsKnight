'use server';

import { assertPasswordOperationAllowed } from '@/lib/authentication-policy';

import prisma from '@/lib/prisma';
import bcrypt from 'bcryptjs';
import { randomUUID } from 'crypto';
import { z } from 'zod/v3';
import { assertRecentAuthentication } from '@/lib/access/step-up';
import { sendPasswordChangedNotice } from '@/lib/password-reset';
import { revalidatePath } from 'next/cache';
import { generateApiKey } from '@/lib/api-keys';
import { assertApiKeyCapacity } from '@/lib/api-key-capacity';
import { adminOnlyScopes, disallowedScopesForRole } from '@/lib/api-scope-registry';
import { validatePasswordStrength } from '@/lib/passwords';
import { getPushConfig } from '@/lib/notification-providers';
import { logger } from '@/lib/logger';
import { AppError, actionErrorMessage } from '@/lib/errors';
import { checkRateLimit } from '@/lib/rate-limit';
import { getDefaultAvatar } from '@/lib/avatar';
import { logAudit } from '@/lib/audit';
import { isValidTimeZone } from '@/lib/timezone';
import { CAPABILITIES, isApiScope, capabilitiesOf, isAdministratorRole } from '@/lib/authorization';
import { assertPermanentAdminForAdminTargets, getCurrentUser } from '@/lib/rbac';
import {
  createServiceAccount,
  issueServiceAccountToken,
  revokeServiceAccountToken,
  deleteServiceAccount,
} from '@/lib/api-v2/service-accounts';
import { invalidateV2AuthCache } from '@/lib/api-v2/auth';
import { updateNotificationPreferences as updateSharedNotificationPreferences } from '@/lib/notifications/preferences';
import { updateNotificationRules } from '@/lib/notifications/rules';
import { updateIncidentSubscriptions } from '@/lib/notifications/subscriptions';
import { resetUserNotificationEndpoint } from '@/lib/user-notification-endpoints';

const passwordChangeSchema = z.object({
  currentPassword: z.string().max(1024),
  newPassword: z.string().max(1024),
  confirmPassword: z.string().max(1024),
});

type ActionState = {
  error?: string | null;
  success?: boolean;
  token?: string | null;
};

export async function updateProfile(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    const avatarFile = formData.get('avatar') as File | null;
    const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

    let avatarUpload: { data: Buffer<ArrayBuffer>; mimeType: string; url: string } | null = null;
    if (avatarFile && avatarFile.size > 0) {
      if (!ALLOWED_MIME_TYPES.has(avatarFile.type)) {
        return { error: 'Invalid file type. Please upload a PNG, JPEG, WebP, or GIF image.' };
      }
      if (avatarFile.size > 2 * 1024 * 1024) {
        return { error: 'File size too large. Max 2MB.' };
      }

      try {
        const bytes = await avatarFile.arrayBuffer();
        const buffer = Buffer.from(bytes);
        const isPng =
          buffer.length >= 4 &&
          buffer[0] === 0x89 &&
          buffer[1] === 0x50 &&
          buffer[2] === 0x4e &&
          buffer[3] === 0x47;
        const isJpeg =
          buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
        const isGif =
          buffer.length >= 3 && buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46;
        const isWebp =
          buffer.length >= 12 &&
          buffer.toString('ascii', 0, 4) === 'RIFF' &&
          buffer.toString('ascii', 8, 12) === 'WEBP';

        if (!isPng && !isJpeg && !isGif && !isWebp) {
          return { error: 'Invalid image file signature. Please upload a valid image.' };
        }

        avatarUpload = {
          data: buffer,
          mimeType: avatarFile.type,
          url: `/api/users/${user.id}/avatar?t=${Date.now()}`,
        };
      } catch (err) {
        logger.error('Failed to read avatar upload', { error: err });
        return { error: 'Failed to upload profile photo.' };
      }
    }

    const removeAvatar =
      formData.get('removeAvatar') === 'true' || formData.get('resetAvatar') === 'true';

    const data: Partial<{
      name: string;
      department: string | null;
      jobTitle: string | null;
      avatarUrl: string | null;
    }> = {};

    if (formData.has('name')) {
      const n = (formData.get('name') as string | null)?.trim();
      if (!n || n.length < 2 || n.length > 120) {
        return { error: 'Name must be between 2 and 120 characters.' };
      }
      data.name = n;
    }

    if (formData.has('department')) {
      data.department = (formData.get('department') as string | null)?.trim() || null;
    }
    if (formData.has('jobTitle')) {
      data.jobTitle = (formData.get('jobTitle') as string | null)?.trim() || null;
    }

    const directAvatarUrl = (formData.get('avatarUrl') as string | null)?.trim();
    const isValidDirectUrl = (url: string) => {
      if (url.startsWith('/') && !url.startsWith('//')) {
        // Exact path match after normalisation, so /api/avatarX or /avatars/../x are refused.
        const { pathname, search } = new URL(url, 'http://local.invalid');
        if (pathname === '/api/avatar') return true;
        return /^\/avatars\/[\w.-]+$/.test(pathname) && url === `${pathname}${search}`;
      }
      try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' && parsed.hostname === 'api.dicebear.com';
      } catch {
        return false;
      }
    };

    const currentName = data.name || user.name || 'User';
    if (removeAvatar) {
      data.avatarUrl = getDefaultAvatar(currentName, user.id);
    } else if (directAvatarUrl && isValidDirectUrl(directAvatarUrl)) {
      data.avatarUrl = directAvatarUrl;
    } else if (directAvatarUrl) {
      return { error: 'Invalid avatar URL.' };
    } else if (avatarUpload) {
      data.avatarUrl = avatarUpload.url;
    }

    if (Object.keys(data).length === 0 && !avatarUpload && !removeAvatar) {
      return { success: true };
    }

    await prisma.$transaction(async tx => {
      if (removeAvatar) {
        await tx.userAvatar.deleteMany({ where: { userId: user.id } });
      } else if (avatarUpload) {
        await tx.userAvatar.upsert({
          where: { userId: user.id },
          update: {
            data: avatarUpload.data,
            mimeType: avatarUpload.mimeType,
          },
          create: {
            userId: user.id,
            data: avatarUpload.data,
            mimeType: avatarUpload.mimeType,
          },
        });
      }

      if (Object.keys(data).length > 0) {
        await tx.user.update({
          where: { id: user.id },
          data,
        });
      }

      await logAudit(
        {
          action: 'user.profile.updated',
          entityType: 'USER',
          entityId: user.id,
          actorId: user.id,
          oldValue: {
            name: user.name,
            department: user.department,
            jobTitle: user.jobTitle,
            avatarUrl: user.avatarUrl,
          },
          newValue: {
            name: data.name ?? user.name,
            department: data.department ?? user.department,
            jobTitle: data.jobTitle ?? user.jobTitle,
            avatarChanged: Boolean(removeAvatar || avatarUpload || directAvatarUrl),
          },
        },
        tx
      );
    });

    revalidatePath('/settings/profile');
    revalidatePath('/settings');
    revalidatePath('/');
    revalidatePath('/incidents');
    revalidatePath('/users');
    revalidatePath('/policies');
    revalidatePath('/schedules');
    revalidatePath('/', 'layout');

    return { success: true };
  } catch (error) {
    logger.error('Error updating profile', { component: 'settings-actions', error });
    return { error: 'Unable to update profile. Please try again.' };
  }
}

export async function updatePreferences(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    const timeZone = (formData.get('timeZone') as string | null)?.trim() || '';

    if (!timeZone || !isValidTimeZone(timeZone)) {
      return { error: 'Please select a valid IANA timezone.' };
    }

    await prisma.$transaction(async tx => {
      await tx.user.update({
        where: { id: user.id },
        data: { timeZone },
      });
      await logAudit(
        {
          action: 'user.preferences.updated',
          entityType: 'USER',
          entityId: user.id,
          actorId: user.id,
          oldValue: { timeZone: user.timeZone },
          newValue: { timeZone },
        },
        tx
      );
    });

    revalidatePath('/settings/profile');
    return { success: true };
  } catch (error) {
    logger.error('Error updating user preferences', { component: 'settings-actions', error });
    return { error: 'Unable to update preferences. Please try again.' };
  }
}

/** Profile rule editor: replaces the caller's own paging steps, revision-checked. */
export async function saveMyNotificationRules(
  rules: unknown,
  expectedRevision: number
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    await updateNotificationRules(user.id, rules, { expectedRevision });
    revalidatePath('/settings/profile');
    return { success: true };
  } catch (error) {
    logger.error('Error updating notification rules', { component: 'settings-actions', error });
    if (!(error instanceof AppError))
      return { error: 'Unable to save notification rules. Please try again.' };
    return {
      error:
        error.code === 'PRECONDITION_FAILED'
          ? 'Your notification settings changed elsewhere. Reload the page and try again.'
          : error.userMessage,
    };
  }
}

/** Profile subscription editor: replaces the caller's own event subscriptions, revision-checked. */
export async function saveMyIncidentSubscriptions(
  subscriptions: unknown,
  expectedRevision: number
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    await updateIncidentSubscriptions(user.id, subscriptions, { expectedRevision });
    revalidatePath('/settings/profile');
    return { success: true };
  } catch (error) {
    logger.error('Error updating incident subscriptions', { component: 'settings-actions', error });
    if (!(error instanceof AppError))
      return { error: 'Unable to save subscriptions. Please try again.' };
    return {
      error:
        error.code === 'PRECONDITION_FAILED'
          ? 'Your notification settings changed elsewhere. Reload the page and try again.'
          : error.userMessage,
    };
  }
}

export async function updateNotificationPreferences(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    const hasPhoneField = formData.has('phoneNumber') || formData.has('phoneNumberWhatsApp');
    const submittedPhone = formData.has('phoneNumber')
      ? (formData.get('phoneNumber') as string | null)?.trim() || null
      : formData.has('phoneNumberWhatsApp')
        ? (formData.get('phoneNumberWhatsApp') as string | null)?.trim() || null
        : undefined;
    await updateSharedNotificationPreferences(user.id, {
      emailEnabled:
        formData.get('emailNotificationsEnabled') === 'on' ||
        formData.get('emailNotificationsEnabled') === 'true',
      smsEnabled:
        formData.get('smsNotificationsEnabled') === 'on' ||
        formData.get('smsNotificationsEnabled') === 'true',
      pushEnabled:
        formData.get('pushNotificationsEnabled') === 'on' ||
        formData.get('pushNotificationsEnabled') === 'true',
      voiceEnabled:
        formData.get('voiceNotificationsEnabled') === 'on' ||
        formData.get('voiceNotificationsEnabled') === 'true',
      whatsappEnabled:
        formData.get('whatsappNotificationsEnabled') === 'on' ||
        formData.get('whatsappNotificationsEnabled') === 'true',
      // Only forms that render the Slack DM switch send it; others keep the stored value.
      ...(formData.has('slackNotificationsEnabled')
        ? {
            slackDmEnabled:
              formData.get('slackNotificationsEnabled') === 'on' ||
              formData.get('slackNotificationsEnabled') === 'true',
          }
        : {}),
      ...(hasPhoneField ? { phoneNumber: submittedPhone ?? null } : {}),
    });

    revalidatePath('/settings/profile');
    return { success: true };
  } catch (error) {
    logger.error('Error updating notification preferences', {
      component: 'settings-actions',
      error,
    });
    return {
      error: actionErrorMessage(
        error,
        'Unable to update notification preferences. Please try again.'
      ),
    };
  }
}

const resettableChannelInput = z.enum(['EMAIL', 'SMS', 'VOICE', 'WHATSAPP', 'PUSH']);

/** Lets the signed-in person try a bounced or invalid contact again. */
export async function resetNotificationEndpoint(
  channel: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const parsed = resettableChannelInput.safeParse(channel);
    if (!parsed.success) return { success: false, error: 'Choose a valid channel.' };
    const user = await getCurrentUser();
    const reset = await resetUserNotificationEndpoint({
      userId: user.id,
      channel: parsed.data,
      actorId: user.id,
    });
    if (!reset) return { success: false, error: 'This contact is not blocked.' };
    revalidatePath('/settings/profile');
    return { success: true };
  } catch (error) {
    logger.error('Error resetting notification endpoint', { component: 'settings-actions', error });
    return { success: false, error: 'Unable to reset this contact. Please try again.' };
  }
}

export async function sendTestNotification(
  channel: 'EMAIL' | 'SMS' | 'VOICE' | 'WHATSAPP' | 'PUSH'
): Promise<{ success: boolean; error?: string }> {
  try {
    const user = await getCurrentUser();

    // Phone channels bill the workspace's provider account: only test a channel the
    // user has switched on, and cap test sends per user (minute burst + hourly).
    const phoneChannelEnabled = {
      SMS: user.smsNotificationsEnabled,
      VOICE: user.voiceNotificationsEnabled,
      WHATSAPP: user.whatsappNotificationsEnabled,
    } as const;
    if (
      channel in phoneChannelEnabled &&
      !phoneChannelEnabled[channel as keyof typeof phoneChannelEnabled]
    ) {
      return {
        success: false,
        error: `Enable ${channel === 'WHATSAPP' ? 'WhatsApp' : channel.toLowerCase()} notifications before sending a test.`,
      };
    }
    const [burst, hourly] = await Promise.all([
      checkRateLimit(`test-notification:${user.id}`, 5, 60_000),
      checkRateLimit(`test-notification-hour:${user.id}`, 20, 60 * 60_000),
    ]);
    if (!burst.allowed || !hourly.allowed) {
      return {
        success: false,
        error: 'Too many test notifications. Please wait before sending another.',
      };
    }

    const { enqueueCentralNotification } = await import('@/lib/notification-control-plane');
    const crypto = await import('crypto');

    if (channel === 'EMAIL') {
      if (!user.email) return { success: false, error: 'No email address configured.' };
      const sentAt = new Date().toUTCString();
      const { renderEmail } = await import('@/emails/render');
      const { DeliveryTestEmail } = await import('@/emails/templates/delivery-test');
      const testEmail = await renderEmail(
        DeliveryTestEmail({
          variant: 'channel',
          greetingName: user.name || 'there',
          details: [
            { label: 'Delivered to', value: user.email, highlight: true },
            { label: 'Sent at', value: sentAt },
          ],
        }),
        {
          text: `Hello ${user.name || 'there'},\n\nThis is a test notification confirming that your OpsKnight email alert channel is properly configured and active.\n\nSent at: ${sentAt}`,
        }
      );
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'EMAIL',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.email,
        userId: user.id,
        templateKey: 'test-email',
        sourceType: 'USER',
        sourceId: user.id,
        eventKey: `manual-test-email:${crypto.randomUUID()}`,
        displayMessage: 'Test email notification',
        priority: 2,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        payload: {
          kind: 'EMAIL',
          to: user.email,
          subject: '🔔 OpsKnight: Test Email Alert',
          html: testEmail.html,
          text: testEmail.text,
        },
      });
      return { success: true };
    }

    if (channel === 'SMS') {
      if (!user.phoneNumber) {
        return {
          success: false,
          error: 'Please enter and save a valid phone number in E.164 format first.',
        };
      }
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'SMS',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.phoneNumber,
        userId: user.id,
        templateKey: 'test-sms',
        sourceType: 'USER',
        sourceId: user.id,
        eventKey: `manual-test-sms:${crypto.randomUUID()}`,
        displayMessage: 'Test SMS notification',
        priority: 2,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        payload: {
          kind: 'SMS',
          to: user.phoneNumber,
          message:
            '🔔 OpsKnight Test Alert: Your SMS channel is active and receiving incident notifications.',
        },
      });
      return { success: true };
    }

    if (channel === 'VOICE') {
      if (!user.phoneNumber) {
        return {
          success: false,
          error: 'Please enter and save a valid phone number in E.164 format first.',
        };
      }
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'VOICE',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.phoneNumber,
        userId: user.id,
        templateKey: 'test-voice',
        sourceType: 'USER',
        sourceId: user.id,
        eventKey: `manual-test-voice:${crypto.randomUUID()}`,
        displayMessage: 'Test voice notification',
        priority: 2,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        payload: {
          kind: 'VOICE',
          to: user.phoneNumber,
          message:
            'This is a test voice call from OpsKnight. Your Twilio voice configuration is working.',
        },
      });
      return { success: true };
    }

    if (channel === 'WHATSAPP') {
      if (!user.phoneNumber) {
        return {
          success: false,
          error: 'Please enter and save a valid WhatsApp phone number in E.164 format first.',
        };
      }
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'WHATSAPP',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.phoneNumber,
        userId: user.id,
        templateKey: 'test-whatsapp',
        sourceType: 'USER',
        sourceId: user.id,
        eventKey: `manual-test-whatsapp:${crypto.randomUUID()}`,
        displayMessage: 'Test WhatsApp notification',
        priority: 2,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        payload: {
          kind: 'WHATSAPP',
          to: user.phoneNumber,
          message:
            '🔔 OpsKnight Test Alert: Your WhatsApp notification channel is active and receiving incident alerts.',
        },
      });
      return { success: true };
    }

    if (channel === 'PUSH') {
      const pushConfig = await getPushConfig();
      if (!pushConfig.enabled) {
        return { success: false, error: 'Push notifications are not enabled on the server.' };
      }
      await enqueueCentralNotification({
        category: 'SYSTEM',
        channel: 'PUSH',
        recipientType: 'USER',
        recipientId: user.id,
        recipientAddress: user.id,
        userId: user.id,
        templateKey: 'test-push',
        sourceType: 'USER',
        sourceId: user.id,
        eventKey: `manual-test-push:${crypto.randomUUID()}`,
        displayMessage: 'Test push notification',
        priority: 2,
        expiresAt: new Date(Date.now() + 10 * 60_000),
        payload: {
          kind: 'PUSH',
          userId: user.id,
          title: '🔔 OpsKnight Test Alert',
          body: `Hello ${user.name || 'there'}! Your push notification channel is active.`,
          data: { url: '/settings/profile?tab=notifications', type: 'test' },
        },
      });
      return { success: true };
    }

    return { success: false, error: 'Invalid notification channel.' };
  } catch (error) {
    return {
      success: false,
      error: actionErrorMessage(error, 'Failed to send test notification.'),
    };
  }
}

export async function updatePassword(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    await assertPasswordOperationAllowed();
    const fields = passwordChangeSchema.safeParse({
      currentPassword: formData.get('currentPassword') ?? '',
      newPassword: formData.get('newPassword') ?? '',
      confirmPassword: formData.get('confirmPassword') ?? '',
    });
    if (!fields.success) return { error: 'Invalid password change request.' };
    const { currentPassword, newPassword, confirmPassword } = fields.data;

    // Every attempt counts, so the current password cannot be guessed from a stolen session.
    const rate = await checkRateLimit(`settings:password-change:${user.id}`, 10, 15 * 60_000);
    if (!rate.allowed) {
      return { error: 'Too many password change attempts. Try again in a few minutes.' };
    }

    const passwordError = validatePasswordStrength(newPassword);
    if (passwordError) {
      return { error: passwordError };
    }

    if (newPassword !== confirmPassword) {
      return { error: 'Passwords do not match.' };
    }

    const credentials = await prisma.user.findUnique({
      where: { id: user.id },
      select: {
        passwordHash: true,
        name: true,
        email: true,
        phoneNumber: true,
        smsNotificationsEnabled: true,
      },
    });
    if (!credentials) return { error: 'User not found.' };

    if (credentials.passwordHash) {
      const valid = await bcrypt.compare(currentPassword, credentials.passwordHash);
      if (!valid) {
        return { error: 'Current password is incorrect.' };
      }
    } else {
      // An SSO-only account has no current password to prove, so require a fresh sign-in instead.
      await assertRecentAuthentication(undefined, 'setting a local password');
    }

    const passwordHash = await bcrypt.hash(newPassword, 12);
    await prisma.$transaction(async tx => {
      await assertPasswordOperationAllowed(tx);
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR UPDATE`;
      const current = await tx.user.findUnique({
        where: { id: user.id },
        select: { passwordHash: true, tokenVersion: true, status: true },
      });
      if (
        !current ||
        current.status !== 'ACTIVE' ||
        current.tokenVersion !== user.tokenVersion ||
        current.passwordHash !== credentials.passwordHash
      )
        throw new Error(
          'Credentials or account security state changed. Sign in again before changing your password.'
        );
      await tx.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          tokenVersion: { increment: 1 },
          mcpRevocationVersion: { increment: 1 },
        },
      });
      const { revokeAllRegisteredSessions } = await import('@/lib/session-registry');
      await revokeAllRegisteredSessions(user.id, tx);
      await logAudit(
        {
          action: 'user.password.updated',
          entityType: 'USER',
          actorId: user.id,
          entityId: user.id,
        },
        tx
      );
    });
    const { invalidateSessionSecurityProjection } =
      await import('@/lib/session-security-projection');
    invalidateSessionSecurityProjection(user.id);

    await sendPasswordChangedNotice(
      { ...credentials, id: user.id },
      `settings:${user.id}:${randomUUID()}`,
      new Date()
    );

    revalidatePath('/settings/security');
    return { success: true };
  } catch (error) {
    return { error: actionErrorMessage(error, 'Unable to update password.') };
  }
}

export async function createApiKey(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    const name = (formData.get('name') as string | null)?.trim() ?? '';
    const scopes = formData.getAll('scopes').filter(Boolean) as string[];
    const expirationDays = Number(formData.get('expirationDays') || 90);
    const requestedScopes = scopes.filter(isApiScope);
    if (!name) {
      return { error: 'Name is required.' };
    }
    if (requestedScopes.length === 0) {
      return { error: 'At least one valid permission scope must be selected.' };
    }
    // Issuance rules come from the shared scope registry, not a list local to this action.
    const disallowed = disallowedScopesForRole(user.role, requestedScopes);
    if (disallowed.length > 0) {
      return {
        error: `Your role cannot issue these scopes: ${disallowed.join(', ')}.`,
      };
    }
    const finalScopes = requestedScopes;
    if (!Number.isInteger(expirationDays) || expirationDays < 1 || expirationDays > 365) {
      return { error: 'API keys must expire between 1 and 365 days.' };
    }
    // A key with administrator scopes is a long-lived admin credential: ask for a recent sign-in, as MCP tokens do.
    if (adminOnlyScopes(finalScopes).length > 0) {
      await assertRecentAuthentication(undefined, 'creating an API key with administrator scopes');
    }

    const expiresAt = new Date(Date.now() + expirationDays * 24 * 60 * 60 * 1000);
    const { token, prefix, tokenHash } = generateApiKey();

    await prisma.$transaction(async tx => {
      await assertApiKeyCapacity(tx, user.id);
      const key = await tx.apiKey.create({
        data: {
          name,
          prefix,
          tokenHash,
          scopes: finalScopes,
          userId: user.id,
          expiresAt,
        },
      });

      await logAudit(
        {
          action: 'api_key.created',
          entityType: 'API_KEY',
          entityId: key.id,
          actorId: user.id,
          details: { name, prefix, scopes: finalScopes, expiresAt: expiresAt.toISOString() },
        },
        tx
      );
    });

    revalidatePath('/settings/api-keys');
    return { success: true, token };
  } catch (error) {
    return { error: actionErrorMessage(error, 'Unable to create API key.') };
  }
}

// Returns the failure reason instead of throwing: Next.js masks thrown messages in production.
export async function revokeApiKey(formData: FormData): Promise<{ error?: string }> {
  const keyId = formData.get('keyId') as string | null;
  if (!keyId) {
    return { error: 'No API key was selected.' };
  }

  const user = await getCurrentUser();
  const key = await prisma.apiKey.findUnique({
    where: { id: keyId },
    select: { id: true, userId: true, tokenHash: true },
  });
  if (
    !key ||
    (!capabilitiesOf(user).includes(CAPABILITIES.ADMIN_MANAGE) && key.userId !== user.id)
  ) {
    return { error: 'API key not found or you do not have permission to revoke it.' };
  }

  await prisma.$transaction(async tx => {
    const result = await tx.apiKey.updateMany({
      where: {
        id: keyId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });

    if (result.count === 0) return;

    await logAudit(
      {
        action: 'api_key.revoked',
        entityType: 'API_KEY',
        entityId: keyId,
        actorId: user.id,
        details: { ownerId: key.userId },
      },
      tx
    );
  });

  if (key.tokenHash) {
    invalidateV2AuthCache(key.tokenHash);
  }

  revalidatePath('/settings/api-keys');
  return {};
}

export async function createServiceAccountAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    if (!capabilitiesOf(user).includes(CAPABILITIES.ADMIN_MANAGE)) {
      return { error: 'Only administrators can create service accounts.' };
    }

    const name = (formData.get('name') as string | null)?.trim() ?? '';
    const role = (formData.get('role') as string | null)?.trim() ?? 'RESPONDER';
    const description = (formData.get('description') as string | null)?.trim() || undefined;
    const teamIds = formData.getAll('teamIds').filter(Boolean) as string[];

    if (!name) {
      return { error: 'Service account name is required.' };
    }
    // Service accounts outlive time-boxed admin grants, so only a permanent admin may create one.
    if (user.baseRole !== 'ADMIN') {
      return {
        error:
          'Only an assigned administrator can create service accounts. Temporary admin access cannot do this.',
      };
    }
    if (isAdministratorRole(role)) {
      await assertPermanentAdminForAdminTargets(user, [], role);
      await assertRecentAuthentication(undefined, 'creating an administrator service account');
    }

    await createServiceAccount({
      name,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- arbitrary JSON documents / erased generic route plumbing
      role: role as any,
      description,
      teamIds: teamIds.length > 0 ? teamIds : undefined,
      actorId: user.id,
      consoleSession: user.baseRole === 'ADMIN',
      auditSource: 'UI',
    });

    revalidatePath('/settings/api-keys');
    return { success: true, token: null };
  } catch (error) {
    return { error: actionErrorMessage(error, 'Unable to create service account.') };
  }
}

export async function issueServiceAccountTokenAction(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  try {
    const user = await getCurrentUser();
    if (!capabilitiesOf(user).includes(CAPABILITIES.ADMIN_MANAGE)) {
      return { error: 'Only administrators can issue service account tokens.' };
    }

    const serviceAccountId = (formData.get('serviceAccountId') as string | null)?.trim() ?? '';
    const name = (formData.get('name') as string | null)?.trim() ?? '';
    const scopes = formData.getAll('scopes').filter(Boolean) as string[];
    const expirationDaysParam = formData.get('expirationDays');
    // "0" is the form's explicit "never expires" choice; an absent value is not a choice.
    const neverExpires = expirationDaysParam === '0';
    const expiresInDays =
      expirationDaysParam && !neverExpires ? Number(expirationDaysParam) : undefined;

    if (!serviceAccountId) {
      return { error: 'Service account ID is required.' };
    }
    if (!name) {
      return { error: 'Token name is required.' };
    }
    if (scopes.length === 0) {
      return { error: 'At least one scope must be selected.' };
    }
    // Service account tokens outlive temporary admin grants, so only permanent admins may mint them.
    if (user.baseRole !== 'ADMIN') {
      return {
        error:
          'Only an assigned administrator can issue service account tokens. Temporary admin access cannot do this.',
      };
    }
    // A token for an ADMIN service account is an admin credential: same rule as creating the account.
    const account = await prisma.user.findUnique({
      where: { id: serviceAccountId },
      select: { role: true },
    });
    if (isAdministratorRole(account?.role)) {
      await assertPermanentAdminForAdminTargets(user, [serviceAccountId]);
      await assertRecentAuthentication(
        undefined,
        'issuing a token for an administrator service account'
      );
    }

    const result = await issueServiceAccountToken({
      serviceAccountId,
      name,
      scopes,
      expiresInDays: expiresInDays && expiresInDays > 0 ? expiresInDays : undefined,
      neverExpires,
      actorId: user.id,
      consoleSession: user.baseRole === 'ADMIN',
      auditSource: 'UI',
    });

    revalidatePath('/settings/api-keys');
    return { success: true, token: result.token };
  } catch (error) {
    return { error: actionErrorMessage(error, 'Unable to issue token.') };
  }
}

export async function revokeServiceAccountTokenAction(formData: FormData) {
  const serviceAccountId = formData.get('serviceAccountId') as string | null;
  const tokenId = formData.get('tokenId') as string | null;
  if (!serviceAccountId || !tokenId) return;

  const user = await getCurrentUser();
  if (!capabilitiesOf(user).includes(CAPABILITIES.ADMIN_MANAGE)) {
    throw new Error('Only administrators can revoke service account tokens.');
  }

  await revokeServiceAccountToken(serviceAccountId, tokenId, user.id, { auditSource: 'UI' });
  revalidatePath('/settings/api-keys');
}

export async function deleteServiceAccountAction(formData: FormData) {
  const serviceAccountId = formData.get('serviceAccountId') as string | null;
  if (!serviceAccountId) return;

  const user = await getCurrentUser();
  if (!capabilitiesOf(user).includes(CAPABILITIES.ADMIN_MANAGE)) {
    throw new Error('Only administrators can delete service accounts.');
  }

  await deleteServiceAccount(serviceAccountId, user.id, { auditSource: 'UI' });
  revalidatePath('/settings/api-keys');
}
