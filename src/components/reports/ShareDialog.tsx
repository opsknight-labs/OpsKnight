'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Copy, Globe2, Link2, Loader2, Lock, MonitorPlay, Users } from 'lucide-react';
import {
  createShareLinkAction,
  revokeShareLinkAction,
  setDashboardVisibilityAction,
} from '@/app/(app)/reports/dashboards/actions';
import { Button } from '@/components/ui/shadcn/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/shadcn/dialog';
import { Input } from '@/components/ui/shadcn/input';
import Select from '@/components/ui/Select';
import { notify } from '@/lib/toast';
import { cn } from '@/lib/utils';

export type ShareState = {
  /** Administrators turned public links on. */
  linksEnabled: boolean;
  links: Array<{ id: string; hint: string; expiresAt: string | null; lastViewedAt: string | null }>;
};

type Visibility = 'PRIVATE' | 'TEAM' | 'PUBLIC';

const OPTIONS: Array<{ value: Visibility; label: string; description: string; icon: typeof Lock }> =
  [
    { value: 'PRIVATE', label: 'Only me', description: 'Nobody else can open it.', icon: Lock },
    {
      value: 'TEAM',
      label: 'A team',
      description: 'Members of one of your teams can open it.',
      icon: Users,
    },
    {
      value: 'PUBLIC',
      label: 'Everyone in the workspace',
      description: 'Anyone with report access can open it.',
      icon: Globe2,
    },
  ];

function CopyField({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-2">
      <Input
        readOnly
        value={value}
        aria-label={label}
        className="font-mono text-xs"
        onFocus={event => event.target.select()}
      />
      <Button
        type="button"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            notify.error('Copy failed. Select the link and copy it yourself.');
          }
        }}
      >
        {copied ? (
          <Check className="h-4 w-4" aria-hidden />
        ) : (
          <Copy className="h-4 w-4" aria-hidden />
        )}
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}

