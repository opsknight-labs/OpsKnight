// @vitest-environment jsdom
import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  AUTH_RETURN_TARGET_KEY,
  captureCurrentReturnTarget,
  clearStoredReturnTarget,
  currentClientCallbackUrl,
  resolvePostLoginTarget,
} from '@/lib/auth-return-target';

describe('auth-return-target', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.history.replaceState(null, '', '/');
    vi.restoreAllMocks();
  });

  it('captures current pathname, query string, and hash fragment for app routes', () => {
    window.history.replaceState(null, '', '/settings/security#sessions');
    expect(currentClientCallbackUrl()).toBe('/settings/security#sessions');
    captureCurrentReturnTarget();

    window.history.replaceState(null, '', '/settings/notifications/operations?tab=delivery');
    expect(currentClientCallbackUrl()).toBe('/settings/notifications/operations?tab=delivery');
    captureCurrentReturnTarget();

    const stored = JSON.parse(window.sessionStorage.getItem(AUTH_RETURN_TARGET_KEY)!);
    expect(stored.url).toBe('/settings/notifications/operations?tab=delivery');
    expect(stored.surface).toBe('desktop');
  });

  it('ignores non-returnable auth routes such as /login and /auth/signout', () => {
    window.history.replaceState(null, '', '/login?error=SessionExpired');
    expect(currentClientCallbackUrl()).toBe('');
    captureCurrentReturnTarget();
    expect(window.sessionStorage.getItem(AUTH_RETURN_TARGET_KEY)).toBeNull();

    window.history.replaceState(null, '', '/auth/signout');
    expect(currentClientCallbackUrl()).toBe('');
  });

  it('restores missing #hash fragment when middleware callbackUrl matches pathname + search', () => {
    window.history.replaceState(null, '', '/settings/security#sessions');
    captureCurrentReturnTarget();

    // Server middleware receives pathname + search without #hash
    expect(resolvePostLoginTarget('/settings/security', '/', false)).toBe(
      '/settings/security#sessions'
    );
  });

  it('restores stored URL on forced session expiry when callbackUrl fell back to root', () => {
    window.history.replaceState(null, '', '/settings/api-keys?tab=explorer');
    captureCurrentReturnTarget();

    expect(resolvePostLoginTarget('', '/', true)).toBe('/settings/api-keys?tab=explorer');
    // Without allowStoredFallback (e.g., direct login visit or unsafe external callback), keeps fallback
    expect(resolvePostLoginTarget('https://evil.example/steal', '/', false)).toBe('/');
  });

  it('respects surface separation between desktop and mobile', () => {
    window.history.replaceState(null, '', '/settings/security#sessions');
    captureCurrentReturnTarget();

    expect(resolvePostLoginTarget('', '/m', true)).toBe('/m');
  });

  it('clears stored return target on manual sign-out', () => {
    window.history.replaceState(null, '', '/settings/security#credentials');
    captureCurrentReturnTarget();
    expect(window.sessionStorage.getItem(AUTH_RETURN_TARGET_KEY)).not.toBeNull();

    clearStoredReturnTarget();
    expect(window.sessionStorage.getItem(AUTH_RETURN_TARGET_KEY)).toBeNull();
  });
});
