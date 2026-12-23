import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LastAdministratorError } from '@/lib/users/last-administrator-error';
import type { NextAuthOptions } from 'next-auth';

vi.mock('@/lib/oidc-config', () => ({
  getOidcConfig: vi.fn().mockResolvedValue({
    enabled: true,
    issuer: 'https://login.example.com/',
    clientId: 'client-id',
    clientSecret: 'secret',
    autoProvision: true,
    allowedDomains: [],
    roleMapping: undefined,
    customScopes: null,
    providerType: 'custom',
    profileMapping: null,
  }),
}));

vi.mock('@/lib/oidc-validation', () => ({
  getValidatedOidcRuntimeMetadata: vi.fn().mockResolvedValue({
    isValid: true,
    metadata: {
      issuer: 'https://login.example.com/',
      authorizationEndpoint: 'https://login.example.com/authorize',
      tokenEndpoint: 'https://login.example.com/token',
      jwksUri: 'https://login.example.com/jwks',
    },
  }),
}));

vi.mock('@/lib/oidc-identity-resolution', () => ({
  resolveOidcIdentityForSignIn: vi.fn(),
}));

vi.mock('@/lib/users/admin-invariants', () => ({
  updateUserSecurityState: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/auth-control/security-events', () => ({
  dedupedSecurityEvent: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/lib/session-registry', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/session-registry')>();
  return {
    ...actual,
    revokeAllRegisteredSessions: vi.fn().mockResolvedValue(0),
  };
});

vi.mock('@/lib/prisma', () => ({
  default: {
    authenticationPolicy: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'default',
        mode: 'SSO_OPTIONAL',
        version: 1,
        legacyEmergencyEmail: null,
      }),
    },
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
    },
    oidcIdentity: {
      findUnique: vi.fn(),
    },
  },
}));

import prisma from '@/lib/prisma';
import { getOidcConfig } from '@/lib/oidc-config';
import { resolveOidcIdentityForSignIn } from '@/lib/oidc-identity-resolution';
import { updateUserSecurityState } from '@/lib/users/admin-invariants';
import { dedupedSecurityEvent } from '@/lib/auth-control/security-events';
import { getAuthOptions, resetAuthOptionsCache, revokeUserSessions } from '@/lib/auth';
import { revokeAllRegisteredSessions } from '@/lib/session-registry';

type SignInCallback = NonNullable<NonNullable<NextAuthOptions['callbacks']>['signIn']>;
type JwtCallback = NonNullable<NonNullable<NextAuthOptions['callbacks']>['jwt']>;

const targetUser = {
  id: 'u1',
  email: 'real@example.com',
  name: 'Real User',
  role: 'USER',
  roleSource: 'OIDC',
  scimRoleMappingAdopted: false,
  status: 'ACTIVE',
  department: null,
  jobTitle: null,
  avatarUrl: null,
};

function successfulResolution(overrides: Partial<typeof targetUser> = {}) {
  return {
    ok: true as const,
    user: { ...targetUser, ...overrides },
    identityCreated: false,
    userCreated: false,
    approvalConsumed: false,
  };
}

async function getSignInCallback(): Promise<SignInCallback> {
  const options = await getAuthOptions();
  if (!options.callbacks?.signIn) throw new Error('signIn callback missing');
  return options.callbacks.signIn;
}

async function getJwtCallback(): Promise<JwtCallback> {
  const options = await getAuthOptions();
  if (!options.callbacks?.jwt) throw new Error('jwt callback missing');
  return options.callbacks.jwt;
}

