import EmergencyLogin from '@/components/auth/EmergencyLogin';
import { AuthCard, AuthLayout } from '@/components/auth/AuthLayout';
import { getAuthenticationPolicy } from '@/lib/authentication-policy';
import Link from 'next/link';
import { ArrowLeft, Shield, KeyRound, Clock } from 'lucide-react';
import { Badge } from '@/components/ui/shadcn/badge';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Emergency Access | OpsKnight',
  description: 'Use an independent recovery identity to repair OpsKnight authentication.',
  robots: {
    index: false,
    follow: false,
  },
};

export default async function EmergencyLoginPage() {
  const policy = await getAuthenticationPolicy();
  return (
    <AuthLayout showAnimation={false}>
      <AuthCard className="sm:max-w-[460px] 2xl:max-w-[480px]">
        <div className="space-y-5 rounded-2xl border border-border bg-card p-6 shadow-xs sm:p-8">
          <div className="flex items-center justify-between gap-3">
            <div className="rounded-xl bg-primary/10 p-2.5">
              <Shield className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <Badge variant="neutral">Independent recovery</Badge>
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-bold tracking-tight text-foreground">
              Emergency Access
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Use an enrolled independent identity to repair authentication. Emergency identities
              have access only to the recovery console.
            </p>
          </div>
          <div className="flex items-start gap-2.5 rounded-xl border border-border/70 bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">
            <Clock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <p>
              No Remember Me or trusted-device extension. Sessions expire after one hour or 15
              minutes without deliberate interaction. Every attempt is audited; unauthenticated
              failures generate aggregated security alerts.
            </p>
          </div>
          <EmergencyLogin legacyAvailable={Boolean(policy.legacyEmergencyEmail)} />
          <p className="flex items-start gap-2 border-t border-border/60 pt-4 text-xs leading-relaxed text-muted-foreground">
            <KeyRound className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              Use a separately held hardware key or an independently vaulted recovery password. Your
              organization’s SSO and synced passkeys cannot unlock recovery.
            </span>
          </p>
        </div>
        <div className="mt-5 text-center">
          <Link
            href="/login"
            className="inline-flex min-h-11 sm:min-h-8 items-center gap-1.5 rounded-sm text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Return to normal sign-in
          </Link>
        </div>
      </AuthCard>
    </AuthLayout>
  );
}
