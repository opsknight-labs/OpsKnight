import { isMobileRoute } from '@/lib/app-routes';
import { safeInternalCallbackUrl } from '@/lib/auth-redirect';

export const AUTH_RETURN_TARGET_KEY = 'opsknight:auth-return-url';
const MAX_RETURN_TARGET_AGE_MS = 24 * 60 * 60 * 1000;

type StoredReturnTarget = {
  url: string;
  surface: 'desktop' | 'mobile';
  updatedAt: number;
};

const NON_RETURNABLE_PREFIXES = [
  '/login',
  '/m/login',
  '/auth/',
  '/recovery',
  '/setup',
  '/forgot-password',
  '/m/forgot-password',
  '/reset-password',
  '/m/reset-password',
  '/set-password',
  '/m/set-password',
  '/api/',
];

function isReturnablePath(target: string): boolean {
  const pathOnly = target.split(/[?#]/)[0] || '/';
  return !NON_RETURNABLE_PREFIXES.some(
    prefix =>
      pathOnly === prefix || pathOnly.startsWith(prefix.endsWith('/') ? prefix : `${prefix}/`)
  );
}

/**
 * Validates and returns the current in-tab URL (`pathname + search + hash`) when it is an
 * authenticated application route safe to return to after re-login.
 */
export function currentClientCallbackUrl(): string {
  if (typeof window === 'undefined') return '';
  const raw = `${window.location.pathname || ''}${window.location.search || ''}${window.location.hash || ''}`;
  const safe = safeInternalCallbackUrl(raw, '');
  if (!safe || !isReturnablePath(safe)) return '';
  return safe;
}

/**
 * Records the active authenticated route (`pathname + search + hash`) in `sessionStorage` so
 * session-expired redirects (including server middleware redirects that cannot see `#hash`
 * fragments) can restore the user's exact page and section after logging back in.
 */
export function captureCurrentReturnTarget(): void {
  if (typeof window === 'undefined') return;
  const safe = currentClientCallbackUrl();
  if (!safe) return;

  const surface: 'desktop' | 'mobile' = isMobileRoute(safe.split(/[?#]/)[0] || '/')
    ? 'mobile'
    : 'desktop';

  const payload: StoredReturnTarget = {
    url: safe,
    surface,
    updatedAt: Date.now(),
  };

  try {
    window.sessionStorage.setItem(AUTH_RETURN_TARGET_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors (private mode / quota).
  }
}

export function clearStoredReturnTarget(): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.removeItem(AUTH_RETURN_TARGET_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function readStoredReturnTarget(): StoredReturnTarget | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(AUTH_RETURN_TARGET_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredReturnTarget> | null;
    if (
      !parsed ||
      typeof parsed.url !== 'string' ||
      typeof parsed.updatedAt !== 'number' ||
      Date.now() - parsed.updatedAt > MAX_RETURN_TARGET_AGE_MS
    ) {
      return null;
    }
    const safe = safeInternalCallbackUrl(parsed.url, '');
    if (!safe || !isReturnablePath(safe)) return null;
    const surface: 'desktop' | 'mobile' = parsed.surface === 'mobile' ? 'mobile' : 'desktop';
    return { url: safe, surface, updatedAt: parsed.updatedAt };
  } catch {
    return null;
  }
}

/**
 * Resolves the post-login destination, preserving exact `#hash` fragments dropped by HTTP redirects
 * and restoring the last active in-tab route after session expiry when no specific URL arrived.
 */
export function resolvePostLoginTarget(
  callbackUrl: string,
  fallback: string,
  allowStoredFallback: boolean
): string {
  const safeTarget = safeInternalCallbackUrl(callbackUrl, fallback);
  const stored = readStoredReturnTarget();
  if (!stored) return safeTarget;

  const targetSurface: 'desktop' | 'mobile' = isMobileRoute(fallback) ? 'mobile' : 'desktop';
  const storedMatchesSurface = stored.surface === targetSurface;

  // Middleware and server redirects drop `#hash` fragments; restore the `#hash` when the path+query match.
  if (!safeTarget.includes('#')) {
    const hashIndex = stored.url.indexOf('#');
    if (hashIndex !== -1 && stored.url.slice(0, hashIndex) === safeTarget) {
      return stored.url;
    }
  }

  // Forced expiry / client recovery landed on the root fallback without a specific callbackUrl.
  if (
    allowStoredFallback &&
    storedMatchesSurface &&
    (safeTarget === '/' || safeTarget === '/m') &&
    safeTarget === fallback
  ) {
    return stored.url;
  }

  return safeTarget;
}