describe('Auth JWT + OIDC callback contract', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetAuthOptionsCache();
    process.env.AUTH_OPTIONS_CACHE_TTL_MS = '0';
    process.env.JWT_USER_REFRESH_TTL_MS = '60000';
    process.env.OIDC_REQUIRE_EMAIL_VERIFIED_STRICT = 'false';
    process.env.AUTH_SSO_SESSION_IDLE_TIMEOUT_SECONDS = '14400';
    process.env.AUTH_SSO_REAUTH_AFTER_SECONDS = '43200';

    vi.mocked(getOidcConfig).mockResolvedValue({
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: undefined,
      customScopes: null,
      providerType: 'custom',
      profileMapping: null,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(successfulResolution());
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);
    vi.mocked(prisma.user.update).mockResolvedValue({} as never);
    vi.mocked(prisma.oidcIdentity.findUnique).mockResolvedValue(null);
  });

  it('rejects explicit email_verified=false before identity resolution', async () => {
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: false } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toMatch(/^\/login\?error=SSO_EMAIL_UNVERIFIED&ref=[0-9a-f]{12}$/);
    expect(resolveOidcIdentityForSignIn).not.toHaveBeenCalled();
  });

  it('passes strict email verification policy into first-binding resolver', async () => {
    process.env.OIDC_REQUIRE_EMAIL_VERIFIED_STRICT = 'true';
    resetAuthOptionsCache();
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue({
      ok: false,
      reason: 'OIDC_EMAIL_ASSURANCE_REQUIRED',
    });
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { sub: 'oidc-sub' },
      email: undefined,
      credentials: undefined,
    });

    expect(result).toMatch(/^\/login\?error=SSO_EMAIL_UNVERIFIED&ref=[0-9a-f]{12}$/);
    expect(resolveOidcIdentityForSignIn).toHaveBeenCalledWith(
      expect.objectContaining({
        issuer: 'https://login.example.com',
        subject: 'oidc-sub',
        email: 'user@example.com',
        emailVerifiedClaim: undefined,
        requireEmailVerifiedClaim: true,
      })
    );
  });

  it('allows an established identity when the OIDC profile omits email', async () => {
    const signIn = await getSignInCallback();
    const user = { email: null, name: 'User', id: 'oidc-sub' };

    const result = await signIn({
      user,
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { sub: 'oidc-sub' },
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(resolveOidcIdentityForSignIn).toHaveBeenCalledWith(
      expect.objectContaining({ email: null, subject: 'oidc-sub' })
    );
    expect(user.id).toBe('u1');
    expect(user.email).toBe('real@example.com');
  });

  it('keeps issuer+subject ownership when the email claim changes', async () => {
    const signIn = await getSignInCallback();
    const user = { email: 'changed@example.com', name: 'Changed', id: 'oidc-sub' };

    const result = await signIn({
      user,
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub' } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(user.id).toBe('u1');
    expect(user.email).toBe('real@example.com');
  });

  it('rejects when the identity resolver denies linking policy', async () => {
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue({
      ok: false,
      reason: 'OIDC_LINK_NOT_APPROVED',
    });
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub' } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toMatch(/^\/login\?error=SSO_LINK_NOT_APPROVED&ref=[0-9a-f]{12}$/);
  });

  it('returns a fixed error code instead of throwing raw errors into the redirect URL', async () => {
    const signIn = await getSignInCallback();
    vi.mocked(getOidcConfig).mockRejectedValue(
      new Error(
        "Invalid `prisma.oidcConfig.findFirst()` invocation: column 'x' https://db.internal/"
      )
    );

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub' } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toMatch(/^\/login\?error=SSO_INTERNAL_ERROR&ref=[0-9a-f]{12}$/);
  });

  it('de-provisions an elevated role when no role mapping matches', async () => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: [
        { claim: 'groups', value: 'admins', role: 'ADMIN' },
        { claim: 'groups', value: 'responders', role: 'RESPONDER' },
      ],
      customScopes: 'groups',
      providerType: 'custom',
      profileMapping: null,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
      successfulResolution({ id: 'u-responder', role: 'RESPONDER' })
    );
    resetAuthOptionsCache();
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub', groups: ['everyone'] } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(updateUserSecurityState).toHaveBeenCalledWith(
      'u-responder',
      { role: 'USER' },
      expect.objectContaining({ tokenVersion: { increment: 1 } }),
      undefined,
      expect.any(Function),
      undefined
    );
  });

  it('preserves a manually assigned role when the mapped claim is missing', async () => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: [{ claim: 'groups', value: 'responders', role: 'RESPONDER' }],
      customScopes: null,
      providerType: 'custom',
      profileMapping: null,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
      successfulResolution({ role: 'RESPONDER', roleSource: 'MANUAL' })
    );
    resetAuthOptionsCache();
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub' } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(updateUserSecurityState).not.toHaveBeenCalled();
  });

  it('keeps a manually assigned role even when an IdP rule matches', async () => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: [{ claim: 'groups', value: 'responders', role: 'RESPONDER' }],
      customScopes: null,
      providerType: 'custom',
      profileMapping: null,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
      successfulResolution({ role: 'USER', roleSource: 'MANUAL' })
    );
    resetAuthOptionsCache();
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub', groups: ['responders'] } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(updateUserSecurityState).not.toHaveBeenCalledWith(
      'u1',
      expect.objectContaining({ role: expect.anything() }),
      expect.anything(),
      undefined,
      expect.any(Function),
      undefined
    );
  });

  it('moves an existing account under directory control on its first SSO link when a rule matches', async () => {
    vi.mocked(getOidcConfig).mockResolvedValue({
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: [{ claim: 'groups', value: 'responders', role: 'RESPONDER' }],
      customScopes: null,
      providerType: 'custom',
      profileMapping: null,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue({
      ...successfulResolution({ role: 'USER', roleSource: 'MANUAL' }),
      identityCreated: true,
    });
    resetAuthOptionsCache();
    const signIn = await getSignInCallback();

    const result = await signIn({
      user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: { email_verified: true, sub: 'oidc-sub', groups: ['responders'] } as never,
      email: undefined,
      credentials: undefined,
    });

    expect(result).toBe(true);
    expect(updateUserSecurityState).toHaveBeenCalledWith(
      'u1',
      { role: 'RESPONDER', roleSource: 'OIDC' },
      expect.objectContaining({ tokenVersion: { increment: 1 } }),
      undefined,
      expect.any(Function),
      undefined
    );
  });

  it('jwt callback resolves OIDC sessions only through issuer+subject identity', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.oidcIdentity.findUnique).mockResolvedValue({ userId: 'u1' } as never);
    vi.mocked(prisma.user.findUnique)
      .mockResolvedValueOnce({
        id: 'u1',
        email: 'real@example.com',
        name: 'Real',
        role: 'ADMIN',
        status: 'ACTIVE',
        tokenVersion: 0,
      } as never)
      .mockResolvedValueOnce({
        name: 'Real',
        email: 'real@example.com',
        role: 'ADMIN',
        status: 'ACTIVE',
        tokenVersion: 0,
        avatarUrl: null,
        gender: null,
      } as never);

    const token = await jwt({
      token: {},
      user: { id: 'u1', email: null, name: 'Real' },
      account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
      profile: undefined,
      isNewUser: false,
      trigger: 'signIn',
      session: undefined,
    });

    expect(prisma.oidcIdentity.findUnique).toHaveBeenCalledWith({
      where: {
        issuer_subject: { issuer: 'https://login.example.com', subject: 'oidc-sub' },
      },
      select: { userId: true },
    });
    expect(token.sub).toBe('u1');
    expect(token.email).toBe('real@example.com');
    expect(token.role).toBe('ADMIN');
    expect(token.exp).toBeGreaterThan(Math.floor(Date.now() / 1000) + 43_100);
    expect(token.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 43_200);
  });

  it('jwt callback fails closed instead of falling back to email when identity is missing', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.oidcIdentity.findUnique).mockResolvedValue(null);

    const token = await jwt({
      token: {},
      user: { id: 'u1', email: 'same@example.com', name: 'User' },
      account: { provider: 'oidc', providerAccountId: 'unknown-sub', type: 'oauth' },
      profile: undefined,
      isNewUser: false,
      trigger: 'signIn',
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('OIDC_IDENTITY_NOT_RESOLVABLE');
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('jwt callback refreshes only the minimal security projection', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      name: 'Updated User',
      email: 'updated@example.com',
      role: 'ADMIN',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);
    const token = await jwt({
      token: { sub: 'u1', role: 'USER', tokenVersion: 0, userFetchedAt: Date.now() },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(token.role).toBe('ADMIN');
    expect(token.email).toBeUndefined();
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { id: true, tokenVersion: true, status: true, role: true },
    });
  });

  it('expires an OIDC session after the configured idle timeout', async () => {
    const now = Date.now();
    const jwt = await getJwtCallback();
    const token = await jwt({
      token: {
        sub: 'u1',
        oidcConfigVersion: 1,
        oidcAuthenticatedAt: now - 1_000,
        lastActivityAt: now - 14_400_000,
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('OIDC_SESSION_IDLE_TIMEOUT');
  });

  it('requires a new OpsKnight OIDC session after the renewal window', async () => {
    const now = Date.now();
    const jwt = await getJwtCallback();
    const token = await jwt({
      token: {
        sub: 'u1',
        oidcConfigVersion: 1,
        oidcAuthenticatedAt: now - 43_200_000,
        lastActivityAt: now,
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('OIDC_SESSION_RENEWAL_REQUIRED');
  });

  it('revokes an OIDC session when its provider trust configuration changes', async () => {
    const jwt = await getJwtCallback();
    const token = await jwt({
      token: {
        sub: 'u1',
        oidcConfigVersion: 0,
        oidcAuthenticatedAt: Date.now(),
        lastActivityAt: Date.now(),
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('OIDC_CONFIGURATION_CHANGED');
  });

  it('jwt callback revokes an existing session when tokenVersion mismatches', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      name: 'Real',
      email: 'real@example.com',
      role: 'ADMIN',
      tokenVersion: 2,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const token = await jwt({
      token: { sub: 'u1', role: 'USER', tokenVersion: 1 },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('SESSION_REVOKED');
  });

  it('jwt callback revokes an existing session when the user is disabled', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      name: 'Disabled',
      email: 'disabled@example.com',
      role: 'USER',
      tokenVersion: 0,
      status: 'DISABLED',
      avatarUrl: null,
      gender: null,
    } as never);

    const token = await jwt({
      token: { sub: 'u1', tokenVersion: 0 },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: undefined,
      session: undefined,
    });

    expect(token.sub).toBeUndefined();
    expect(token.error).toBe('USER_DISABLED');
  });

  it('fresh credential sign-in clears a previously poisoned JWT error', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValueOnce({
      id: 'u-clean',
      email: 'clean@example.com',
      name: 'Clean User',
      role: 'ADMIN',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const token = await jwt({
      token: { sub: 'old-sub', error: 'SESSION_REVOKED' },
      user: {
        id: 'u-clean',
        email: 'clean@example.com',
        name: 'Clean User',
        role: 'ADMIN',
        tokenVersion: 0,
      },
      account: { provider: 'credentials', type: 'credentials', providerAccountId: 'u-clean' },
      profile: undefined,
      isNewUser: false,
      trigger: 'signIn',
      session: undefined,
    });

    expect(token.sub).toBe('u-clean');
    expect(token.error).toBeUndefined();
    expect(token.exp).toBeGreaterThan(Math.floor(Date.now() / 1000) + 604_700);
    expect(token.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 604_800);
  });

  it('caps Remember Me credential sessions at 90 days', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-remember',
      email: 'remember@example.com',
      name: 'Remember User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const token = await jwt({
      token: {},
      user: {
        id: 'u-remember',
        email: 'remember@example.com',
        name: 'Remember User',
        role: 'USER',
        tokenVersion: 0,
        rememberMe: true,
      } as never,
      account: { provider: 'credentials', type: 'credentials', providerAccountId: 'u-remember' },
      profile: undefined,
      isNewUser: false,
      trigger: 'signIn',
      session: undefined,
    });

    expect(token.exp).toBeGreaterThan(Math.floor(Date.now() / 1000) + 7_775_900);
    expect(token.exp).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 7_776_000);
  });

  it('preserves immutable absolute expiration for credential sessions on extendSession', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-cred',
      email: 'cred@example.com',
      name: 'Credential User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const fixedAbsoluteExpiry = Math.floor(Date.now() / 1000) + 300; // 5 minutes remaining

    const token = await jwt({
      token: {
        sub: 'u-cred',
        sessionExpiresAt: fixedAbsoluteExpiry,
        absoluteExpiresAt: fixedAbsoluteExpiry,
        lastActivityAt: Date.now() - 60_000,
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: 'update',
      session: { activity: true, extendSession: true },
    });

    // Activity timestamp should be refreshed
    expect(token.lastActivityAt).toBeGreaterThanOrEqual(Date.now() - 1000);
    // Absolute expiration must NOT roll forward into an additional 7 days
    expect(token.exp).toBe(fixedAbsoluteExpiry);
    expect(token.sessionExpiresAt).toBe(fixedAbsoluteExpiry);
    expect(token.absoluteExpiresAt).toBe(fixedAbsoluteExpiry);
  });

  it('extends renewable session expiry when Stay Signed In is clicked within absolute bounds', async () => {
    const jwt = await getJwtCallback();
    const authOptions = await getAuthOptions();
    const sessionCallback = authOptions.callbacks?.session as unknown as (args: {
      session: { user?: Record<string, unknown>; expires?: string };
      token: Record<string, unknown>;
    }) => Promise<{ user?: Record<string, unknown>; expires: string }>;

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-stay',
      email: 'stay@example.com',
      name: 'Stay User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const nowSec = Math.floor(Date.now() / 1000);
    const oldExpiresSec = nowSec + 300; // 5 minutes remaining (warning active)
    const absoluteExpiresSec = nowSec + 86400; // 24 hours absolute limit

    // 1. Prior session state (expires in 5m)
    const oldSession = await sessionCallback({
      session: { user: { name: 'Stay User' } },
      token: {
        sub: 'u-stay',
        sessionExpiresAt: oldExpiresSec,
        absoluteExpiresAt: absoluteExpiresSec,
      },
    });
    const oldExpiresMs = new Date(oldSession.expires).getTime();

    // 2. Click "Stay Signed In" (trigger: 'update', extendSession: true)
    const updatedToken = await jwt({
      token: {
        sub: 'u-stay',
        sessionExpiresAt: oldExpiresSec,
        absoluteExpiresAt: absoluteExpiresSec,
        lastActivityAt: Date.now() - 60_000,
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: 'update',
      session: { activity: true, extendSession: true },
    });

    const updatedSession = await sessionCallback({
      session: { user: { name: 'Stay User' } },
      token: updatedToken,
    });
    const newExpiresMs = new Date(updatedSession.expires).getTime();

    // Verification:
    // returned session.expires > old session.expires
    expect(newExpiresMs).toBeGreaterThan(oldExpiresMs);
    // returned session.expires <= absoluteExpiresAt
    expect(newExpiresMs).toBeLessThanOrEqual(absoluteExpiresSec * 1000);
    // Remaining time is now extended outside the 5m warning threshold (warning disappears)
    expect(newExpiresMs - Date.now()).toBeGreaterThan(5 * 60 * 1000);
  });

  it('establishes absoluteExpiresAt once for legacy credential sessions without rolling forward', async () => {
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-legacy',
      email: 'legacy@example.com',
      name: 'Legacy User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const nowSec = Math.floor(Date.now() / 1000);
    // Legacy session token without absoluteExpiresAt
    const legacyToken: Record<string, unknown> = {
      sub: 'u-legacy',
      sessionExpiresAt: nowSec + 300,
      lastActivityAt: Date.now() - 60_000,
    };

    const firstUpdate = await jwt({
      token: legacyToken,
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: 'update',
      session: { activity: true, extendSession: true },
    });

    const derivedAbsolute = firstUpdate.absoluteExpiresAt;
    expect(typeof derivedAbsolute).toBe('number');
    expect(derivedAbsolute).toBeGreaterThan(nowSec);

    // Second extendSession update (simulating subsequent renewal)
    const secondUpdate = await jwt({
      token: firstUpdate,
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: 'update',
      session: { activity: true, extendSession: true },
    });

    // The absoluteExpiresAt must remain strictly identical to the initial derived cap
    expect(secondUpdate.absoluteExpiresAt).toBe(derivedAbsolute);
  });

  it('Remember-Me at hard cap: extendSession leaves sessionExpiresAt unchanged', async () => {
    // Reviewer scenario:
    //   sessionExpiresAt == absoluteExpiresAt  (at 90-day cap)
    //   5 minutes remaining
    //   extendSession: true is called
    //   → expiry must NOT change → UI should show "Sign In Again", not "Stay Signed In"
    const jwt = await getJwtCallback();
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-hardcap',
      email: 'hardcap@example.com',
      name: 'Hard Cap User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const nowSec = Math.floor(Date.now() / 1000);
    // Session is exactly at its absolute cap with 5 minutes left
    const hardCapSec = nowSec + 300;

    const updatedToken = await jwt({
      token: {
        sub: 'u-hardcap',
        sessionExpiresAt: hardCapSec,
        absoluteExpiresAt: hardCapSec, // sessionExpiresAt == absoluteExpiresAt → at hard cap
        lastActivityAt: Date.now() - 60_000,
      },
      user: undefined as never,
      account: null,
      profile: undefined,
      isNewUser: false,
      trigger: 'update',
      session: { activity: true, extendSession: true },
    });

    // sessionExpiresAt must be unchanged — renewal is impossible at the hard cap
    expect(updatedToken.sessionExpiresAt).toBe(hardCapSec);
    // absoluteExpiresAt must also remain identical
    expect(updatedToken.absoluteExpiresAt).toBe(hardCapSec);
  });

  it('session callback exposes absoluteExpiresAt on the session object', async () => {
    const authOptions = await getAuthOptions();
    const sessionCallback = authOptions.callbacks?.session as unknown as (args: {
      session: { user?: Record<string, unknown>; expires?: string };
      token: Record<string, unknown>;
    }) => Promise<{ user?: Record<string, unknown>; expires: string; absoluteExpiresAt?: number }>;

    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      id: 'u-expose',
      email: 'expose@example.com',
      name: 'Expose User',
      role: 'USER',
      tokenVersion: 0,
      status: 'ACTIVE',
      avatarUrl: null,
      gender: null,
    } as never);

    const nowSec = Math.floor(Date.now() / 1000);
    const sessionExpires = nowSec + 300;
    const absoluteExpires = nowSec + 7_776_000; // 90 days

    const result = await sessionCallback({
      session: { user: { name: 'Expose User' } },
      token: {
        sub: 'u-expose',
        sessionExpiresAt: sessionExpires,
        absoluteExpiresAt: absoluteExpires,
      },
    });

    // absoluteExpiresAt must be surfaced on the session for the UI hard-cap detection
    expect(result.absoluteExpiresAt).toBe(absoluteExpires);
    // expires ISO string must still reflect sessionExpiresAt
    expect(new Date(result.expires).getTime()).toBe(sessionExpires * 1000);
  });

  it('revokeUserSessions increments tokenVersion and revokes MCP access', async () => {
    await revokeUserSessions('u1');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { tokenVersion: { increment: 1 }, mcpRevocationVersion: { increment: 1 } },
    });
    expect(revokeAllRegisteredSessions).toHaveBeenCalledWith('u1');
  });
});

