'use client';
import { useHydrated } from '@/hooks/useHydrated';
import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import type { PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/server';
import { authenticationRequest } from '@/components/settings/AuthenticationConsole';
import { Button } from '@/components/ui/shadcn/button';
import { Input } from '@/components/ui/shadcn/input';
import { Label } from '@/components/ui/shadcn/label';
import Select from '@/components/ui/Select';

const emergencyFieldClass =
  'h-11 min-h-11 rounded-xl bg-background text-base sm:text-sm shadow-2xs transition-colors hover:border-ring/50';

export default function EmergencyLogin({ legacyAvailable }: { legacyAvailable: boolean }) {
  const [method, setMethod] = useState<'WEBAUTHN' | 'PASSWORD'>('WEBAUTHN');
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [accountId, setAccountId] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const hydrated = useHydrated();
  const [busy, setPending] = useState(false);
  const [error, setError] = useState('');
  const pending = busy || !hydrated;
  const perform = async (work: () => Promise<void>) => {
    setPending(true);
    setError('');
    try {
      await work();
      // Enter the authenticated boundary with a new document and fresh server cookies.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- Authentication changes require clearing the client route cache after the cookie is set.
      window.location.assign('/recovery');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Emergency authentication failed.');
    } finally {
      setPending(false);
    }
  };
  const errorProps = error
    ? ({ 'aria-invalid': true, 'aria-describedby': 'emergency-error' } as const)
    : {};
  return (
    <div className="space-y-5">
      {error && (
        <div
          id="emergency-error"
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-2.5 rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1 wrap-break-word leading-relaxed">{error}</p>
        </div>
      )}
      <form
        className="space-y-4"
        onSubmit={event => {
          event.preventDefault();
          void perform(async () => {
            if (method === 'PASSWORD') {
              try {
                await authenticationRequest(
                  { action: 'passwordLogin', accountId, password: recoveryPassword },
                  '/api/auth/emergency'
                );
              } finally {
                setRecoveryPassword('');
              }
              return;
            }
            const options = await authenticationRequest<{
              options: PublicKeyCredentialRequestOptionsJSON;
              challengeId: string;
            }>({ action: 'options', accountId }, '/api/auth/emergency');
            const response = await (
              await import('@simplewebauthn/browser')
            ).startAuthentication({ optionsJSON: options.options });
            await authenticationRequest(
              { action: 'verify', challengeId: options.challengeId, response },
              '/api/auth/emergency'
            );
          });
        }}
      >
        <div className="space-y-1.5">
          <Label htmlFor="emergency-method" className="text-xs text-foreground">
            Recovery method
          </Label>
          <Select
            id="emergency-method"
            fullWidth
            className={emergencyFieldClass}
            options={[
              { value: 'WEBAUTHN', label: 'Hardware security key' },
              { value: 'PASSWORD', label: 'Recovery password' },
            ]}
            value={method}
            disabled={pending}
            onChange={event => {
              setMethod(event.target.value as 'PASSWORD' | 'WEBAUTHN');
              setRecoveryPassword('');
            }}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="emergency-account" className="text-xs text-foreground">
            Emergency account identifier
          </Label>
          <Input
            id="emergency-account"
            {...errorProps}
            value={accountId}
            onChange={event => setAccountId(event.target.value)}
            required
            autoComplete="username"
            maxLength={128}
            disabled={pending}
            className={emergencyFieldClass}
          />
        </div>
        {method === 'PASSWORD' && (
          <div className="space-y-1.5">
            <Label htmlFor="emergency-recovery-password" className="text-xs text-foreground">
              Recovery password
            </Label>
            <Input
              id="emergency-recovery-password"
              {...errorProps}
              type="password"
              autoComplete="current-password"
              required
              value={recoveryPassword}
              onChange={event => setRecoveryPassword(event.target.value)}
              disabled={pending}
              maxLength={256}
              className={emergencyFieldClass}
            />
          </div>
        )}
        <Button
          disabled={pending || !accountId}
          type="submit"
          aria-busy={busy || undefined}
          className="h-11 min-h-11 w-full rounded-xl font-semibold"
        >
          {busy
            ? 'Signing in…'
            : method === 'PASSWORD'
              ? 'Sign in to recovery'
              : 'Sign in with hardware key'}
        </Button>
      </form>
      {legacyAvailable && (
        <details className="rounded-xl border border-border/80 bg-muted/25 p-3.5">
          <summary className="cursor-pointer rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            Imported legacy emergency password
          </summary>
          <form
            className="mt-4 space-y-4"
            onSubmit={event => {
              event.preventDefault();
              void perform(async () => {
                // Cleared on failure too, as the main form does: no password left on a shared screen.
                try {
                  await authenticationRequest(
                    { action: 'legacy', email, password },
                    '/api/auth/emergency'
                  );
                } finally {
                  setPassword('');
                }
              });
            }}
          >
            <p className="text-xs leading-relaxed text-muted-foreground">
              This compatibility credential opens only the recovery console. Enroll two independent
              identities and retire it after successful drills.
            </p>
            <div className="space-y-1.5">
              <Label htmlFor="emergency-legacy-email" className="text-xs text-foreground">
                Emergency administrator email
              </Label>
              <Input
                id="emergency-legacy-email"
                {...errorProps}
                type="email"
                autoComplete="username"
                value={email}
                onChange={event => setEmail(event.target.value)}
                required
                disabled={pending}
                className={emergencyFieldClass}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="emergency-legacy-password" className="text-xs text-foreground">
                Emergency password
              </Label>
              <Input
                id="emergency-legacy-password"
                {...errorProps}
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
                disabled={pending}
                className={emergencyFieldClass}
              />
            </div>
            <Button
              disabled={pending}
              type="submit"
              aria-busy={busy || undefined}
              className="h-11 min-h-11 w-full rounded-xl font-semibold"
            >
              {busy ? 'Signing in…' : 'Sign in to recovery'}
            </Button>
          </form>
        </details>
      )}
    </div>
  );
}
