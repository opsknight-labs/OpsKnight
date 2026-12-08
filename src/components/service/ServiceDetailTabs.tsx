'use client';

import React, { type ReactNode } from 'react';
import DetailTabs, { DetailTabContent } from '@/components/ui/DetailTabs';
import {
  Flame,
  LayoutDashboard,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Workflow,
  Wrench,
} from 'lucide-react';

export type ServiceDetailTab =
  | 'overview'
  | 'incidents'
  | 'runbooks'
  | 'automation'
  | 'intelligence'
  | 'maintenance'
  | 'settings';

export type ServiceDetailTabsProps = {
  defaultTab?: string;
  activeIncidentCount: number;
  runbooksCount?: number;
  /** Rendered only while Overview is the tab being viewed. */
  overviewContent: ReactNode;
  incidentsContent: ReactNode;
  /** Service runbooks bound to this service (`?tab=runbooks`). */
  runbooksContent: ReactNode;
  /** Event-driven automation rules workspace (`?tab=automation`). */
  showAutomationTab?: boolean;
  automationContent?: ReactNode;
  automationBadge?: ReactNode;
  maintenanceContent: ReactNode;
  maintenanceActive?: boolean;
  /** Escalation, response policy, notifications, integrations and the rest live here, one section at a time. */
  settingsContent: ReactNode;
  /** Shown on the Settings tab, e.g. how many setup steps are still open. */
  settingsBadge?: number | string;
  /** Offers the Intelligence tab. The page passes its content only while the tab is selected. */
  showIntelligenceTab?: boolean;
  intelligenceContent?: ReactNode;
  actions?: ReactNode;
};

/** Operate the service from dedicated top-level tabs; everything that configures it sits behind Settings. */
export default function ServiceDetailTabs({
  defaultTab = 'overview',
  activeIncidentCount,
  runbooksCount,
  overviewContent,
  incidentsContent,
  runbooksContent,
  showAutomationTab = false,
  automationContent,
  automationBadge,
  maintenanceContent,
  maintenanceActive,
  settingsContent,
  settingsBadge,
  showIntelligenceTab = false,
  intelligenceContent,
  actions,
}: ServiceDetailTabsProps) {
  const tabItems = [
    { id: 'overview', label: 'Overview', icon: <LayoutDashboard className="h-4 w-4" /> },
    {
      id: 'incidents',
      label: 'Incidents',
      icon: <Flame className="h-4 w-4" />,
      count: activeIncidentCount > 0 ? `${activeIncidentCount} active` : undefined,
      countTone: 'critical' as const,
    },
    {
      id: 'runbooks',
      label: 'Runbooks',
      icon: <Workflow className="h-4 w-4" />,
      count: runbooksCount,
    },
    ...(showAutomationTab
      ? [
          {
            id: 'automation',
            label: 'Automation',
            icon: <SlidersHorizontal className="h-4 w-4" />,
            badge: automationBadge,
          },
        ]
      : []),
    ...(showIntelligenceTab
      ? [{ id: 'intelligence', label: 'Intelligence', icon: <Sparkles className="h-4 w-4" /> }]
      : []),
    {
      id: 'maintenance',
      label: 'Maintenance',
      icon: <Wrench className="h-4 w-4" />,
      count: maintenanceActive ? 'Active' : undefined,
    },
    {
      id: 'settings',
      label: 'Settings',
      icon: <Settings className="h-4 w-4" />,
      count: settingsBadge,
      countTone: 'attention' as const,
    },
  ];

  return (
    <DetailTabs
      layout="grid"
      tabs={tabItems}
      defaultTab={defaultTab}
      activeTab={defaultTab}
      navigationMode="server"
      actions={actions}
      className="space-y-6"
    >
      <DetailTabContent value="overview" className="mt-0">
        {overviewContent}
      </DetailTabContent>
      <DetailTabContent value="incidents" className="mt-0 space-y-6">
        {incidentsContent}
      </DetailTabContent>
      <DetailTabContent value="runbooks" className="mt-0 space-y-6">
        {runbooksContent}
      </DetailTabContent>
      {showAutomationTab && (
        <DetailTabContent value="automation" className="mt-0 space-y-6">
          {automationContent}
        </DetailTabContent>
      )}
      {showIntelligenceTab && (
        <DetailTabContent value="intelligence" className="mt-0 space-y-6">
          {intelligenceContent}
        </DetailTabContent>
      )}
      <DetailTabContent value="maintenance" className="mt-0 space-y-6">
        {maintenanceContent}
      </DetailTabContent>
      <DetailTabContent value="settings" className="mt-0 space-y-6">
        {settingsContent}
      </DetailTabContent>
    </DetailTabs>
  );
}
