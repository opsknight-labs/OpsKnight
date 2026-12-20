'use client';

import { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useModalState } from '@/hooks/useModalState';
import { useNotificationStream } from '@/hooks/useNotificationStream';
import { logger } from '@/lib/logger';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetTrigger,
} from '@/components/ui/shadcn/sheet';
import { Button } from '@/components/ui/shadcn/button';
import { TableRowsSkeleton } from '@/components/patterns';
import {
  Bell,
  CheckCheck,
  Check,
  CheckCircle2,
  Archive,
  Settings2,
  AlertTriangle,
  Server,
  CalendarClock,
  ClipboardCheck,
  ArrowRight,
} from 'lucide-react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/shadcn/tabs';
import { cn } from '@/lib/utils';

type Notification = {
  id: string;
  title: string;
  message: string;
  time: string;
  unread: boolean;
  type: 'incident' | 'service' | 'schedule' | 'system';
  incidentId?: string;
  /** Page the notification opens when it is not about an incident. */
  href?: string | null;
  channel?: string;
  createdAt?: string;
};

interface NotificationListProps {
  items: Notification[];
  error?: string | null;
  onRetry?: () => void;
  emptyMessage?: string;
  emptySub?: string;
  onNavigate: (notification: Notification) => void;
  onMarkAsRead: (id: string, e: React.MouseEvent) => void;
}

