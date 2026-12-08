'use client';

import { notify } from '@/lib/toast';
import { useActionState, useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import Link from 'next/link';
import { getEmailValidationError } from '@/lib/form-validation';
import { getUserFacingErrorMessage } from '@/lib/user-facing-error';
import { Input } from '@/components/ui/shadcn/input';
import { Checkbox } from '@/components/ui/shadcn/checkbox';
import { Label } from '@/components/ui/shadcn/label';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@/components/ui/shadcn/select';
import { Button } from '@/components/ui/shadcn/button';
import { Badge } from '@/components/ui/shadcn/badge';
import {
  Mail,
  Shield,
  CheckCircle2,
  AlertCircle,
  Copy,
  Users,
  ShieldAlert,
  Loader2,
  ChevronDown,
  UserPlus,
  Settings,
  Link as LinkIcon,
  AlertTriangle,
} from 'lucide-react';
import { cn } from '@/lib/utils';

type FormState = {
  error?: string | null;
  success?: boolean;
  ssoOnly?: boolean;
  inviteUrl?: string | null;
  emailSent?: boolean;
  emailQueued?: boolean;
  providerConfigured?: boolean;
  providerName?: string | null;
  recipientEmail?: string | null;
};

type Props = {
  action: (prevState: FormState, formData: FormData) => Promise<FormState>;
  className?: string;
  disabled?: boolean;
  onCancel?: () => void;
};

// Role descriptions for better UX
const ROLE_DESCRIPTIONS = {
  ADMIN: 'Full access to all settings and users',
  RESPONDER: 'Can manage incidents and view reports',
  AUDITOR: 'Organization-wide read-only access and audit evidence',
  USER: 'Standard access to view status and dashboards',
  STAKEHOLDER: 'Status dashboard and business services only; never paged',
};

function SubmitButton({ disabled, fullWidth }: { disabled?: boolean; fullWidth?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <Button
      type="submit"
      size="sm"
      className={cn('h-9 px-4 text-xs font-semibold cursor-pointer gap-1.5', fullWidth && 'w-full')}
      disabled={pending || disabled}
      variant={disabled ? 'secondary' : 'default'}
    >
      {pending ? (
        <>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>Sending Invite...</span>
        </>
      ) : (
        <span>Send Invite</span>
      )}
    </Button>
  );
}

export default function UserCreateForm({
  action,
  className = '',
  disabled = false,
  onCancel,
}: Props) {
  const [state, formAction] = useActionState(action, {
    error: null,
    success: false,
    emailSent: false,
  });
  const formRef = useRef<HTMLFormElement | null>(null);
  const [email, setEmail] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [selectedRole, setSelectedRole] = useState('RESPONDER');
  const [isCopied, setIsCopied] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [showBackupLink, setShowBackupLink] = useState(false);

  // Keyed on the state object, not on `success`: it stays true across consecutive invites, and
  // every submission yields a new object. Otherwise the second result screen never reappears.
  useEffect(() => {
    if (state?.success) {
      formRef.current?.reset();
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setEmail('');
      // Don't reset selectedRole, convenient for multiple adds
      setEmailError(null);
      setDismissed(false);
      setShowBackupLink(false);
    }
  }, [state]);

  const handleEmailChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value;
    setEmail(value);
    const error = getEmailValidationError(value);
    setEmailError(error);
  };

  const copyToClipboard = () => {
    if (state?.inviteUrl) {
      navigator.clipboard.writeText(state.inviteUrl).then(
        () => {
          setIsCopied(true);
          setTimeout(() => setIsCopied(false), 2000);
        },
        () => notify.error("Couldn't copy the invite link; select it and copy it manually.")
      );
    }
  };

  const handleInviteAnother = () => {
    setDismissed(true);
    formRef.current?.reset();
    setEmail('');
    setEmailError(null);
    setIsCopied(false);
    setShowBackupLink(false);
  };

  // Dedicated Post-Invite Result Screen
  if (state?.success && !dismissed) {
    const isAutoEmailSent = state.providerConfigured && state.emailSent;
    const isDeliveryFailed = state.providerConfigured && !state.emailSent && !state.emailQueued;
    const isManualOnly = !state.providerConfigured && !state.ssoOnly;
    const targetEmail = state.recipientEmail || email;

    return (
      <div
        className={cn(
          'flex min-h-0 flex-1 flex-col justify-between overflow-y-auto px-5 py-5 sm:px-6',
          className
        )}
      >
        <div className="relative w-full max-w-full min-w-0 space-y-4 animate-in fade-in duration-150">
          {state.ssoOnly && (
            <div
              role="status"
              className="rounded-lg border border-border bg-muted/25 p-4 sm:p-5 space-y-3"
            >
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-status-info-border/30 bg-status-info-soft text-status-info-deep dark:border-status-info/35 dark:bg-status-info/15 dark:text-blue-300">
                  <Shield className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-foreground">SSO invitation ready</h3>
                    <Badge variant="info" size="xs">
                      SSO Only
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    <strong className="font-medium text-foreground">{targetEmail}</strong> must use
                    the configured SSO connection within seven days. The first verified sign-in
                    links this existing account. No password setup token was created.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3">
                <Link
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
                  href={state.inviteUrl || '/login'}
                >
                  <LinkIcon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Workspace sign-in</span>
                </Link>
                <span className="text-xs text-muted-foreground">
                  {state.emailSent
                    ? 'Invitation email delivered.'
                    : state.emailQueued
                      ? 'Invitation email queued for delivery.'
                      : state.providerConfigured
                        ? 'Email delivery could not be queued. Share sign-in URL.'
                        : 'No email provider configured. Share sign-in URL.'}
                </span>
              </div>
            </div>
          )}
          {/* CASE 1: Email Provider Configured & Email Sent */}
          {isAutoEmailSent && (
            <div className="rounded-lg border border-border bg-muted/25 p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-status-ok-border/30 bg-status-ok-soft text-status-ok-deep dark:border-status-ok/35 dark:bg-status-ok/15 dark:text-emerald-300">
                  <CheckCircle2 className="h-4 w-4" />
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-foreground">Invitation Dispatched</h3>
                    {state.providerName && (
                      <Badge variant="success" size="xs">
                        via {state.providerName}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    An automated onboarding email has been sent to{' '}
                    <span className="font-semibold text-foreground">{targetEmail}</span>.
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 p-3 rounded-md bg-card border border-border text-xs text-muted-foreground leading-relaxed">
                <Mail className="h-4 w-4 shrink-0 text-status-ok-deep dark:text-emerald-300 mt-0.5" />
                <span>
                  Ask the user to check their inbox or spam folder. The password setup link is valid
                  for 7 days.
                </span>
              </div>

              {/* Collapsible Backup Link */}
              {state.inviteUrl && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowBackupLink(prev => !prev)}
                    className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground transition-colors cursor-pointer select-none"
                  >
                    <ChevronDown
                      className={cn(
                        'h-3.5 w-3.5 transition-transform duration-200',
                        showBackupLink && 'rotate-180'
                      )}
                    />
                    <span>
                      {showBackupLink
                        ? 'Hide direct setup link'
                        : "Didn't receive the email? Copy backup link"}
                    </span>
                  </button>

                  {showBackupLink && (
                    <div className="p-3 rounded-md bg-card border border-border space-y-2">
                      <p className="text-xs text-muted-foreground">
                        Share this private setup link directly if their corporate email firewall
                        delays incoming mail:
                      </p>
                      <div className="flex items-center gap-2 bg-muted/40 p-1.5 rounded-md border border-border">
                        <code
                          className="text-xs flex-1 min-w-0 truncate font-mono px-2 py-1 text-foreground/90 select-all"
                          title={state.inviteUrl}
                        >
                          {state.inviteUrl}
                        </code>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={copyToClipboard}
                          className={cn(
                            'h-7 px-2.5 shrink-0 text-xs font-medium gap-1.5 transition-colors cursor-pointer',
                            isCopied && 'text-emerald-600 bg-emerald-500/15 border-emerald-500/30'
                          )}
                        >
                          {isCopied ? (
                            <>
                              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copy Link</span>
                            </>
                          )}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* CASE 2: No Email Provider Configured (Manual Sharing Mode) */}
          {isManualOnly && (
            <div className="rounded-lg border border-border bg-muted/25 p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-status-info-border/25 bg-status-info-soft text-status-info-deep dark:border-status-info/35 dark:bg-status-info/15 dark:text-blue-300">
                  <LinkIcon className="h-4 w-4" />
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-foreground">User Invited</h3>
                    <Badge variant="info" size="xs">
                      Manual Delivery Required
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    No email service is configured in this workspace. Share the one-time invitation
                    link directly with{' '}
                    <span className="font-semibold text-foreground">{targetEmail}</span>:
                  </p>
                </div>
              </div>

              {/* High Visibility Copy Box */}
              {state.inviteUrl && (
                <div className="p-3 rounded-md bg-card border border-border space-y-2">
                  <div className="flex items-center gap-2 bg-muted/40 p-1.5 rounded-md border border-border">
                    <code
                      className="text-xs flex-1 min-w-0 truncate font-mono px-2 py-1 text-foreground/90 select-all"
                      title={state.inviteUrl}
                    >
                      {state.inviteUrl}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={copyToClipboard}
                      className={cn(
                        'h-7 px-3 shrink-0 text-xs font-semibold gap-1.5 transition-colors cursor-pointer',
                        isCopied && 'text-blue-600 bg-blue-500/15 border-blue-500/30'
                      )}
                    >
                      {isCopied ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-blue-600" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Send this link via Slack, Teams, or direct message. Single-use and expires in 7
                    days.
                  </p>
                </div>
              )}

              {/* Admin tip */}
              <div className="flex items-center gap-2 p-2.5 rounded-md bg-card border border-border text-xs text-muted-foreground">
                <Settings className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span>
                  Want automated emails? Configure an email provider in{' '}
                  <Link
                    href="/settings/notifications"
                    className="font-semibold text-foreground hover:text-primary underline underline-offset-2"
                  >
                    Settings &gt; Notifications
                  </Link>
                  .
                </span>
              </div>
            </div>
          )}

          {/* CASE 3: Provider Configured but Delivery Failed */}
          {isDeliveryFailed && (
            <div className="rounded-lg border border-border bg-muted/25 p-4 sm:p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-status-elevated-border/30 bg-status-elevated-soft text-status-elevated-deep dark:border-status-elevated/35 dark:bg-status-elevated/15 dark:text-amber-300">
                  <AlertTriangle className="h-4 w-4" />
                </div>
                <div className="space-y-1 min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-foreground">User Created</h3>
                    <Badge variant="warning" size="xs">
                      Email Delivery Failed
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    The account was registered, but{' '}
                    <span className="font-semibold text-foreground">
                      {state.providerName || 'the email provider'}
                    </span>{' '}
                    could not deliver to{' '}
                    <span className="font-semibold text-foreground">{targetEmail}</span>.
                  </p>
                </div>
              </div>

              {/* Manual Link Box */}
              {state.inviteUrl && (
                <div className="p-3 rounded-md bg-card border border-border space-y-2">
                  <p className="text-xs text-muted-foreground">
                    Share this setup link manually so the user is not blocked from joining:
                  </p>
                  <div className="flex items-center gap-2 bg-muted/40 p-1.5 rounded-md border border-border">
                    <code
                      className="text-xs flex-1 min-w-0 truncate font-mono px-2 py-1 text-foreground/90 select-all"
                      title={state.inviteUrl}
                    >
                      {state.inviteUrl}
                    </code>
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={copyToClipboard}
                      className={cn(
                        'h-7 px-3 shrink-0 text-xs font-semibold gap-1.5 transition-colors cursor-pointer',
                        isCopied && 'text-amber-600 bg-amber-500/15 border-amber-500/30'
                      )}
                    >
                      {isCopied ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5 text-amber-600" />
                          <span>Copied!</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copy Link</span>
                        </>
                      )}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Action Button: Invite Another Member */}
          <Button
            type="button"
            variant="outline"
            onClick={handleInviteAnother}
            className="w-full h-9 font-semibold text-xs gap-2 cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Invite Another Member</span>
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      action={formAction}
      className={cn('flex min-h-0 flex-1 flex-col', className)}
    >
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 sm:px-6">
        <fieldset
          disabled={disabled}
          className="space-y-4 border-none p-0 m-0 w-full max-w-full min-w-0 disabled:opacity-60"
          style={{ minWidth: 0 }}
        >
          {/* Name Field */}
          <div className="space-y-1.5 w-full max-w-full min-w-0">
            <Label
              htmlFor="name"
              className="text-xs font-medium text-foreground after:ml-0.5 after:text-destructive after:content-['*']"
            >
              Full Name
            </Label>
            <Input
              id="name"
              name="name"
              required
              placeholder="e.g. Sarah Connor"
              className="h-10 sm:h-9 text-sm bg-background border-input w-full min-w-0"
              maxLength={200}
            />
          </div>

          {/* Email Field */}
          <div className="space-y-1.5 w-full max-w-full min-w-0">
            <div className="flex justify-between items-center">
              <Label
                htmlFor="email"
                className="text-xs font-medium text-foreground after:ml-0.5 after:text-destructive after:content-['*']"
              >
                Email Address
              </Label>
              {email && !emailError && (
                <span className="text-2xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1 font-medium">
                  <CheckCircle2 className="h-3 w-3" /> Valid
                </span>
              )}
            </div>
            <Input
              id="email"
              name="email"
              required
              type="email"
              placeholder="sarah@company.com"
              className={cn(
                'h-10 sm:h-9 text-sm bg-background border-input w-full min-w-0',
                emailError && 'border-destructive focus-visible:ring-destructive text-destructive'
              )}
              maxLength={320}
              value={email}
              onChange={handleEmailChange}
            />
            {emailError && (
              <p className="text-xs text-destructive font-medium flex items-center gap-1 mt-1">
                <AlertCircle className="h-3 w-3 shrink-0" /> {emailError}
              </p>
            )}
          </div>

          {/* Role Field */}
          <div className="space-y-1.5 w-full max-w-full min-w-0">
            <Label htmlFor="role" className="text-xs font-medium text-foreground">
              Role Permission
            </Label>
            <input type="hidden" name="role" value={selectedRole} />
            <Select value={selectedRole} onValueChange={setSelectedRole} disabled={disabled}>
              <SelectTrigger
                id="role"
                className="min-h-11 sm:min-h-10 h-auto py-2 px-3 w-full bg-background border-input items-center min-w-0"
              >
                <div className="flex items-center gap-2.5 text-left min-w-0 flex-1">
                  <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-foreground shrink-0">
                    {selectedRole === 'ADMIN' ? (
                      <ShieldAlert className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : selectedRole === 'RESPONDER' || selectedRole === 'AUDITOR' ? (
                      <Shield className="h-3.5 w-3.5 text-muted-foreground" />
                    ) : (
                      <Users className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                  </div>
                  <div className="flex flex-col min-w-0 flex-1">
                    <span className="font-medium text-xs text-foreground">
                      {selectedRole.charAt(0) + selectedRole.slice(1).toLowerCase()}
                    </span>
                    <span className="text-2xs text-muted-foreground truncate">
                      {ROLE_DESCRIPTIONS[selectedRole as keyof typeof ROLE_DESCRIPTIONS]}
                    </span>
                  </div>
                </div>
              </SelectTrigger>
              <SelectContent className="pointer-events-auto">
                <SelectItem value="ADMIN">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground shrink-0">
                      <ShieldAlert className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium text-xs">Admin</span>
                      <span className="text-2xs text-muted-foreground">Full system control</span>
                    </div>
                  </div>
                </SelectItem>
                <SelectItem value="RESPONDER">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground shrink-0">
                      <Shield className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium text-xs">Responder</span>
                      <span className="text-2xs text-muted-foreground">Manage incidents</span>
                    </div>
                  </div>
                </SelectItem>
                <SelectItem value="AUDITOR">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground shrink-0">
                      <Shield className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium text-xs">Auditor</span>
                      <span className="text-2xs text-muted-foreground">
                        Organization-wide read access
                      </span>
                    </div>
                  </div>
                </SelectItem>
                <SelectItem value="USER">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground shrink-0">
                      <Users className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium text-xs">User</span>
                      <span className="text-2xs text-muted-foreground">View only access</span>
                    </div>
                  </div>
                </SelectItem>
                <SelectItem value="STAKEHOLDER">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-6 w-6 items-center justify-center rounded-md border border-border bg-muted/60 text-muted-foreground shrink-0">
                      <Users className="h-3.5 w-3.5" />
                    </div>
                    <div className="flex flex-col">
                      <span className="font-medium text-xs">Stakeholder</span>
                      <span className="text-2xs text-muted-foreground">
                        Business impact only, never paged
                      </span>
                    </div>
                  </div>
                </SelectItem>
              </SelectContent>
            </Select>
          </div>

          <label className="flex items-start gap-2.5 rounded-md border border-border/80 bg-muted/25 px-3 py-2.5 text-xs text-muted-foreground cursor-pointer">
            <Checkbox name="ssoOnly" className="mt-0.5" />
            <span className="leading-relaxed">
              Invite with SSO only. No password setup token is issued; required SSO always uses this
              invitation type.
            </span>
          </label>
          {!onCancel && <SubmitButton disabled={disabled} fullWidth />}
        </fieldset>

        {disabled && (
          <div className="bg-muted/40 rounded-md p-3 text-center border border-dashed border-border">
            <p className="text-xs text-muted-foreground flex items-center justify-center gap-2">
              <ShieldAlert className="h-3.5 w-3.5" /> Only admins can invite new users
            </p>
          </div>
        )}

        {state?.error && (
          <div className="bg-destructive/10 text-destructive p-3 rounded-md text-xs border border-destructive/20 flex items-start gap-2 w-full max-w-full min-w-0">
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
            <p className="leading-relaxed">{getUserFacingErrorMessage(state.error)}</p>
          </div>
        )}
      </div>

      {onCancel && (
        <div className="sticky bottom-0 z-10 flex shrink-0 items-center justify-end gap-2 border-t border-border bg-card px-5 py-3.5 sm:px-6">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onCancel}
            className="h-9 px-4 text-xs font-medium cursor-pointer"
          >
            Cancel
          </Button>
          <SubmitButton disabled={disabled} />
        </div>
      )}
    </form>
  );
}
