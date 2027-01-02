import prisma from '@/lib/prisma';
import OperationalStatus from '@/components/OperationalStatus';
import SquireMount from '@/components/squire/SquireMount';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { forcedSignOutUrl } from '@/lib/app-routes';

import Sidebar from '@/components/Sidebar';
import DatabaseOffline from '@/components/DatabaseOffline';
import TopbarUserMenu from '@/components/TopbarUserMenu';
import SidebarSearch from '@/components/SidebarSearch';
import QuickActions from '@/components/QuickActions';
import TopbarNotifications from '@/components/TopbarNotifications';
import AttentionBadge from '@/components/intelligence/overview/AttentionBadge';
import GlobalKeyboardHandlerWrapper from '@/components/GlobalKeyboardHandlerWrapper';
import AppErrorBoundary from './error-boundary';
import SkipLinks from '@/components/SkipLinks';
import LegalSourceNotice from '@/components/LegalSourceNotice';
import { TimezoneProvider } from '@/contexts/TimezoneContext';
import { SIDEBAR_COLLAPSED_COOKIE, SidebarProvider } from '@/contexts/SidebarContext';
import { cookies } from 'next/headers';
import { UserAvatarProvider } from '@/contexts/UserAvatarContext';
import { logger } from '@/lib/logger';
import SessionTimeoutWarning from '@/components/auth/SessionTimeoutWarning';
import { CAPABILITIES, hasCapability, isAppRole } from '@/lib/authorization';
import { IncidentCreationModalProvider } from '@/contexts/IncidentCreationModalContext';
import CreateIncidentModal from '@/components/incident/CreateIncidentModal';
import BrandLockup from '@/components/layout/BrandLockup';
import SidebarTrigger from '@/components/layout/SidebarTrigger';
import AppHeader from '@/components/layout/AppHeader';
import AppHeaderBrandSlot from '@/components/layout/AppHeaderBrandSlot';
import { RouteAwareRealtimeProvider } from '@/hooks/useRealtime';
import { IncidentAlertProvider } from '@/contexts/IncidentAlertContext';
import GlobalIncidentBanner from '@/components/layout/GlobalIncidentBanner';
import ContentScrollReset from '@/components/layout/ContentScrollReset';
import { getAppShellContext, type AppShellContext } from '@/lib/app-shell-context';
import { getRequestActorContext } from '@/lib/request-actor-context';
import AuthenticatedClientProviders from '@/components/auth/AuthenticatedClientProviders';
import { AccessProvider } from '@/components/access/AccessProvider';
import ElevatedAccessBanner from '@/components/access/ElevatedAccessBanner';
import { BreadcrumbLabelProvider } from '@/components/navigation/BreadcrumbLabelContext';
import { currentLoginRedirectUrl, currentRequestUrl, getAccessSnapshot } from '@/lib/access/server';
import AccountThemeSync from '@/components/theme/AccountThemeSync';
import StatusBar from '@/components/layout/StatusBar';
import { getStatusBarData } from '@/lib/status-bar-data';