const NotificationList = memo(function NotificationList({
  items,
  error,
  onRetry,
  emptyMessage = 'No notifications',
  emptySub = 'You are all caught up!',
  onNavigate,
  onMarkAsRead,
}: NotificationListProps) {
  if (error) {
    return (
      <div
        className="flex flex-col items-center justify-center py-16 px-4 text-center"
        role="alert"
      >
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-status-critical-border/40 bg-status-critical-soft">
          <AlertTriangle className="h-6 w-6 text-status-critical" aria-hidden="true" />
        </div>
        <p className="mb-1 text-sm font-semibold text-foreground">{error}</p>
        {onRetry && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={onRetry}
            className="mt-2 h-8 text-xs"
          >
            Retry
          </Button>
        )}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 px-4 text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-status-ok-border/40 bg-status-ok-soft">
          <CheckCircle2 className="h-6 w-6 text-status-ok" aria-hidden="true" />
        </div>
        <p className="mb-0.5 text-sm font-semibold text-foreground">{emptyMessage}</p>
        <p className="text-xs text-muted-foreground">{emptySub}</p>
      </div>
    );
  }

  return (
    <div className="p-3 sm:p-3.5 space-y-2.5">
      {items.map(notification => {
        const isIncident = notification.type === 'incident';
        const isService = notification.type === 'service';
        const isSchedule = notification.type === 'schedule';

        return (
          <div
            key={notification.id}
            className={cn(
              'group relative flex items-stretch rounded-xl border border-border bg-card border-l-[3px] text-left transition-all duration-150 shadow-2xs hover:bg-muted/40',
              notification.unread
                ? isIncident
                  ? 'border-l-status-critical'
                  : isService
                    ? 'border-l-status-info'
                    : isSchedule
                      ? 'border-l-status-shift'
                      : 'border-l-status-elevated'
                : 'border-l-border opacity-85 hover:opacity-100'
            )}
          >
            <button
              type="button"
              onClick={() => onNavigate(notification)}
              className={cn(
                'flex flex-1 min-w-0 items-start gap-3 p-3 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded-xl cursor-pointer',
                notification.unread && 'pr-11'
              )}
            >
              {/* Type Icon */}
              <div className="mt-0.5 shrink-0">
                {isIncident && (
                  <div className="w-8 h-8 rounded-lg bg-status-critical-soft border border-status-critical-border/25 text-status-critical-deep dark:bg-status-critical/12 dark:text-rose-300 flex items-center justify-center shadow-2xs">
                    <AlertTriangle className="h-4 w-4" />
                  </div>
                )}
                {isService && (
                  <div className="w-8 h-8 rounded-lg bg-status-info-soft border border-status-info-border/25 text-status-info-deep dark:bg-status-info/12 dark:text-blue-300 flex items-center justify-center shadow-2xs">
                    <Server className="h-4 w-4" />
                  </div>
                )}
                {isSchedule && (
                  <div className="w-8 h-8 rounded-lg bg-status-shift-soft border border-status-shift-border/25 text-status-shift-deep dark:bg-status-shift/12 dark:text-violet-300 flex items-center justify-center shadow-2xs">
                    <CalendarClock className="h-4 w-4" />
                  </div>
                )}
                {notification.type === 'system' && (
                  <div className="w-8 h-8 rounded-lg bg-status-elevated-soft border border-status-elevated-border/30 text-status-elevated-deep dark:bg-status-elevated/12 dark:text-amber-300 flex items-center justify-center shadow-2xs">
                    <ClipboardCheck className="h-4 w-4" />
                  </div>
                )}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={cn(
                        'text-2xs font-mono font-semibold tracking-wider uppercase px-1.5 py-0.5 rounded-md border leading-none shrink-0',
                        isIncident
                          ? 'bg-status-critical-soft text-status-critical-deep border-status-critical-border/25 dark:bg-status-critical/15 dark:text-rose-300 dark:border-status-critical/30'
                          : isService
                            ? 'bg-status-info-soft text-status-info-deep border-status-info-border/25 dark:bg-status-info/15 dark:text-blue-300 dark:border-status-info/30'
                            : isSchedule
                              ? 'bg-status-shift-soft text-status-shift-deep border-status-shift-border/25 dark:bg-status-shift/15 dark:text-violet-300 dark:border-status-shift/30'
                              : 'bg-status-elevated-soft text-status-elevated-deep border-status-elevated-border/25 dark:bg-status-elevated/15 dark:text-amber-300 dark:border-status-elevated/30'
                      )}
                    >
                      {isIncident
                        ? 'Incident'
                        : isService
                          ? 'Service'
                          : isSchedule
                            ? 'Shift'
                            : 'System'}
                    </span>
                    <p
                      className={cn(
                        'text-xs font-semibold leading-snug truncate',
                        notification.unread ? 'text-foreground' : 'text-muted-foreground'
                      )}
                    >
                      {notification.title}
                    </p>
                  </div>
                  {notification.unread && (
                    <span className="relative flex h-2 w-2 shrink-0">
                      <span className="relative inline-flex rounded-full h-2 w-2 bg-status-critical" />
                    </span>
                  )}
                </div>
                <p
                  className={cn(
                    'text-xs line-clamp-2 leading-relaxed',
                    notification.unread ? 'text-muted-foreground' : 'text-muted-foreground/80'
                  )}
                >
                  {notification.message}
                </p>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[10.5px] text-muted-foreground font-mono">
                    {notification.time}
                  </span>
                  {(notification.incidentId || notification.href) && (
                    <span className="text-[11px] font-medium inline-flex items-center gap-0.5 text-primary group-hover:translate-x-0.5 transition-transform">
                      {notification.incidentId ? 'View incident' : 'Open'}{' '}
                      <ArrowRight className="h-3 w-3" />
                    </span>
                  )}
                </div>
              </div>
            </button>

            {/* Inline Mark As Read (always reachable via touch or keyboard focus) */}
            {notification.unread && (
              <button
                type="button"
                aria-label={`Mark ${notification.title} as read`}
                title="Mark as read"
                onClick={e => onMarkAsRead(notification.id, e)}
                className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 focus-visible:opacity-100 absolute top-2.5 right-2.5 p-1.5 rounded-md bg-card hover:bg-muted border border-border shadow-2xs text-muted-foreground hover:text-foreground transition-all duration-150 cursor-pointer"
              >
                <Check className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
});

export default function TopbarNotifications() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useModalState('notifications');
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [pollingRequired, setPollingRequired] = useState(false);
  const hasLoadedRef = useRef(false);

  const fetchNotifications = useCallback(async () => {
    try {
      setLoading(true);
      setLoadError(null);
      const response = await fetch('/api/notifications?limit=50');
      if (response.ok) {
        const data = await response.json();
        setNotifications(data.notifications || []);
        if (typeof data.unreadCount === 'number') {
          setUnreadCount(data.unreadCount);
        }
        hasLoadedRef.current = true;
      } else {
        setLoadError('Could not load notifications right now.');
        logger.error('Failed to fetch notifications', {
          component: 'TopbarNotifications',
          status: response.status,
        });
      }
    } catch (error) {
      setLoadError('Could not load notifications right now.');
      logger.error('Error fetching notifications', { component: 'TopbarNotifications', error });
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchUnreadCount = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;
    try {
      const response = await fetch('/api/notifications?limit=1', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      if (typeof data.unreadCount === 'number') {
        setUnreadCount(data.unreadCount);
      }
    } catch {
      // Badge freshness must not disrupt UI
    }
  }, []);

  const handleIncomingNotifications = useCallback((incoming: Notification[]) => {
    setNotifications(prev => {
      const existingIds = new Set(prev.map(n => n.id));
      const newNotifications = incoming.filter(n => !existingIds.has(n.id));
      return [...newNotifications, ...prev].slice(0, 50);
    });
  }, []);

  const { isConnected: isLive, connectionState } = useNotificationStream<Notification>({
    onNotifications: handleIncomingNotifications,
    onUnreadCount: count => setUnreadCount(count),
    onError: error => {
      // Poll only on platforms that genuinely have no EventSource implementation
      if (/not supported/i.test(error.message)) {
        setPollingRequired(true);
      }
    },
  });
  const connectionLabel = pollingRequired
    ? 'Polling'
    : connectionState === 'live'
      ? 'Live'
      : connectionState === 'connecting'
        ? 'Connecting'
        : connectionState === 'offline'
          ? 'Offline'
          : connectionState === 'paused'
            ? 'Paused'
            : 'Reconnecting';

  // Demand-driven loading: only fetch 50 notifications when the user actually opens the drawer
  useEffect(() => {
    if (open) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- Fetches from the server when the drawer opens.
      void fetchNotifications();
    }
  }, [open, fetchNotifications]);

  // Controlled fallback polling ONLY if EventSource is unsupported
  useEffect(() => {
    if (!pollingRequired) return;

    // Initialize badge count immediately when EventSource is unsupported
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Fetches from the server; state is set after the response.
    void fetchUnreadCount();

    let interval: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (interval || (typeof document !== 'undefined' && document.hidden)) return;
      interval = setInterval(() => {
        if (open) {
          void fetchNotifications();
        } else {
          void fetchUnreadCount();
        }
      }, 30_000);
    };
    const stop = () => {
      if (!interval) return;
      clearInterval(interval);
      interval = null;
    };
    start();
    const handleVisibility = () => {
      if (document.hidden) stop();
      else {
        if (open) {
          void fetchNotifications();
        } else {
          void fetchUnreadCount();
        }
        start();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [pollingRequired, open, fetchNotifications, fetchUnreadCount]);

  const markAllRead = useCallback(async () => {
    if (unreadCount === 0) return;
    setNotifications(prev =>
      prev.map(notification =>
        notification.unread ? { ...notification, unread: false } : notification
      )
    );
    setUnreadCount(0);
    try {
      const response = await fetch('/api/notifications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ markAllAsRead: true }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
    } catch (error) {
      logger.error('Error marking all as read', { component: 'TopbarNotifications', error });
      fetchNotifications();
    }
  }, [unreadCount, fetchNotifications]);

  const markAsRead = useCallback(
    async (id: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setNotifications(prev => prev.map(n => (n.id === id ? { ...n, unread: false } : n)));
      setUnreadCount(prev => Math.max(0, prev - 1));
      try {
        const response = await fetch('/api/notifications', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notificationIds: [id] }),
        });
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
      } catch (error) {
        logger.error('Error marking as read', { component: 'TopbarNotifications', error });
        fetchNotifications();
      }
    },
    [fetchNotifications]
  );

  const onNavigate = useCallback(
    (notification: Notification) => {
      const { incidentId, href } = notification;
      const isMobileContext = pathname?.startsWith('/m');
      const targetUrl = incidentId
        ? isMobileContext
          ? `/m/incidents/${incidentId}`
          : `/incidents/${incidentId}`
        : // Only same-origin application paths are followed.
          href?.startsWith('/') && !href.startsWith('//')
          ? href
          : null;
      if (!targetUrl) return;
      setOpen(false);
      router.push(targetUrl);
    },
    [pathname, router, setOpen]
  );

  const unreadNotifications = useMemo(() => notifications.filter(n => n.unread), [notifications]);
  const incidentNotifications = useMemo(
    () => notifications.filter(n => n.type === 'incident'),
    [notifications]
  );
  const scheduleNotifications = useMemo(
    () => notifications.filter(n => n.type === 'schedule'),
    [notifications]
  );

  const badgeText = unreadCount > 99 ? '99+' : String(unreadCount);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          variant="ghost"
          size={unreadCount > 0 ? 'sm' : 'icon'}
          aria-label={unreadCount > 0 ? `Notifications (${badgeText} unread)` : 'Notifications'}
          title={unreadCount > 0 ? `${badgeText} unread notifications` : 'Notifications'}
          className={cn(
            'relative h-8 rounded-lg border transition-colors cursor-pointer',
            unreadCount > 0
              ? 'w-8 min-[480px]:w-auto min-[480px]:gap-1.5 px-0 min-[480px]:px-2 border-white/[0.1] bg-white/[0.04] text-zinc-200 hover:border-white/[0.18] hover:bg-white/[0.09] hover:text-white'
              : 'w-8 border-transparent text-zinc-400 hover:border-white/[0.1] hover:bg-white/[0.08] hover:text-zinc-100'
          )}
        >
          <Bell className="h-4 w-4 shrink-0" aria-hidden="true" />
          {unreadCount > 0 && (
            <>
              <span
                aria-hidden="true"
                className="hidden min-[480px]:inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-600 px-1.5 text-[10px] font-semibold leading-none text-white tabular-nums select-none"
              >
                {badgeText}
              </span>
              <span
                aria-hidden="true"
                className="min-[480px]:hidden pointer-events-none absolute right-1 top-1 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[#09090b]"
              />
            </>
          )}
        </Button>
      </SheetTrigger>
      <SheetContent className="w-full sm:max-w-md flex flex-col p-0 bg-background text-foreground border-l border-border shadow-2xl [&>button]:z-50 [&>button]:cursor-pointer [&>button]:text-zinc-400 hover:[&>button]:text-white [&>button]:top-4 [&>button]:right-4.5 [&>button]:rounded-md [&>button]:p-1.5 hover:[&>button]:bg-white/10 [&>button]:transition-colors overflow-hidden">
        <div className="ok-inverse-surface relative px-5 pt-4 pb-3 bg-primary text-primary-foreground border-b border-zinc-800/80 shadow-2xs">
          <SheetHeader className="p-0 space-y-0 text-left">
            {/* Top row: Bell Icon + Title + Live badge. Leaves right side completely clear for X button */}
            <div className="flex items-center justify-between pr-12">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex items-center justify-center h-8 w-8 rounded-lg bg-white/10 border border-zinc-700/60 shadow-2xs shrink-0">
                  <Bell className="h-4 w-4 text-white" />
                </div>
                <div className="flex items-center gap-2 min-w-0">
                  <SheetTitle className="text-base font-bold tracking-tight text-white m-0 truncate">
                    Notifications
                  </SheetTitle>
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 text-2xs font-mono px-1.5 py-0.5 rounded-full border leading-none shrink-0',
                      isLive
                        ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
                        : 'text-zinc-400 bg-zinc-800/80 border-zinc-700/60'
                    )}
                  >
                    <span
                      className={cn(
                        'w-1.5 h-1.5 rounded-full',
                        isLive ? 'bg-emerald-400' : 'bg-zinc-500'
                      )}
                    />
                    {connectionLabel}
                  </span>
                </div>
              </div>
            </div>

            {/* Second row: Subtitle + Action Toolbar (Mark all read) - completely clear of X close button */}
            <div className="relative z-10 flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-zinc-800/50">
              <p className="text-xs text-zinc-400 truncate">Incident alerts & schedule changes</p>
              {loadError ? (
                <span className="text-[11px] text-rose-400 font-mono shrink-0">Unavailable</span>
              ) : unreadCount > 0 ? (
                <button
                  type="button"
                  className="text-[11.5px] h-6 px-2 text-zinc-300 hover:text-white bg-zinc-800/90 hover:bg-zinc-700/90 border border-zinc-700/70 rounded-md font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 shadow-2xs"
                  onClick={markAllRead}
                >
                  <CheckCheck className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Mark all read</span>
                </button>
              ) : (
                <span className="text-[11px] text-zinc-500 font-mono inline-flex items-center gap-1 shrink-0">
                  <Check className="h-3 w-3 text-emerald-400/80" />
                  All caught up
                </span>
              )}
            </div>

            <SheetDescription className="sr-only">
              Recent activity, incident alerts, and schedule changes.
            </SheetDescription>
          </SheetHeader>
        </div>

        <Tabs defaultValue="all" className="flex flex-1 flex-col overflow-hidden bg-background">
          <div className="border-b border-border bg-card px-4 py-2.5">
            <TabsList className="grid h-8 w-full grid-cols-4 rounded-lg border border-border/80 bg-muted p-0.5">
              <TabsTrigger
                value="all"
                className="py-1 text-[11px] font-semibold text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-2xs"
              >
                All
              </TabsTrigger>
              <TabsTrigger
                value="unread"
                className="gap-1 py-1 text-[11px] font-semibold text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-2xs"
              >
                Unread
                {unreadCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full border border-status-critical-border/40 bg-status-critical-soft px-1 text-[10px] font-bold tabular-nums text-status-critical">
                    {badgeText}
                  </span>
                )}
              </TabsTrigger>
              <TabsTrigger
                value="incident"
                className="py-1 text-[11px] font-semibold text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-2xs"
              >
                Incidents
              </TabsTrigger>
              <TabsTrigger
                value="schedule"
                className="py-1 text-[11px] font-semibold text-muted-foreground transition-all data-[state=active]:bg-card data-[state=active]:text-foreground data-[state=active]:shadow-2xs"
              >
                Shifts
              </TabsTrigger>
            </TabsList>
          </div>

          <div className="flex-1 overflow-y-auto bg-background">
            {loading ? (
              <TableRowsSkeleton
                rows={4}
                columns={1}
                showHeader={false}
                label="Loading notifications"
                className="rounded-none border-0 bg-transparent"
              />
            ) : (
              <>
                <TabsContent value="all" className="m-0 border-0 h-full">
                  <NotificationList
                    items={notifications}
                    error={loadError}
                    onRetry={fetchNotifications}
                    onNavigate={onNavigate}
                    onMarkAsRead={markAsRead}
                  />
                </TabsContent>
                <TabsContent value="unread" className="m-0 border-0 h-full">
                  <NotificationList
                    items={unreadNotifications}
                    error={loadError}
                    onRetry={fetchNotifications}
                    onNavigate={onNavigate}
                    onMarkAsRead={markAsRead}
                    emptyMessage="No unread notifications"
                    emptySub="You're caught up with all your alerts"
                  />
                </TabsContent>
                <TabsContent value="incident" className="m-0 border-0 h-full">
                  <NotificationList
                    items={incidentNotifications}
                    error={loadError}
                    onRetry={fetchNotifications}
                    onNavigate={onNavigate}
                    onMarkAsRead={markAsRead}
                    emptyMessage="No incident alerts"
                    emptySub="No recent incident notifications recorded"
                  />
                </TabsContent>
                <TabsContent value="schedule" className="m-0 border-0 h-full">
                  <NotificationList
                    items={scheduleNotifications}
                    error={loadError}
                    onRetry={fetchNotifications}
                    onNavigate={onNavigate}
                    onMarkAsRead={markAsRead}
                    emptyMessage="No shift updates"
                    emptySub="No recent on-call rotations or schedule changes"
                  />
                </TabsContent>
              </>
            )}
          </div>
        </Tabs>

        <div className="flex items-center justify-between gap-2 border-t border-border bg-card p-3 shadow-2xs">
          <Button
            variant="ghost"
            size="sm"
            className="h-8 flex-1 justify-start text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            onClick={() => {
              setOpen(false);
              router.push('/settings/notifications/history');
            }}
          >
            <Archive className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            History Log
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground cursor-pointer"
            onClick={() => {
              setOpen(false);
              router.push('/settings/profile?tab=notifications');
            }}
            title="Notification Preferences"
          >
            <Settings2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
            Preferences
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