describe('provider activation across auth option caches', () => {
  it('rejects a callback captured before rotation before resolving or creating any identity', async () => {
    resetAuthOptionsCache();
    const previous = await getAuthOptions();
    const current = await getOidcConfig();
    vi.mocked(getOidcConfig).mockResolvedValueOnce({
      ...current!,
      clientId: 'rotated-client',
      configVersion: 2,
    });
    vi.mocked(resolveOidcIdentityForSignIn).mockClear();
    const result = await previous.callbacks!.signIn!({
      user: { id: 'external', email: 'real@example.com' },
      account: { provider: 'oidc', type: 'oauth', providerAccountId: 'subject' },
      profile: { sub: 'subject', email: 'real@example.com' },
    });
    expect(result).toBe('/login?error=OIDC_CONFIGURATION_CHANGED');
    expect(resolveOidcIdentityForSignIn).not.toHaveBeenCalled();
  });
  it('rebuilds options on the next request without resetting another replica cache', async () => {
    resetAuthOptionsCache();
    const previous = await getAuthOptions();
    const current = await getOidcConfig();
    vi.mocked(getOidcConfig).mockResolvedValueOnce({
      ...current!,
      clientId: 'rotated-client',
      configVersion: 2,
    });
    const changed = await getAuthOptions();
    expect(changed).not.toBe(previous);
    const converged = await getAuthOptions();
    expect(converged).not.toBe(changed);
  });

  describe('role policy v2 at sign-in', () => {
    const baseConfig = {
      enabled: true,
      configVersion: 1,
      issuer: 'https://login.example.com/',
      clientId: 'client-id',
      clientSecret: 'secret',
      autoProvision: true,
      allowedDomains: [],
      roleMapping: [{ claim: 'groups', value: 'ops-admins', role: 'ADMIN' as const }],
      customScopes: 'groups',
      providerType: 'custom',
      profileMapping: null,
    };
    const signInWith = async (profile: Record<string, unknown>) => {
      resetAuthOptionsCache();
      const signIn = await getSignInCallback();
      return signIn({
        user: { email: 'user@example.com', name: 'User', id: 'oidc-sub' },
        account: { provider: 'oidc', providerAccountId: 'oidc-sub', type: 'oauth' },
        profile: { email_verified: true, sub: 'oidc-sub', ...profile } as never,
        email: undefined,
        credentials: undefined,
      });
    };

    it.each([false, true])(
      'uses persisted SCIM adoption provenance at sign-in (first link: %s)',
      async firstLink => {
        vi.mocked(getOidcConfig).mockResolvedValue(baseConfig);
        for (const adopted of [false, true]) {
          vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue({
            ...successfulResolution({
              role: 'RESPONDER',
              roleSource: 'SCIM',
              scimRoleMappingAdopted: adopted,
            }),
            identityCreated: firstLink,
          });
          vi.mocked(updateUserSecurityState)
            .mockReset()
            .mockResolvedValue(undefined as never);
          expect(await signInWith({ groups: ['ops-admins'] })).toBe(true);
          const mutations = vi.mocked(updateUserSecurityState).mock.calls.map(call => call[1]);
          if (adopted) {
            expect(
              mutations.some(
                mutation => mutation.role !== undefined || mutation.roleSource !== undefined
              )
            ).toBe(false);
          } else {
            expect(mutations).toContainEqual(
              expect.objectContaining({ role: 'ADMIN', roleSource: 'OIDC' })
            );
          }
        }
      }
    );

    it('refuses unmatched directory-managed people when the workspace denies them', async () => {
      vi.mocked(getOidcConfig).mockResolvedValue({ ...baseConfig, unmatchedPolicy: 'DENY' });
      vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(successfulResolution());
      const result = await signInWith({ groups: ['other'] });
      expect(result).toMatch(/^\/login\?error=SSO_ROLE_UNMATCHED_DENIED&ref=/);
      expect(vi.mocked(resolveOidcIdentityForSignIn).mock.calls.at(-1)?.[0]).toMatchObject({
        denyUnmatched: true,
      });
    });

    it('lets a manually managed account in even when unmatched people are denied', async () => {
      vi.mocked(getOidcConfig).mockResolvedValue({ ...baseConfig, unmatchedPolicy: 'DENY' });
      vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
        successfulResolution({ role: 'RESPONDER', roleSource: 'MANUAL' })
      );
      expect(await signInWith({ groups: ['other'] })).toBe(true);
    });

    it('lowers an elevated SSO role and alerts once when group claims are incomplete', async () => {
      vi.mocked(getOidcConfig).mockResolvedValue(baseConfig);
      vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
        successfulResolution({ role: 'ADMIN', roleSource: 'OIDC' })
      );
      vi.mocked(updateUserSecurityState)
        .mockReset()
        .mockResolvedValue(undefined as never);
      expect(await signInWith({ _claim_names: { groups: 'src1' } })).toBe(true);
      const [userId, mutation] = vi.mocked(updateUserSecurityState).mock.lastCall ?? [];
      expect(userId).toBe('u1');
      expect(mutation).toMatchObject({ role: 'USER' });
      expect(dedupedSecurityEvent).toHaveBeenCalledWith(
        'oidc-claims-incomplete:u1',
        expect.any(Number),
        'auth.oidc.claims.incomplete',
        'u1',
        expect.objectContaining({ previousRole: 'ADMIN', roleSource: 'OIDC' })
      );
    });

    it('never changes an administrator-set role when group claims are incomplete', async () => {
      vi.mocked(getOidcConfig).mockResolvedValue(baseConfig);
      vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
        successfulResolution({ role: 'ADMIN', roleSource: 'MANUAL' })
      );
      vi.mocked(updateUserSecurityState)
        .mockReset()
        .mockResolvedValue(undefined as never);
      expect(await signInWith({ _claim_names: { groups: 'src1' } })).toBe(true);
      expect(updateUserSecurityState).not.toHaveBeenCalledWith(
        'u1',
        expect.objectContaining({ role: expect.anything() }),
        expect.anything(),
        undefined,
        expect.any(Function),
        expect.anything()
      );
    });

    it('keeps the last administrator role instead of failing their sign-in', async () => {
      vi.mocked(getOidcConfig).mockResolvedValue(baseConfig);
      vi.mocked(resolveOidcIdentityForSignIn).mockResolvedValue(
        successfulResolution({ role: 'ADMIN', roleSource: 'OIDC' })
      );
      vi.mocked(updateUserSecurityState)
        .mockReset()
        .mockRejectedValueOnce(new LastAdministratorError())
        .mockResolvedValue(undefined as never);
      expect(await signInWith({ groups: ['everyone'] })).toBe(true);
      expect(updateUserSecurityState).toHaveBeenLastCalledWith(
        'u1',
        {},
        expect.not.objectContaining({ tokenVersion: expect.anything() }),
        undefined,
        expect.any(Function),
        undefined
      );
      expect(dedupedSecurityEvent).toHaveBeenCalledWith(
        'oidc-last-admin-kept:u1',
        expect.any(Number),
        'auth.oidc.last_admin_role_kept',
        'u1',
        expect.objectContaining({ mappedRole: 'USER' })
      );
    });
  });
});
