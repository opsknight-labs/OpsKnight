import { preserveScimOwnedOidcFields } from '@/lib/scim/lifecycle/oidc-profile';
import { LastAdministratorError } from '@/lib/users/last-administrator-error';
import { coerceBooleanClaim } from '@/lib/oidc/claims';
import {
  assertCurrentOidcRegistration,
  OidcRegistrationChangedError,
} from '@/lib/oidc/registration';
import { createHash, randomBytes } from 'node:crypto';
import { signInCodeForOidcFailure } from '@/lib/auth-control/messages';
import type { NextAuthOptions, User } from 'next-auth';
import OIDCProvider from '@/lib/oidc';
import CredentialsProvider from 'next-auth/providers/credentials';
import bcrypt from 'bcryptjs';
import { isServiceAccountIdentity } from '@/lib/service-account-identity';
import prisma from '@/lib/prisma';
import { logger } from '@/lib/logger';
import { getOidcConfig } from '@/lib/oidc-config';
import { requiresOidcEmailVerifiedClaim } from '@/lib/oidc-provider';
import { resolveOidcIdentityForSignIn } from '@/lib/oidc-identity-resolution';
import { v4 as uuidv4 } from 'uuid';
import { getDefaultAvatar, resolveUserAvatarUrl } from '@/lib/avatar';
import {
  SESSION_TOKEN_COOKIE_NAME,
  CALLBACK_URL_COOKIE_NAME,
  CSRF_TOKEN_COOKIE_NAME,
  PKCE_CODE_VERIFIER_COOKIE_NAME,
  STATE_COOKIE_NAME,
  NONCE_COOKIE_NAME,
  useSecureCookies,
} from '@/lib/auth-cookies';
import type { JWT } from 'next-auth/jwt';
import { customJwtEncode, customJwtDecode } from '@/lib/auth-jwt-encoder';
import { getEnterpriseSessionPolicy } from '@/lib/local-auth-policy';
import {
  checkAuthenticationPolicy,
  getDatabaseLocalAuthPolicy,
  getAuthenticationPolicy,
} from '@/lib/authentication-policy';
import {
  evaluateOidcRoleClaims,
  oidcClaimSnapshot,
  resolveSignInRole,
  type OidcRole,
} from '@/lib/oidc/role-mapping';
import { Prisma } from '@prisma/client';
import { getValidatedOidcRuntimeMetadata } from '@/lib/oidc-validation';
import { normalizeOidcIssuer } from '@/lib/oidc/issuer-migration';
import {
  getSessionSecurityProjection,
  getSessionProfileProjection,
  invalidateSessionSecurityProjection,
  resetSessionSecurityProjectionCache,
} from '@/lib/session-security-projection';

// Augmented types to avoid 'any' usage
type AugmentedJWT = JWT & {
  tokenVersion?: number;
  userFetchedAt?: number;
  error?: string;
  avatarUrl?: string | null;
  gender?: string | null;
  role?: string;
  /** True only when the user explicitly opted into an extended credential session. */
  rememberMe?: boolean;
  /** Last authenticated request seen for an OIDC session, in epoch milliseconds. */
  lastActivityAt?: number;
  /** Time OpsKnight established this OIDC session, in epoch milliseconds. */
  oidcAuthenticatedAt?: number;
  /** Absolute session expiration timestamp in epoch seconds, immutable from login. */
  absoluteExpiresAt?: number;
  /** Session expiration timestamp in epoch seconds. */
  sessionExpiresAt?: number;
  /** Trust-version of the provider configuration that issued this session. */
  oidcConfigVersion?: number;
  /** Authentication provider that established this session. */
  authProvider?: 'oidc' | 'credentials' | 'legacy-emergency';
  authenticationPolicyVersion?: number;
  issuedUnderPolicyVersion?: number;
  authenticatedAt?: number;
};

type AugmentedUser = User & {
  tokenVersion?: number;
  role?: string;
  rememberMe?: boolean;
  legacyEmergency?: boolean;
};

type OidcProfileClaims = Record<string, unknown>;

function profileClaims(profile: unknown): OidcProfileClaims {
  return profile && typeof profile === 'object' ? (profile as OidcProfileClaims) : {};
}