const isNextRedirectError = (error: unknown) => {
  if (!error || typeof error !== 'object') return false;
  const digest = (error as { digest?: unknown }).digest;
  return typeof digest === 'string' && digest.startsWith('NEXT_REDIRECT');
};

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // A transient database failure here must show DatabaseOffline, not replace the document.
  let requestContext: Awaited<ReturnType<typeof getRequestActorContext>>;
  try {
    requestContext = await getRequestActorContext();
  } catch (error) {
    if (isNextRedirectError(error)) throw error;
    logger.error('[App Layout] Failed to resolve the request actor', {
      component: 'layout',
      error,
    });
    return (
      <DatabaseOffline errorMessage={error instanceof Error ? error.message : String(error)} />
    );
  }

  if (!requestContext) {
    logger.warn('[App Layout] No authenticated actor context', { component: 'layout' });
    let userCount = 0;
    let userCountError: unknown = null;
    try {
      userCount = await prisma.user.count();
    } catch (error) {
      if (!isNextRedirectError(error)) {
        logger.error('[App Layout] Failed to check user count', { component: 'layout', error });
        userCountError = error;
      }
    }
    if (userCountError) {
      return (
        <DatabaseOffline
          errorMessage={
            userCountError instanceof Error ? userCountError.message : String(userCountError)
          }
        />
      );
    }
    if (userCount === 0) redirect('/setup');
    redirect(await currentLoginRedirectUrl({ surface: 'desktop', error: 'SessionExpired' }));
  }

  // Started alongside the shell read so auth, status bar, and cookie reads run in parallel.
  const statusBarPromise = getStatusBarData(requestContext.actor);
  const accessAndStatusPromise = Promise.all([getAccessSnapshot(), statusBarPromise]).catch(
    async error => {
      if (isNextRedirectError(error)) throw error;
      logger.error('[App Layout] Failed to load the access snapshot', {
        component: 'layout',
        error,
      });
      return [null, await statusBarPromise] as const;
    }
  );
  const shellPromise = getAppShellContext(requestContext).then(
    value => ({ ok: true as const, value }),
    error => {
      if (isNextRedirectError(error)) throw error;
      logger.error('[App Layout] Failed to load shell context', { component: 'layout', error });
      return { ok: false as const, error };
    }
  );

  const [shellOutcome, [access, statusBar], cookieStore] = await Promise.all([
    shellPromise,
    accessAndStatusPromise,
    cookies(),
  ]);
  if (!shellOutcome.ok) {
    return (
      <DatabaseOffline
        errorMessage={
          shellOutcome.error instanceof Error
            ? shellOutcome.error.message
            : String(shellOutcome.error)
        }
      />
    );
  }
  const shell = shellOutcome.value;
  if (!shell) {
    const callbackUrl = await currentRequestUrl('/');
    redirect(
      forcedSignOutUrl('desktop', {
        error: 'SessionExpired',
        ...(callbackUrl !== '/' ? { callbackUrl } : {}),
      })
    );
  }
  const activeShell: AppShellContext = shell;

  const userName = activeShell.user.name;
  const userEmail = activeShell.user.email;
  const userRole = activeShell.user.role;
  const userAvatar = activeShell.user.avatarUrl;
  const userGender = activeShell.user.gender;
  const userId = activeShell.user.id;
  const userTimeZone = activeShell.user.timeZone || 'UTC';
  const sidebarCookie = cookieStore.get(SIDEBAR_COLLAPSED_COOKIE)?.value;
  const canCreate = access
    ? access.capabilities.includes(CAPABILITIES.OPERATIONS_MANAGE)
    : isAppRole(userRole) && hasCapability(userRole, CAPABILITIES.OPERATIONS_MANAGE);

  return (
    <AuthenticatedClientProviders initialSession={requestContext.session}>
      <AccountThemeSync preference={activeShell.user.themePreference} />
      <AccessProvider snapshot={access}>
        <AppErrorBoundary>
          <TimezoneProvider initialTimeZone={userTimeZone}>
            <UserAvatarProvider
              currentUserId={userId}
              currentUserAvatar={userAvatar}
              currentUserGender={userGender}
              currentUserName={userName}
            >
              <SidebarProvider
                initialCollapsed={sidebarCookie === undefined ? undefined : sidebarCookie === '1'}
              >
                <BreadcrumbLabelProvider>
                  <IncidentCreationModalProvider>
                    <RouteAwareRealtimeProvider>
                      <IncidentAlertProvider>
                        <GlobalKeyboardHandlerWrapper />
                        <SkipLinks />
                        <div className="app-shell flex min-h-screen flex-col">
                          <AppHeader>
                            <AppHeaderBrandSlot>
                              <BrandLockup variant="header" className="shrink-0" />
                              <SidebarTrigger className="shrink-0" />
                            </AppHeaderBrandSlot>
                            <div className="flex min-w-0 flex-1 items-center gap-1.5 pl-1.5 sm:gap-2 sm:pl-3 min-[769px]:gap-3 min-[769px]:pl-4">
                              <div className="hidden min-w-0 shrink-0 sm:flex sm:items-center">
                                <OperationalStatus
                                  tone={activeShell.systemStatus}
                                  label={activeShell.statusLabel}
                                  detail={activeShell.statusDetail}
                                  criticalCount={activeShell.incidentCounts.high}
                                  mediumCount={activeShell.incidentCounts.medium}
                                  lowCount={activeShell.incidentCounts.low}
                                  scoped={activeShell.accessContext.mode === 'SCOPED'}
                                  countsUnavailable={
                                    activeShell.incidentCountsUnavailable === true &&
                                    activeShell.accessContextUnavailable !== true
                                  }
                                />
                              </div>
                              {/* 769px, not md (768px): the shell CSS and SidebarContext treat 768px as drawer mode. */}
                              <div className="ml-auto flex min-w-0 items-center justify-end min-[769px]:ml-0 min-[769px]:flex-1 min-[769px]:justify-center">
                                <SidebarSearch />
                              </div>
                              <div className="flex shrink-0 items-center gap-1 sm:gap-1.5 min-[769px]:gap-2">
                                <Suspense fallback={null}>
                                  <AttentionBadge actor={requestContext.actor} />
                                </Suspense>
                                <TopbarNotifications />
                                <QuickActions canCreate={canCreate} />
                                <TopbarUserMenu
                                  name={userName}
                                  email={userEmail}
                                  role={userRole}
                                  avatarUrl={userAvatar}
                                  gender={userGender}
                                  userId={userId}
                                  legalNotice={<LegalSourceNotice />}
                                />
                              </div>
                            </div>
                          </AppHeader>
                          {/* A docked assistant sets --squire-dock-width; the content row makes room for it. */}
                          <div className="relative flex min-h-0 flex-1 pt-14 lg:pr-(--squire-dock-width,0px)">
                            <Sidebar
                              userName={userName}
                              userEmail={userEmail}
                              userRole={userRole}
                              userAvatar={userAvatar}
                              userGender={userGender}
                              userId={userId}
                              initialActiveCount={
                                activeShell.incidentCountsUnavailable
                                  ? undefined
                                  : activeShell.incidentCounts.active
                              }
                              initialStatusPages={activeShell.statusPages}
                              initialIsStatusPageAdmin={activeShell.isStatusPageAdmin}
                            />
                            <div className="content-shell flex-1">
                              <ContentScrollReset />
                              <ElevatedAccessBanner />
                              <GlobalIncidentBanner />
                              <main
                                id="main-content"
                                tabIndex={-1}
                                className="page-shell pb-20 sm:pb-16 focus:outline-hidden"
                              >
                                {children}
                              </main>
                            </div>
                          </div>
                          {userRole !== 'STAKEHOLDER' && (
                            <StatusBar
                              shifts={statusBar.shifts}
                              counts={statusBar.counts}
                              health={statusBar.health}
                              renderedAt={statusBar.renderedAt}
                            />
                          )}
                        </div>
                        <CreateIncidentModal />
                        <Suspense fallback={null}>
                          <SquireMount
                            shifts={statusBar.shifts}
                            counts={statusBar.counts}
                            health={statusBar.health}
                            userName={userName}
                          />
                        </Suspense>
                      </IncidentAlertProvider>
                    </RouteAwareRealtimeProvider>
                  </IncidentCreationModalProvider>
                </BreadcrumbLabelProvider>
              </SidebarProvider>
            </UserAvatarProvider>
          </TimezoneProvider>
          <SessionTimeoutWarning warningMinutes={5} />
        </AppErrorBoundary>
      </AccessProvider>
    </AuthenticatedClientProviders>
  );
}