export default function ShareDialog({
  open,
  onOpenChange,
  dashboardId,
  dashboardName,
  filters,
  visibility,
  teamId,
  canEdit,
  myTeams,
  share,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  dashboardId: string;
  dashboardName: string;
  filters: string;
  visibility: Visibility;
  teamId: string | null;
  canEdit: boolean;
  myTeams: Array<{ id: string; name: string }>;
  share: ShareState;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<Visibility>(visibility);
  const [team, setTeam] = useState(teamId ?? myTeams[0]?.id ?? '');
  const [days, setDays] = useState(30);
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null);
  const appLink =
    typeof window === 'undefined'
      ? ''
      : `${window.location.origin}/reports/dashboards/${dashboardId}${filters ? `?${filters}` : ''}`;

  const saveVisibility = () =>
    start(async () => {
      const result = await setDashboardVisibilityAction(
        dashboardId,
        selected,
        selected === 'TEAM' ? team : null
      );
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Sharing updated');
      router.refresh();
    });

  const createLink = () =>
    start(async () => {
      const result = await createShareLinkAction(dashboardId, days);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      setCreated({ url: result.url, expiresAt: result.expiresAt });
      router.refresh();
    });

  const revoke = (id: string) =>
    start(async () => {
      const result = await revokeShareLinkAction(id);
      if (!result.ok) {
        notify.error(result.error);
        return;
      }
      notify.success('Link revoked');
      router.refresh();
    });

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setSelected(visibility);
      setTeam(teamId ?? myTeams[0]?.id ?? '');
      setDays(30);
      setCreated(null);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={next => {
        if (!next && pending) return;
        if (!next) setCreated(null);
        onOpenChange(next);
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Share “{dashboardName}”</DialogTitle>
          <DialogDescription>
            People see the numbers for what they can access, so the same dashboard can show
            different numbers to different people.
          </DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-sm font-medium">Link for people in the workspace</h3>
          <CopyField value={appLink} label="Dashboard link" />
          <p className="text-xs text-muted-foreground">The link keeps the current filters.</p>
        </section>

        {canEdit && (
          <section className="space-y-2">
            <h3 className="text-sm font-medium">Who can open it</h3>
            <div role="radiogroup" aria-label="Who can open this dashboard" className="space-y-2">
              {OPTIONS.map(option => {
                const Icon = option.icon;
                const disabled = option.value === 'TEAM' && myTeams.length === 0;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected === option.value}
                    disabled={disabled}
                    onClick={() => setSelected(option.value)}
                    className={cn(
                      'flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50',
                      selected === option.value
                        ? 'border-foreground bg-muted/50'
                        : 'hover:bg-muted/30'
                    )}
                  >
                    <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                    <span>
                      <span className="block text-sm font-medium">{option.label}</span>
                      <span className="block text-xs text-muted-foreground">
                        {disabled ? 'You are not in a team yet.' : option.description}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
            {selected === 'TEAM' && myTeams.length > 0 && (
              <Select
                aria-label="Team"
                value={team}
                onChange={event => setTeam(event.target.value)}
                size="sm"
                fullWidth
                className="h-9"
                options={myTeams.map(item => ({ value: item.id, label: item.name }))}
              />
            )}
            <div className="flex justify-end">
              <Button
                size="sm"
                onClick={saveVisibility}
                disabled={
                  pending || (selected === visibility && (selected !== 'TEAM' || team === teamId))
                }
              >
                {pending && <Loader2 className="h-4 w-4 animate-spin" aria-hidden />}
                Save access
              </Button>
            </div>
          </section>
        )}

        {canEdit && (
          <section className="space-y-3 border-t pt-4">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <MonitorPlay className="h-4 w-4" aria-hidden /> Read-only link for a TV or someone
              without a login
            </h3>
            {!share.linksEnabled ? (
              <p className="text-sm text-muted-foreground">
                Public links are off for this workspace. An administrator can turn them on under
                Reports › Scheduled.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Anyone with the link sees this dashboard as you see it, without names of people,
                  incident titles or admin-only numbers. Links expire and can be revoked.
                </p>
                {created ? (
                  <div className="space-y-1.5 rounded-lg border bg-muted/40 p-3">
                    <CopyField value={created.url} label="Public dashboard link" />
                    <p className="text-xs text-muted-foreground">
                      Copy it now: it is shown only once. Expires{' '}
                      {new Date(created.expiresAt).toLocaleDateString()}.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="link-days" className="text-sm">
                      Expires after
                    </label>
                    <Select
                      id="link-days"
                      value={String(days)}
                      onChange={event => setDays(Number(event.target.value))}
                      size="sm"
                      className="h-9"
                      options={[1, 7, 30, 90].map(value => ({
                        value: String(value),
                        label: `${value} day${value === 1 ? '' : 's'}`,
                      }))}
                    />
                    <Button size="sm" variant="outline" onClick={createLink} disabled={pending}>
                      <Link2 className="h-4 w-4" aria-hidden /> Create link
                    </Button>
                  </div>
                )}
                {share.links.length > 0 && (
                  <ul className="divide-y rounded-lg border text-sm">
                    {share.links.map(link => (
                      <li
                        key={link.id}
                        className="flex items-center justify-between gap-2 px-3 py-2"
                      >
                        <span className="min-w-0">
                          <span className="font-mono text-xs">…{link.hint}</span>
                          <span className="ml-2 text-xs text-muted-foreground">
                            {link.expiresAt
                              ? `expires ${new Date(link.expiresAt).toLocaleDateString()}`
                              : 'no expiry'}
                            {link.lastViewedAt
                              ? ` · last viewed ${new Date(link.lastViewedAt).toLocaleString()}`
                              : ' · never viewed'}
                          </span>
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => revoke(link.id)}
                          disabled={pending}
                        >
                          Revoke
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