function stringClaim(claims: OidcProfileClaims, key: string): string | null {
  // Own-property lookup prevents prototype traversal for attacker-controlled claim names.
  const value = Object.getOwnPropertyDescriptor(claims, key)?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function isOidcEmailVerifiedStrict() {
  return (process.env.OIDC_REQUIRE_EMAIL_VERIFIED_STRICT ?? 'true').toLowerCase() === 'true';
}

const AUTH_OPTIONS_CACHE_TTL_MS = Number.parseInt(
  process.env.AUTH_OPTIONS_CACHE_TTL_MS ?? '5000',
  10
);

function safeTtlMs(value: number, fallback: number) {
  if (!Number.isFinite(value) || value < 0) return fallback;
  return value;
}

const AUTH_TTL_MS = safeTtlMs(AUTH_OPTIONS_CACHE_TTL_MS, 5000);

function normalizeIssuer(issuer: string) {
  return normalizeOidcIssuer(issuer);
}

async function requestHeadersForAudit() {
  try {
    const { headers } = await import('next/headers');
    const h = await headers();
    return {
      ua: h.get('user-agent') || 'Unknown',
      // The shared trust model: a client-supplied left-most X-Forwarded-For is never trusted.
      ip: (await import('@/lib/client-ip')).getClientIp(h),
    };
  } catch {
    return { ua: 'Unknown', ip: 'Unknown' };
  }
}

/**
 * Ends an OIDC sign-in with a specific, allow-listed code the login page can explain.
 * The reference ID ties what the person sees to this log entry and the login audit row.
 */
async function rejectOidcSignIn(
  reason: string,
  context: { email?: string | null; userId?: string; issuer?: string; providerType?: string | null }
): Promise<string> {
  const code = reason.startsWith('SSO_') ? reason : signInCodeForOidcFailure(reason);
  const ref = randomBytes(6).toString('hex');
  logger.warn('[Auth] OIDC sign-in rejected', {
    component: 'auth:signIn',
    reasonCode: reason,
    displayedCode: code,
    ref,
    issuer: context.issuer,
    providerType: context.providerType,
    userId: context.userId,
  });
  try {
    const { logLoginEvent } = await import('@/lib/login-audit');
    const { ip, ua } = await requestHeadersForAudit();
    await logLoginEvent({
      email: context.email || 'unknown',
      ip,
      userAgent: ua,
      eventType: 'LOGIN_FAILED',
      success: false,
      failureReason: 'SSO_FAILED',
      userId: context.userId,
      metadata: { provider: 'oidc', reasonCode: reason, ref },
    });
  } catch {
    // Audit failure must not change what the person sees.
  }
  let notified = false;
  if (
    context.email &&
    (reason === 'OIDC_LINK_NOT_APPROVED' || reason === 'OIDC_LINK_APPROVAL_EXPIRED')
  ) {
    const { recordOidcLinkingRequest } = await import('@/lib/oidc-linking-requests');
    notified = await recordOidcLinkingRequest(context.email, reason);
  }
  const params = new URLSearchParams({ error: code, ref });
  if (notified) params.set('notified', '1');
  return `/login?${params.toString()}`;
}

function isLastAdministratorConflict(error: unknown) {
  return error instanceof LastAdministratorError;
}

function clearSessionToken(token: AugmentedJWT, reason: string) {
  token.error = reason;
  delete token.sub;
  delete token.role;
  delete token.email;
  delete token.name;
  delete token.lastActivityAt;
  delete token.oidcAuthenticatedAt;
  delete token.oidcConfigVersion;
  delete token.authProvider;
  delete token.sessionExpiresAt;
  delete token.absoluteExpiresAt;
  return token;
}

let authOptionsCache:
  | {
      value: NextAuthOptions;
      key: string;
      expiresAt: number;
    }
  | undefined;
let authOptionsInFlight: { key: string; promise: Promise<NextAuthOptions> } | undefined;

let timingHashPromise: Promise<string> | null = null;
/** Runs one bcrypt comparison at the production cost against a throwaway hash. */
export async function spendPasswordCheckTime(password: string): Promise<void> {
  timingHashPromise ??= bcrypt.hash('opsknight-timing-equalizer', 12);
  await bcrypt.compare(password, await timingHashPromise);
}

export async function hashPassword(password: string) {
  return bcrypt.hash(password, 12);
}

export async function getAuthOptions(): Promise<NextAuthOptions> {
  let localAuthPolicy: Awaited<ReturnType<typeof getDatabaseLocalAuthPolicy>>;
  try {
    localAuthPolicy = await getDatabaseLocalAuthPolicy();
  } catch (error) {
    // Retain decoding options during a brief DB outage. Every authorize/signIn/JWT
    // callback still performs its own policy check and fails protected access closed.
    if (authOptionsCache && authOptionsCache.expiresAt > Date.now()) return authOptionsCache.value;
    throw error;
  }
  const oidcConfig = localAuthPolicy.oidcLoginEnabled ? await getOidcConfig() : null;
  const registrationKey = createHash('sha256').update(JSON.stringify(oidcConfig)).digest('hex');
  const key = createHash('sha256')
    .update(JSON.stringify([localAuthPolicy, registrationKey]))
    .digest('hex');
  const now = Date.now();
  // Module-level cache to avoid repeatedly constructing options (and reloading OIDC config)
  // across multiple server component renders / API calls within a short window.
  if (authOptionsCache && authOptionsCache.key === key && authOptionsCache.expiresAt > now) {
    return authOptionsCache.value;
  }

  if (authOptionsInFlight?.key === key) {
    return authOptionsInFlight.promise;
  }

  const promise: Promise<NextAuthOptions> = (async () => {
    const oidcValidation = oidcConfig
      ? await getValidatedOidcRuntimeMetadata(oidcConfig.issuer, {
          tokenEndpointAuthMethod: oidcConfig.tokenEndpointAuthMethod,
        })
      : null;
    const activeOidcConfig =
      oidcConfig && oidcValidation?.isValid && oidcValidation.metadata ? oidcConfig : null;
    // Enterprise OIDC sessions have independent absolute, idle, renewal,
    // and server-side revocation boundaries. Credential sessions use a short
    // default and an explicit, bounded responder-device opt-in.
    const enterpriseSession = getEnterpriseSessionPolicy({
      sessionMaxAgeSeconds: oidcConfig?.sessionMaxAgeSeconds,
      sessionIdleTimeoutSeconds: oidcConfig?.sessionIdleTimeoutSeconds,
    });
    const oidcSessionMaxAgeSeconds = enterpriseSession.maximumAgeSeconds;
    const credentialSessionMaxAgeSeconds = 60 * 60 * 24 * 7;
    const rememberMeMaxAgeSeconds = 60 * 60 * 24 * 90;
    const sessionUpdateAgeSeconds = enterpriseSession.updateAgeSeconds;
    if (activeOidcConfig) {
      logger.info('[Auth] OIDC provider will be enabled', {
        component: 'auth',
        issuer: activeOidcConfig.issuer,
        clientId: activeOidcConfig.clientId,
      });
    } else if (oidcConfig) {
      logger.error('[Auth] OIDC provider disabled because runtime metadata validation failed', {
        component: 'auth',
        error: oidcValidation?.error ?? 'Validated runtime metadata was unavailable',
      });
    } else {
      logger.debug('[Auth] OIDC provider not available, using credentials only', {
        component: 'auth',
      });
    }

    return {
      session: {
        strategy: 'jwt',
        maxAge: rememberMeMaxAgeSeconds,
        updateAge: sessionUpdateAgeSeconds,
      },
      jwt: {
        maxAge: rememberMeMaxAgeSeconds,
        encode: customJwtEncode,
        decode: customJwtDecode,
      },
      useSecureCookies,
      cookies: {
        sessionToken: {
          name: SESSION_TOKEN_COOKIE_NAME,
          options: {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
          },
        },
        callbackUrl: {
          name: CALLBACK_URL_COOKIE_NAME,
          options: {
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
          },
        },
        csrfToken: {
          name: CSRF_TOKEN_COOKIE_NAME,
          options: {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
          },
        },
        pkceCodeVerifier: {
          name: PKCE_CODE_VERIFIER_COOKIE_NAME,
          options: {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
            maxAge: 900,
          },
        },
        state: {
          name: STATE_COOKIE_NAME,
          options: {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
            maxAge: 900,
          },
        },
        nonce: {
          name: NONCE_COOKIE_NAME,
          options: {
            httpOnly: true,
            sameSite: 'lax',
            path: '/',
            secure: useSecureCookies,
            maxAge: 900,
          },
        },
      },
      // Host headers affect OAuth callback construction. The edge middleware
      // host firewall strictly validates all incoming hosts before they can reach
      // NextAuth (unknown hosts -> 421, status hosts -> 404). Therefore, host trust
      // is enabled by default, while still allowing an explicit AUTH_TRUST_HOST=false override.
      trustHost: process.env.AUTH_TRUST_HOST?.toLowerCase() !== 'false',
      providers: [
        ...(activeOidcConfig && oidcValidation?.metadata
          ? [
              OIDCProvider({
                clientId: activeOidcConfig.clientId,
                clientSecret: activeOidcConfig.clientSecret,
                issuer: activeOidcConfig.issuer,
                customScopes: activeOidcConfig.customScopes ?? null,
                metadata: oidcValidation.metadata,
                tokenEndpointAuthMethod: activeOidcConfig.tokenEndpointAuthMethod,
                providerType: activeOidcConfig.providerType,
                organizationId: activeOidcConfig.organizationId,
              }),
            ]
          : []),
        ...(localAuthPolicy.enabled
          ? [
              CredentialsProvider({
                name: 'Email & Password',
                credentials: {
                  email: { label: 'Email', type: 'email' },
                  password: { label: 'Password', type: 'password' },
                  rememberMe: { label: 'Remember Me', type: 'text' },
                },
                async authorize(credentials, req) {
                  const {
                    checkLoginAttempt,
                    recordFailedAttempt,
                    resetLoginAttempts,
                    isValidEmail,
                  } = await import('@/lib/login-security');
                  const { logLoginSuccess, logLoginFailed, logLoginBlocked } =
                    await import('@/lib/login-audit');

                  // Capped before anything is logged: an address longer than RFC 5321 allows
                  // (320) cannot be valid, and attacker-sized strings must not reach AuditLog.
                  const email = (credentials?.email?.toLowerCase().trim() || '').slice(0, 320);
                  const password = credentials?.password || '';
                  const userAgentHeader = (req?.headers?.['user-agent'] as string) || '';
                  // Session trust is an explicit user choice. Form factor/user-agent
                  // must never silently turn a browser into a long-lived trusted device.
                  const currentPolicy = await getAuthenticationPolicy();
                  const legacyEmergency =
                    currentPolicy.mode === 'SSO_REQUIRED' &&
                    currentPolicy.legacyEmergencyEmail === email;
                  const rememberMe =
                    !legacyEmergency &&
                    !currentPolicy.passwordRecoveryUserId &&
                    credentials?.rememberMe === 'true';
                  if (legacyEmergency) {
                    const { recordEmergencyFailure } = await import('@/lib/auth-control/emergency');
                    await recordEmergencyFailure(
                      'legacy',
                      'NORMAL_LOGIN_REJECTED_USE_RECOVERY_PAGE'
                    );
                    return null;
                  }
                  const { getClientIp } = await import('@/lib/client-ip');
                  const ip = getClientIp(req?.headers);
                  const userAgent = userAgentHeader || 'Unknown';

                  const passwordPrincipal = currentPolicy.passwordRecoveryUserId
                    ? await prisma.user.findUnique({ where: { email }, select: { id: true } })
                    : null;
                  if (
                    !(
                      await checkAuthenticationPolicy('PASSWORD_LOGIN', {
                        email,
                        id: passwordPrincipal?.id,
                      })
                    ).allowed
                  ) {
                    await logLoginBlocked(email || 'unknown', ip, userAgent, 'LOCAL_AUTH_DISABLED');
                    return null;
                  }

                  logger.debug('[Auth-Debug] Authorize started', {
                    component: 'auth:credentials',
                    email,
                    ip,
                  });

                  if (!email || !isValidEmail(email)) {
                    await logLoginFailed(email || 'unknown', ip, userAgent, 'INVALID_EMAIL_FORMAT');
                    return null;
                  }

                  if (!password) {
                    await logLoginFailed(email, ip, userAgent, 'INVALID_CREDENTIALS');
                    return null;
                  }

                  const { checkRateLimit, releaseRateLimit } = await import('@/lib/rate-limit');
                  const ACCOUNT_WINDOW_MS = 15 * 60 * 1000;
                  const normalizedIp = ip || 'unknown';
                  // Scope the strict lockout to (email, ip) so one attacker cannot lock out
                  // password login for a legitimate responder on another IP, while retaining a
                  // higher account-wide ceiling against distributed spraying.
                  const accountIpKey = `auth:credentials:account:${email}:ip:${normalizedIp}`;
                  const accountCeilingKey = `auth:credentials:account:${email}`;
                  const accountIpReservation = await checkRateLimit(
                    accountIpKey,
                    10,
                    ACCOUNT_WINDOW_MS
                  );
                  const accountReservation = await checkRateLimit(
                    accountCeilingKey,
                    50,
                    ACCOUNT_WINDOW_MS
                  );
                  const refundAccountAttempt = async () => {
                    await releaseRateLimit(
                      accountIpKey,
                      ACCOUNT_WINDOW_MS,
                      accountIpReservation.resetAt
                    );
                    await releaseRateLimit(
                      accountCeilingKey,
                      ACCOUNT_WINDOW_MS,
                      accountReservation.resetAt
                    );
                  };
                  if (!accountIpReservation.allowed || !accountReservation.allowed) {
                    const resetAt = !accountIpReservation.allowed
                      ? accountIpReservation.resetAt
                      : accountReservation.resetAt;
                    await logLoginBlocked(
                      email,
                      ip,
                      userAgent,
                      'RATE_LIMITED',
                      Math.max(0, resetAt - Date.now())
                    );
                    return null;
                  }

                  const attemptCheck = checkLoginAttempt(email, ip);
                  if (!attemptCheck.allowed) {
                    await logLoginBlocked(
                      email,
                      ip,
                      userAgent,
                      'ACCOUNT_LOCKED',
                      attemptCheck.lockoutDurationMs || undefined
                    );
                    console.warn('[Auth] Login blocked - account locked', {
                      email,
                      ip,
                      lockedUntil: attemptCheck.lockedUntil?.toISOString(),
                    });
                    return null;
                  }

                  const user = await prisma.user.findUnique({ where: { email } });
                  // Machine identities authenticate with API tokens only, never a browser session.
                  if (user && isServiceAccountIdentity(user)) {
                    await spendPasswordCheckTime(password);
                    await logLoginFailed(email, ip, userAgent, 'USER_NOT_FOUND');
                    return null;
                  }
                  if (!user || !user.passwordHash) {
                    // Same bcrypt cost as a real check, so latency does not reveal which
                    // addresses have accounts.
                    await spendPasswordCheckTime(password);
                    recordFailedAttempt(email, ip);
                    await logLoginFailed(email, ip, userAgent, 'USER_NOT_FOUND');
                    logger.debug('[Auth-Debug] User not found or no password hash', {
                      component: 'auth:credentials',
                      email,
                    });
                    return null;
                  }

                  if (
                    currentPolicy.passwordRecoveryUserId &&
                    (user.role !== 'ADMIN' || user.status !== 'ACTIVE')
                  )
                    return null;

                  const isValid = await bcrypt.compare(password, user.passwordHash);
                  if (!isValid) {
                    const result = recordFailedAttempt(email, ip);
                    await logLoginFailed(
                      email,
                      ip,
                      userAgent,
                      'INVALID_CREDENTIALS',
                      result.attemptCount
                    );

                    if (result.locked) {
                      console.warn('[Auth] Account locked after failed attempts', {
                        email,
                        attemptCount: result.attemptCount,
                        lockoutDurationMs: result.lockoutDurationMs,
                      });
                    }
                    logger.debug('[Auth-Debug] Invalid Password', {
                      component: 'auth:credentials',
                      email,
                    });
                    return null;
                  }

                  await refundAccountAttempt();

                  if (user.status === 'DISABLED') {
                    // Only after the password proved who is asking, say why sign-in stopped.
                    await logLoginFailed(email, ip, userAgent, 'USER_DISABLED');
                    throw new Error('AccountDisabled');
                  }

                  resetLoginAttempts(email, ip);
                  await logLoginSuccess(email, user.id, ip, userAgent, 'credentials');

                  if (rememberMe) {
                    logger.debug('[Auth] User requested extended session', { userId: user.id });
                  }

                  if (user.status !== 'ACTIVE') {
                    await prisma.user.update({
                      where: { email: user.email },
                      data: {
                        status: 'ACTIVE',
                        invitedAt: null,
                        deactivatedAt: null,
                      },
                    });
                  }

                  logger.debug('[Auth-Debug] Authorize Success', {
                    component: 'auth:credentials',
                    id: user.id,
                    tokenVersion: user.tokenVersion,
                  });

                  return {
                    id: user.id,
                    name: user.name,
                    email: user.email,
                    role: user.role,
                    tokenVersion: user.tokenVersion,
                    rememberMe,
                    legacyEmergency,
                  } as User & { rememberMe: boolean };
                },
              }),
            ]
          : []),
      ],
      pages: {
        signIn: '/login',
        signOut: '/auth/signout',
        // Branded page instead of NextAuth's built-in one; only fixed error codes reach it.
        error: '/login',
      },
      events: {
        async signOut({ token }) {
          const email = typeof token?.email === 'string' ? token.email : null;
          const userId = typeof token?.sub === 'string' ? token.sub : null;
          if (!email || !userId) return;
          const { revokeSessionForSignOut } = await import('@/lib/signout-session');
          await revokeSessionForSignOut(token);
          try {
            const { logLogout } = await import('@/lib/login-audit');
            const { ip, ua } = await requestHeadersForAudit();
            await logLogout(email, userId, ip, ua);
          } catch {
            // Sign-out must complete even when audit logging fails.
          }
        },
      },
      callbacks: {
        async jwt({ token, user, account, trigger, session }) {
          logger.debug('[Auth-Debug] JWT callback started', {
            component: 'auth:jwt',
            hasSub: !!token.sub,
            sub: token.sub,
            trigger: trigger || 'none',
          });

          // Decode could not reach the session registry: keep the token as-is (still
          // flagged, so unauthorized) rather than letting a later DB lookup clear the flag.
          if (!user && (token as AugmentedJWT).error === 'SECURITY_LOOKUP_UNAVAILABLE') {
            return token;
          }

          if (user) {
            try {
              (token as AugmentedJWT).issuedUnderPolicyVersion = (
                await getAuthenticationPolicy()
              ).version;
            } catch {
              return clearSessionToken(token as AugmentedJWT, 'AUTHENTICATION_POLICY_UNAVAILABLE');
            }
          }

          if (user && account) {
            delete (token as AugmentedJWT).error;
            (token as AugmentedJWT).authProvider =
              account.provider === 'oidc'
                ? 'oidc'
                : (user as AugmentedUser).legacyEmergency
                  ? 'legacy-emergency'
                  : 'credentials';
            (token as AugmentedJWT).authenticatedAt = Date.now();
            if (!token.jti || typeof token.jti !== 'string') {
              token.jti = uuidv4();
            }
            logger.debug('[Auth-Debug] Initial Sign In', {
              component: 'auth:jwt',
              userId: user.id,
              provider: account.provider,
            });

            if (account.provider === 'oidc') {
              try {
                const activeConfig = await getOidcConfig();
                if (
                  !activeConfig ||
                  createHash('sha256').update(JSON.stringify(activeConfig)).digest('hex') !==
                    registrationKey
                ) {
                  return clearSessionToken(token as AugmentedJWT, 'OIDC_CONFIGURATION_UNAVAILABLE');
                }
                const issuer = activeConfig?.issuer ? normalizeIssuer(activeConfig.issuer) : null;
                const subject = account.providerAccountId || null;
                const identity =
                  issuer && subject
                    ? await prisma.oidcIdentity.findUnique({
                        where: { issuer_subject: { issuer, subject } },
                        select: { userId: true },
                      })
                    : null;

                const dbUser = identity
                  ? await prisma.user.findUnique({ where: { id: identity.userId } })
                  : null;

                if (!dbUser || dbUser.status === 'DISABLED' || isServiceAccountIdentity(dbUser)) {
                  logger.error('[Auth] JWT callback - stable OIDC identity not resolvable', {
                    component: 'auth:jwt',
                    issuer,
                    hasSubject: Boolean(subject),
                    linkedUserId: identity?.userId ?? null,
                  });
                  return clearSessionToken(token as AugmentedJWT, 'OIDC_IDENTITY_NOT_RESOLVABLE');
                }

                token.sub = dbUser.id;
                token.role = dbUser.role;
                token.name = dbUser.name;
                token.email = dbUser.email;
                (token as AugmentedJWT).tokenVersion = dbUser.tokenVersion ?? 0;
                (token as AugmentedJWT).lastActivityAt = Date.now();
                (token as AugmentedJWT).oidcAuthenticatedAt = Date.now();
                (token as AugmentedJWT).oidcConfigVersion = activeConfig.configVersion;
              } catch (error) {
                logger.error('[Auth] JWT callback - OIDC identity lookup failed', {
                  component: 'auth:jwt',
                  error,
                });
                return clearSessionToken(token as AugmentedJWT, 'OIDC_IDENTITY_LOOKUP_FAILED');
              }
            } else {
              delete (token as AugmentedJWT).error;
              token.role = (user as AugmentedUser).role;
              token.sub = user.id;
              token.name = user.name;
              token.email = user.email;
              (token as AugmentedJWT).tokenVersion = (user as AugmentedUser).tokenVersion ?? 0;
              (token as AugmentedJWT).rememberMe = (user as AugmentedUser).rememberMe === true;
            }

            (token as AugmentedJWT).lastActivityAt = Date.now();
            const remember = (token as AugmentedJWT).rememberMe === true;
            const isOidc = account.provider === 'oidc';
            const nowSec = Math.floor(Date.now() / 1000);

            const oidcRenewalWindowSeconds = enterpriseSession.maximumAgeSeconds;
            const oidcAbsoluteMaxAgeSeconds = Math.max(
              enterpriseSession.reauthenticateAfterSeconds,
              oidcRenewalWindowSeconds * 2
            );

            const isLegacyEmergency = (token as AugmentedJWT).authProvider === 'legacy-emergency';
            const sessionTtlSeconds = isLegacyEmergency
              ? 3600
              : isOidc
                ? oidcRenewalWindowSeconds
                : remember
                  ? rememberMeMaxAgeSeconds
                  : credentialSessionMaxAgeSeconds;

            const absoluteTtlSeconds = isLegacyEmergency
              ? 3600
              : isOidc
                ? oidcAbsoluteMaxAgeSeconds
                : remember
                  ? rememberMeMaxAgeSeconds
                  : credentialSessionMaxAgeSeconds * 4;

            const sessionExpiresAt = nowSec + sessionTtlSeconds;
            const absoluteExpiresAt = nowSec + absoluteTtlSeconds;

            token.exp = sessionExpiresAt;
            (token as AugmentedJWT).sessionExpiresAt = sessionExpiresAt;
            (token as AugmentedJWT).absoluteExpiresAt = absoluteExpiresAt;
          } else if (user) {
            delete (token as AugmentedJWT).error;
            if (!token.jti || typeof token.jti !== 'string') {
              token.jti = uuidv4();
            }
            logger.debug('[Auth-Debug] Initial Sign In (Fallback)', {
              component: 'auth:jwt',
              userId: user.id || (user as AugmentedUser).id,
            });
            token.role = (user as AugmentedUser).role;
            token.sub = user.id ?? (user as AugmentedUser).id ?? token.sub;
            token.name = user.name;
            token.email = user.email;
            (token as AugmentedJWT).tokenVersion = (user as AugmentedUser).tokenVersion ?? 0;
            const nowSec = Math.floor(Date.now() / 1000);
            const sessionExpiresAt = nowSec + credentialSessionMaxAgeSeconds;
            token.exp = sessionExpiresAt;
            (token as AugmentedJWT).sessionExpiresAt = sessionExpiresAt;
            (token as AugmentedJWT).absoluteExpiresAt = nowSec + credentialSessionMaxAgeSeconds * 4;
          }

          const augmentedToken = token as AugmentedJWT;
          if (augmentedToken.authProvider === 'legacy-emergency')
            return clearSessionToken(augmentedToken, 'EMERGENCY_RECOVERY_ONLY');
          let isProfileRefresh = false;

          if (trigger === 'update') {
            const updatePayload = session as
              | {
                  activity?: boolean;
                  extendSession?: boolean;
                  profileRefresh?: boolean;
                  force?: boolean;
                }
              | undefined;
            const currentTime = Date.now();
            const currentTimeSec = Math.floor(currentTime / 1000);
            if (updatePayload?.activity || updatePayload?.extendSession) {
              augmentedToken.lastActivityAt = currentTime;
            }
            if (
              updatePayload?.extendSession &&
              typeof augmentedToken.sessionExpiresAt === 'number'
            ) {
              const isOidc = Boolean(augmentedToken.oidcAuthenticatedAt);
              const remember = augmentedToken.rememberMe === true;

              const renewalWindowSeconds = isOidc
                ? oidcSessionMaxAgeSeconds
                : remember
                  ? rememberMeMaxAgeSeconds
                  : credentialSessionMaxAgeSeconds;

              let absoluteCap = augmentedToken.absoluteExpiresAt;
              if (typeof absoluteCap !== 'number') {
                absoluteCap =
                  isOidc && augmentedToken.oidcAuthenticatedAt
                    ? Math.floor(
                        (augmentedToken.oidcAuthenticatedAt + oidcSessionMaxAgeSeconds * 1000) /
                          1000
                      )
                    : remember
                      ? currentTimeSec + rememberMeMaxAgeSeconds
                      : currentTimeSec + credentialSessionMaxAgeSeconds * 4;
                augmentedToken.absoluteExpiresAt = absoluteCap;
              }

              const renewedExpiresAt = currentTimeSec + renewalWindowSeconds;
              const effectiveExpiresAt = Math.min(absoluteCap, renewedExpiresAt);

              if (effectiveExpiresAt > augmentedToken.sessionExpiresAt) {
                augmentedToken.sessionExpiresAt = effectiveExpiresAt;
              }
              const currentExp = typeof token.exp === 'number' ? token.exp : 0;
              token.exp = Math.max(currentExp, augmentedToken.sessionExpiresAt);
            }
            if (updatePayload?.profileRefresh || updatePayload?.force) {
              isProfileRefresh = true;
            }
          }

          if (
            (typeof augmentedToken.sessionExpiresAt === 'number' &&
              Date.now() >= augmentedToken.sessionExpiresAt * 1000) ||
            (typeof augmentedToken.absoluteExpiresAt === 'number' &&
              Date.now() >= augmentedToken.absoluteExpiresAt * 1000)
          ) {
            return clearSessionToken(augmentedToken, 'SESSION_EXPIRED');
          }

          if (token.sub) {
            try {
              const decision = await checkAuthenticationPolicy(
                'SESSION',
                { id: token.sub, email: token.email },
                {
                  method:
                    augmentedToken.authProvider ??
                    (augmentedToken.oidcAuthenticatedAt ? 'oidc' : 'credentials'),
                  policyVersion: augmentedToken.issuedUnderPolicyVersion,
                }
              );
              if (!decision.allowed) return clearSessionToken(augmentedToken, decision.reason);
              augmentedToken.authenticationPolicyVersion = decision.version;
            } catch {
              augmentedToken.error = 'AUTHENTICATION_POLICY_UNAVAILABLE';
              return augmentedToken;
            }
          }

          if (!user && augmentedToken.oidcAuthenticatedAt) {
            const currentTime = Date.now();
            const currentConfig = await getOidcConfig();
            if (
              !currentConfig ||
              augmentedToken.oidcConfigVersion !== currentConfig.configVersion
            ) {
              return clearSessionToken(augmentedToken, 'OIDC_CONFIGURATION_CHANGED');
            }
            const currentPolicy = getEnterpriseSessionPolicy({
              sessionMaxAgeSeconds: currentConfig.sessionMaxAgeSeconds,
              sessionIdleTimeoutSeconds: currentConfig.sessionIdleTimeoutSeconds,
            });
            const effectiveReauthMs = currentPolicy.reauthenticateAfterSeconds * 1000;
            const effectiveIdleMs = currentPolicy.idleTimeoutSeconds * 1000;
            if (currentTime - augmentedToken.oidcAuthenticatedAt >= effectiveReauthMs) {
              return clearSessionToken(augmentedToken, 'OIDC_SESSION_RENEWAL_REQUIRED');
            }
            if (
              augmentedToken.lastActivityAt &&
              currentTime - augmentedToken.lastActivityAt >= effectiveIdleMs
            ) {
              return clearSessionToken(augmentedToken, 'OIDC_SESSION_IDLE_TIMEOUT');
            }
          }

          if (token.sub && typeof token.sub === 'string') {
            const currentTokenVersion = (token as AugmentedJWT).tokenVersion;
            try {
              if (isProfileRefresh) {
                const profileUser = await getSessionProfileProjection(token.sub);
                if (profileUser) {
                  if (
                    typeof currentTokenVersion === 'number' &&
                    profileUser.tokenVersion !== currentTokenVersion
                  ) {
                    return clearSessionToken(token as AugmentedJWT, 'SESSION_REVOKED');
                  }
                  delete (token as AugmentedJWT).error;
                  token.name = profileUser.name;
                  token.email = profileUser.email;
                  token.role = profileUser.role;
                  token.avatarUrl = profileUser.avatarUrl;
                  token.gender = profileUser.gender;
                  (token as AugmentedJWT).tokenVersion = profileUser.tokenVersion;
                }
              }

              const dbUser = await getSessionSecurityProjection(token.sub, true);

              if (dbUser) {
                delete (token as AugmentedJWT).error;
                const dbTokenVersion =
                  typeof dbUser.tokenVersion === 'number' ? dbUser.tokenVersion : 0;
                logger.debug('[Auth-Debug] User Check', {
                  component: 'auth:jwt',
                  dbId: token.sub,
                  dbVer: dbTokenVersion,
                  tokenVer: currentTokenVersion,
                });

                if (dbUser.status === 'DISABLED') {
                  return clearSessionToken(token as AugmentedJWT, 'USER_DISABLED');
                }

                if (
                  typeof currentTokenVersion === 'number' &&
                  dbTokenVersion !== currentTokenVersion
                ) {
                  logger.warn('[Auth-Debug] REVOKING SESSION: Version Mismatch', {
                    component: 'auth:jwt',
                    db: dbTokenVersion,
                    token: currentTokenVersion,
                  });
                  return clearSessionToken(token as AugmentedJWT, 'SESSION_REVOKED');
                }

                token.role = dbUser.role;
                (token as AugmentedJWT).tokenVersion = dbTokenVersion;
              } else {
                logger.warn('[Auth] User NOT FOUND in database; invalidating session', {
                  component: 'auth:jwt',
                  id: token.sub,
                });
                return clearSessionToken(token as AugmentedJWT, 'USER_NOT_FOUND');
              }
            } catch (error) {
              logger.error('[Auth] User DB verification failed; failing closed', {
                component: 'auth:jwt',
                id: token.sub,
                error,
              });
              // Availability tradeoff: Flag error so protected requests fail closed (session.user is cleared),
              // but preserve token.sub and credentials so temporary DB connectivity glitches don't permanently
              // overwrite the user's cookie and destroy valid sessions.
              (token as AugmentedJWT).error = 'SECURITY_LOOKUP_UNAVAILABLE';
              return token;
            }
            (token as AugmentedJWT).userFetchedAt = Date.now();
          } else {
            logger.debug('[Auth-Debug] No token.sub found!', { component: 'auth:jwt', token });
          }

          return token;
        },
        async session({ session, token }) {
          logger.debug('[Auth-Debug] Session callback', {
            component: 'auth:session',
            hasToken: !!token,
            sub: token?.sub,
            error: (token as AugmentedJWT)?.error,
          });

          if ((token as AugmentedJWT)?.error || !token.sub) {
            (session as unknown as { user: unknown }).user = undefined;
            if ((token as AugmentedJWT)?.error) {
              session.error = (token as AugmentedJWT).error;
            }
            logger.warn('[Auth-Debug] Session CLEARED due to error/missing sub', {
              component: 'auth:session',
            });
            return session;
          }

          const sessionJti = typeof token.jti === 'string' ? token.jti : undefined;
          if (session.user) {
            (session.user as AugmentedUser).role = token.role;
            (session.user as AugmentedUser).id = token.sub;
            (session.user as AugmentedUser).tokenVersion =
              (token as AugmentedJWT).tokenVersion ?? 0;
            session.user.name = (token.name as string) || session.user.name;
            session.user.email = (token.email as string) || session.user.email;
            const resolvedAvatar = resolveUserAvatarUrl(token.avatarUrl, token.name, token.sub);
            session.user.avatarUrl = resolvedAvatar;
            session.user.gender = token.gender;
            session.user.image = resolvedAvatar || getDefaultAvatar(token.name, token.sub);
            session.user.sessionId = sessionJti;
          }
          session.sessionId = sessionJti;
          session.authenticationMethod = (token as AugmentedJWT).authProvider;
          session.authenticationPolicyVersion = (token as AugmentedJWT).authenticationPolicyVersion;
          session.issuedUnderPolicyVersion = (token as AugmentedJWT).issuedUnderPolicyVersion;
          session.authenticatedAt = (token as AugmentedJWT).authenticatedAt;

          if (typeof (token as AugmentedJWT)?.sessionExpiresAt === 'number') {
            session.expires = new Date(
              (token as AugmentedJWT).sessionExpiresAt! * 1000
            ).toISOString();
          }

          if (typeof (token as AugmentedJWT)?.absoluteExpiresAt === 'number') {
            session.absoluteExpiresAt = (token as AugmentedJWT).absoluteExpiresAt;
          }

          return session;
        },
        async signIn({ user, account, profile }) {
          try {
            if (account?.provider !== 'oidc') {
              if (!user?.email) {
                logger.warn('[Auth] Sign-in rejected: missing email', {
                  component: 'auth:signIn',
                  provider: account?.provider ?? 'unknown',
                });
                return false;
              }
              return true;
            }

            if (!(await checkAuthenticationPolicy('OIDC_LOGIN')).allowed)
              return rejectOidcSignIn('SSO_NOT_AVAILABLE', { email: user?.email });
            const activeConfig = await getOidcConfig();
            if (!activeConfig) {
              logger.warn('[Auth] OIDC sign-in rejected: configuration missing or invalid', {
                component: 'auth:signIn',
              });
              return rejectOidcSignIn('SSO_NOT_AVAILABLE', { email: user?.email });
            }

            if (
              createHash('sha256').update(JSON.stringify(activeConfig)).digest('hex') !==
              registrationKey
            )
              return '/login?error=OIDC_CONFIGURATION_CHANGED';
            const claims = profileClaims(profile);
            const email =
              typeof user.email === 'string' && user.email.trim()
                ? user.email.trim().toLowerCase()
                : null;
            const emailVerifiedClaim = coerceBooleanClaim(claims.email_verified);

            if (emailVerifiedClaim === false) {
              return rejectOidcSignIn('SSO_EMAIL_UNVERIFIED', {
                email,
                providerType: activeConfig.providerType,
              });
            }

            const issuer = normalizeIssuer(activeConfig.issuer);
            const subject = account.providerAccountId || stringClaim(claims, 'sub');
            if (!subject) {
              return rejectOidcSignIn('SSO_SUBJECT_MISSING', { email, issuer });
            }

            const roleEvaluation = evaluateOidcRoleClaims(claims, activeConfig.roleMapping ?? [], {
              defaultRole: activeConfig.defaultRole,
              unmatchedPolicy: activeConfig.unmatchedPolicy,
              rolePrecedence: activeConfig.rolePrecedence,
            });
            logger.info('[Auth] OIDC role mapping evaluated', {
              component: 'auth:signIn',
              event:
                roleEvaluation.outcome === 'MATCHED'
                  ? 'OIDC_ROLE_MAPPING_MATCHED'
                  : roleEvaluation.outcome === 'INCOMPLETE'
                    ? 'OIDC_ROLE_CLAIMS_INCOMPLETE'
                    : 'OIDC_ROLE_MAPPING_DEFAULTED',
              mappedRole: roleEvaluation.role,
              missingClaims: roleEvaluation.missingClaims,
            });

            let resolution;
            try {
              resolution = await resolveOidcIdentityForSignIn({
                issuer,
                subject,
                email,
                displayName: user.name ?? null,
                providerType: activeConfig.providerType,
                emailVerifiedClaim,
                requireEmailVerifiedClaim: requiresOidcEmailVerifiedClaim(
                  activeConfig.providerType,
                  isOidcEmailVerifiedStrict()
                ),
                autoProvision: activeConfig.autoProvision,
                allowedDomains: activeConfig.allowedDomains,
                claims,
                providerConfigId: 'default',
                requireCurrentRegistration: true,
                clientId: activeConfig.clientId,
                configVersion: activeConfig.configVersion,
                organizationId: activeConfig.organizationId,
                denyUnmatched: roleEvaluation.deny,
                denyNewIncomplete:
                  roleEvaluation.outcome === 'INCOMPLETE' &&
                  activeConfig.unmatchedPolicy === 'DENY',
                initialRole: activeConfig.defaultRole,
                domainTrustedLinking: activeConfig.domainTrustedLinking === true,
              });
            } catch (error) {
              logger.error('[Auth] OIDC identity transaction failed', {
                component: 'auth:signIn',
                issuer,
                subject,
                error,
              });
              return rejectOidcSignIn('SSO_INTERNAL_ERROR', { email, issuer });
            }

            if (!resolution.ok) {
              if (resolution.reason === 'OIDC_CONFIGURATION_CHANGED')
                return '/login?error=OIDC_CONFIGURATION_CHANGED';
              return rejectOidcSignIn(resolution.reason, {
                email,
                issuer,
                providerType: activeConfig.providerType,
              });
            }

            const targetUser = resolution.user;
            user.id = targetUser.id;
            user.email = targetUser.email;
            user.name = targetUser.name ?? user.name;

            if (resolution.userCreated) {
              logger.info('[Auth] OIDC user provisioned atomically with identity', {
                component: 'auth:signIn',
                issuer,
                subject,
                userId: targetUser.id,
                event: 'OIDC_USER_PROVISIONED',
              });
            } else if (resolution.identityCreated) {
              logger.info('[Auth] OIDC identity linked to existing user', {
                component: 'auth:signIn',
                issuer,
                subject,
                userId: targetUser.id,
                approvalConsumed: resolution.approvalConsumed,
                linkMethod: resolution.linkMethod,
                event: 'OIDC_IDENTITY_LINKED',
              });
            }
            if (resolution.identityCreated) {
              try {
                const { logAudit } = await import('@/lib/audit');
                await logAudit({
                  action: resolution.userCreated ? 'user.oidc.provisioned' : 'user.oidc.linked',
                  entityType: 'USER',
                  entityId: targetUser.id,
                  actorId: targetUser.id,
                  source: 'AUTH',
                  details: {
                    issuer,
                    linkMethod: resolution.userCreated
                      ? 'JIT'
                      : (resolution.linkMethod ?? 'APPROVAL'),
                  },
                });
                // A pending access request is answered by the link itself.
                await prisma.oidcLinkingRequest.deleteMany({ where: { userId: targetUser.id } });
              } catch {
                // Audit and request cleanup never block a verified sign-in.
              }
            }

            const updateData: Record<string, unknown> = {};

            if (targetUser.status === 'INVITED') {
              updateData.status = 'ACTIVE';
              updateData.invitedAt = null;
              updateData.deactivatedAt = null;
              logger.info('[Auth] Activating invited user via OIDC', {
                component: 'auth:signIn',
                userId: targetUser.id,
                previousStatus: targetUser.status,
              });
            }

            // Unmatched people are refused when the workspace says so, unless an administrator
            // set their role explicitly.
            if (roleEvaluation.deny && targetUser.roleSource !== 'MANUAL') {
              return rejectOidcSignIn('OIDC_ROLE_UNMATCHED_DENIED', {
                email,
                issuer,
                userId: targetUser.id,
                providerType: activeConfig.providerType,
              });
            }

            if (roleEvaluation.outcome === 'INCOMPLETE') {
              logger.warn('[Auth] OIDC group claims incomplete; no role can be raised', {
                component: 'auth:signIn',
                userId: targetUser.id,
                reasonCode: 'OIDC_GROUPS_OVERAGE',
                providerType: activeConfig.providerType,
              });
              const { dedupedSecurityEvent } = await import('@/lib/auth-control/security-events');
              await dedupedSecurityEvent(
                `oidc-claims-incomplete:${targetUser.id}`,
                24 * 60 * 60 * 1000,
                'auth.oidc.claims.incomplete',
                targetUser.id,
                {
                  userId: targetUser.id,
                  reason: 'OIDC_GROUPS_OVERAGE',
                  previousRole: targetUser.role,
                  roleSource: targetUser.roleSource,
                }
              ).catch(() => undefined);
            }

            const resolvedRole = resolveSignInRole(
              roleEvaluation,
              {
                role: targetUser.role as OidcRole,
                roleSource: targetUser.roleSource as 'MANUAL' | 'OIDC' | 'SCIM',
                scimRoleMappingAdopted: targetUser.scimRoleMappingAdopted,
              },
              { firstLink: resolution.identityCreated }
            );
            // Stakeholders are never paged: someone still on call keeps their role (and signs in).
            const stakeholderBlockers = resolvedRole.changed
              ? await import('@/lib/users/stakeholder-role-guard').then(guard =>
                  guard.stakeholderConversionBlockers(
                    targetUser.id,
                    targetUser.role,
                    resolvedRole.role
                  )
                )
              : null;
            if (stakeholderBlockers) {
              logger.warn(
                '[Auth] OIDC stakeholder role skipped; the user still has paging duties',
                {
                  component: 'auth:signIn',
                  userId: targetUser.id,
                  previousRole: targetUser.role,
                  duties: stakeholderBlockers,
                  event: 'OIDC_STAKEHOLDER_ROLE_SKIPPED',
                }
              );
              const { dedupedSecurityEvent } = await import('@/lib/auth-control/security-events');
              await dedupedSecurityEvent(
                `oidc-stakeholder-skipped:${targetUser.id}`,
                24 * 60 * 60 * 1000,
                'auth.oidc.stakeholder_role_skipped',
                targetUser.id,
                {
                  userId: targetUser.id,
                  previousRole: targetUser.role,
                  duties: stakeholderBlockers,
                }
              ).catch(() => undefined);
            } else if (resolvedRole.changed) {
              if (resolvedRole.role !== targetUser.role) updateData.role = resolvedRole.role;
              if (resolvedRole.roleSource !== targetUser.roleSource)
                updateData.roleSource = resolvedRole.roleSource;
              logger.info('[Auth] OIDC role changed from mapping evaluation', {
                component: 'auth:signIn',
                userId: targetUser.id,
                previousRole: targetUser.role,
                newRole: resolvedRole.role,
                event: 'OIDC_ROLE_CHANGED',
              });
            }

            if (activeConfig.profileMapping) {
              const mapping = activeConfig.profileMapping;

              if (mapping.department && typeof claims[mapping.department] === 'string') {
                const department = (claims[mapping.department] as string).trim().slice(0, 128);
                if (department && department !== targetUser.department) {
                  updateData.department = department;
                }
              }

              if (mapping.jobTitle && typeof claims[mapping.jobTitle] === 'string') {
                const jobTitle = (claims[mapping.jobTitle] as string).trim().slice(0, 256);
                if (jobTitle && jobTitle !== targetUser.jobTitle) {
                  updateData.jobTitle = jobTitle;
                }
              }

              if (mapping.avatarUrl && typeof claims[mapping.avatarUrl] === 'string') {
                const avatar = claims[mapping.avatarUrl] as string;
                let safeAvatar: string | null = null;
                try {
                  const parsedAvatar = new URL(avatar);
                  if (parsedAvatar.protocol === 'https:' && avatar.length <= 2048) {
                    safeAvatar = parsedAvatar.toString();
                  }
                } catch {
                  safeAvatar = null;
                }
                const isLocalUpload =
                  targetUser.avatarUrl?.startsWith('/api/users/') ||
                  targetUser.avatarUrl?.startsWith('/uploads/');

                if (safeAvatar && safeAvatar !== targetUser.avatarUrl && !isLocalUpload) {
                  updateData.avatarUrl = safeAvatar;
                }
              }

              if (updateData.department || updateData.jobTitle || updateData.avatarUrl) {
                updateData.lastOidcSync = new Date();
              }
            }

            if (updateData.role && updateData.role !== targetUser.role) {
              updateData.tokenVersion = { increment: 1 };
            }

            if (Object.keys(updateData).length > 0) {
              const { updateUserSecurityState } = await import('@/lib/users/admin-invariants');
              const mappedRole = updateData.role as OidcRole | undefined;
              const mappedRoleSource = updateData.roleSource as 'OIDC' | 'MANUAL' | undefined;
              const mappedStatus = updateData.status as 'ACTIVE' | undefined;
              delete updateData.role;
              delete updateData.roleSource;
              delete updateData.status;
              const applyUpdate = (includeRole: boolean) =>
                updateUserSecurityState(
                  targetUser.id,
                  {
                    ...(includeRole && mappedRole ? { role: mappedRole } : {}),
                    ...(includeRole && mappedRoleSource ? { roleSource: mappedRoleSource } : {}),
                    ...(mappedStatus ? { status: mappedStatus } : {}),
                  },
                  includeRole
                    ? updateData
                    : Object.fromEntries(
                        Object.entries(updateData).filter(([key]) => key !== 'tokenVersion')
                      ),
                  undefined,
                  async tx => {
                    await assertCurrentOidcRegistration(tx, activeConfig);
                    await preserveScimOwnedOidcFields(tx, targetUser.id, updateData);
                  },
                  targetUser.tokenVersion
                );
              try {
                try {
                  await applyUpdate(true);
                } catch (error) {
                  // The identity provider would demote the last active administrator. Keep the
                  // role, let them in, and tell every administrator, instead of locking them out.
                  if (!(mappedRole && isLastAdministratorConflict(error))) throw error;
                  await applyUpdate(false);
                  logger.warn('[Auth] Kept last administrator role despite OIDC mapping', {
                    component: 'auth:signIn',
                    userId: targetUser.id,
                    mappedRole,
                    event: 'OIDC_LAST_ADMIN_ROLE_KEPT',
                  });
                  const { dedupedSecurityEvent } =
                    await import('@/lib/auth-control/security-events');
                  await dedupedSecurityEvent(
                    `oidc-last-admin-kept:${targetUser.id}`,
                    24 * 60 * 60 * 1000,
                    'auth.oidc.last_admin_role_kept',
                    targetUser.id,
                    { userId: targetUser.id, mappedRole }
                  ).catch(() => undefined);
                }
              } catch (error) {
                if (error instanceof OidcRegistrationChangedError)
                  return '/login?error=OIDC_CONFIGURATION_CHANGED';
                if (error instanceof Error && error.message === 'USER_SECURITY_CHANGED')
                  return '/login?error=SessionExpired';
                throw error;
              }
              logger.info('[Auth] Updated user from OIDC data', {
                component: 'auth:signIn',
                userId: targetUser.id,
                updatedFields: Object.keys(updateData),
              });
            }

            // Group-to-team rules. Runs after the role write, which pins the token version.
            // With no rules, this also removes grants left by rules that were deleted.
            {
              try {
                const { reconcileOidcTeams } = await import('@/lib/oidc/team-mapping');
                const teams = await reconcileOidcTeams(
                  targetUser.id,
                  claims,
                  activeConfig.teamMapping ?? []
                );
                if (teams.added.length || teams.removed.length)
                  logger.info('[Auth] OIDC team memberships reconciled', {
                    component: 'auth:signIn',
                    userId: targetUser.id,
                    added: teams.added,
                    removed: teams.removed,
                    event: 'OIDC_TEAMS_RECONCILED',
                  });
              } catch (error) {
                logger.error('[Auth] OIDC team reconciliation failed; memberships unchanged', {
                  component: 'auth:signIn',
                  userId: targetUser.id,
                  error,
                });
              }
            }

            // Remember the mapped claim values (not the token) for rule-impact previews.
            const snapshot = oidcClaimSnapshot(claims, [
              ...(activeConfig.roleMapping ?? []),
              ...(activeConfig.teamMapping ?? []),
            ]);
            try {
              await prisma.oidcIdentity.updateMany({
                where: { issuer, subject },
                data: { claimSnapshot: snapshot ?? Prisma.DbNull, claimSnapshotAt: new Date() },
              });
            } catch (error) {
              // Previews degrade gracefully; sign-in never depends on the snapshot.
              logger.warn('[Auth] Could not store OIDC claim snapshot', {
                component: 'auth:signIn',
                error,
              });
            }

            logger.info('[Auth] OIDC sign-in successful', {
              component: 'auth:signIn',
              issuer,
              subject,
              userId: targetUser.id,
              event: 'OIDC_LOGIN_SUCCESS',
            });

            try {
              const { logLoginSuccess } = await import('@/lib/login-audit');
              const { headers } = await import('next/headers');
              const h = await headers();
              const ua = h.get('user-agent') || 'Unknown';
              const ip = (await import('@/lib/client-ip')).getClientIp(h);
              await logLoginSuccess(targetUser.email, targetUser.id, ip, ua, 'oidc');
            } catch {
              // Non-critical audit logging failure.
            }

            return true;
          } catch (error) {
            // NextAuth turns a thrown error into /api/auth/error?error=<raw message>.
            // Database and IdP messages carry quotes and URLs that WAF SQLi/XSS
            // rules block, and the raw text should not reach the address bar.
            logger.error('[Auth] Sign-in callback failed', {
              component: 'auth:signIn',
              provider: account?.provider ?? 'unknown',
              error,
            });
            if (account?.provider !== 'oidc') return false;
            return rejectOidcSignIn('SSO_INTERNAL_ERROR', { email: user?.email });
          }
        },
      },
    };
  })();
  authOptionsInFlight = { key, promise };
  try {
    const value = await promise;
    authOptionsCache = {
      value,
      key,
      expiresAt: Date.now() + AUTH_TTL_MS,
    };
    return value;
  } finally {
    if (authOptionsInFlight?.promise === promise) authOptionsInFlight = undefined;
  }
}

export async function revokeUserSessions(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { tokenVersion: { increment: 1 }, mcpRevocationVersion: { increment: 1 } },
  });
  const { revokeAllRegisteredSessions } = await import('@/lib/session-registry');
  await revokeAllRegisteredSessions(userId);
  invalidateSessionSecurityProjection(userId);
}

/** Internal helper to reset the auth options cache. Intended for tests only. */
export function resetAuthOptionsCache() {
  authOptionsCache = undefined;
  authOptionsInFlight = undefined;
  resetSessionSecurityProjectionCache();
}
