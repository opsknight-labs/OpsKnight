'use client';

import { useState } from 'react';
import { FormField, Switch } from '@/components/ui';
import StatusPageSectionCard from '@/components/status-page/StatusPageSectionCard';
import { cn } from '@/lib/utils';
import { Shield, AlertTriangle, Server, Clock, Info } from 'lucide-react';

export type PrivacySettings = {
  privacyMode: 'PUBLIC' | 'RESTRICTED' | 'PRIVATE' | 'CUSTOM';
  requireAuth: boolean;
  authProvider: string | null;
  showIncidentDetails: boolean;
  showIncidentTitles: boolean;
  showIncidentDescriptions: boolean;
  showAffectedServices: boolean;
  showIncidentTimestamps: boolean;
  showServiceMetrics: boolean;
  showServiceDescriptions: boolean;
  showServiceRegions: boolean;
  showTeamInformation: boolean;
  showCustomFields: boolean;
  showIncidentAssignees: boolean;
  showIncidentUrgency: boolean;
  showUptimeHistory: boolean;
  showRecentIncidents: boolean;
  showIncidentHistoryDetails?: boolean;
  incidentHistoryDetailDays?: number | null;
  maxIncidentsToShow: number;
  incidentHistoryDays: number;
  allowedCustomFields: string[];
  dataRetentionDays?: number | null;
};

interface StatusPagePrivacySettingsProps {
  settings: PrivacySettings;
  onChange: (settings: PrivacySettings) => void;
  customFields?: Array<{ id: string; name: string; key: string }>;
}

const PRIVACY_PRESETS = {
  PUBLIC: {
    label: 'Public',
    description: 'Show all information - recommended for transparency',
    settings: {
      showIncidentDetails: true,
      showIncidentTitles: true,
      showIncidentDescriptions: true,
      showAffectedServices: true,
      showIncidentTimestamps: true,
      showServiceMetrics: true,
      showServiceDescriptions: true,
      showServiceRegions: true,
      showTeamInformation: false,
      showCustomFields: false,
      showIncidentAssignees: false,
      showIncidentUrgency: true,
      showUptimeHistory: true,
      showRecentIncidents: true,
    },
  },
  RESTRICTED: {
    label: 'Restricted',
    description: 'Hide sensitive details but show general status information',
    settings: {
      showIncidentDetails: true,
      showIncidentTitles: true,
      showIncidentDescriptions: false,
      showAffectedServices: true,
      showIncidentTimestamps: true,
      showServiceMetrics: true,
      showServiceDescriptions: false,
      showServiceRegions: true,
      showTeamInformation: false,
      showCustomFields: false,
      showIncidentAssignees: false,
      showIncidentUrgency: true,
      showUptimeHistory: true,
      showRecentIncidents: true,
    },
  },
  PRIVATE: {
    label: 'Minimal details',
    description:
      'Minimal information - show only basic status. (To require sign-in, use Access control in General)',
    settings: {
      showIncidentDetails: false,
      showIncidentTitles: true,
      showIncidentDescriptions: false,
      showAffectedServices: true,
      showIncidentTimestamps: false,
      showServiceMetrics: true,
      showServiceDescriptions: false,
      showServiceRegions: false,
      showTeamInformation: false,
      showCustomFields: false,
      showIncidentAssignees: false,
      showIncidentUrgency: false,
      showUptimeHistory: false,
      showRecentIncidents: true,
    },
  },
  CUSTOM: {
    label: 'Custom',
    description: 'Mix and match individual settings',
    settings: {},
  },
};

export default function StatusPagePrivacySettings({
  settings,
  onChange,
}: StatusPagePrivacySettingsProps) {
  const [expandedPreset, setExpandedPreset] = useState<keyof typeof PRIVACY_PRESETS | null>(null);

  const PRESET_DETAIL_LABELS: Array<{ key: keyof PrivacySettings; label: string }> = [
    { key: 'showRecentIncidents', label: 'Recent incidents' },
    { key: 'showIncidentDetails', label: 'Timeline & progress updates' },
    { key: 'showIncidentDescriptions', label: 'Incident body description' },
    { key: 'showIncidentTimestamps', label: 'Incident timestamps' },
    { key: 'showAffectedServices', label: 'Affected services' },
    { key: 'showIncidentUrgency', label: 'Incident urgency' },
    { key: 'showServiceMetrics', label: 'Service metrics' },
    { key: 'showServiceDescriptions', label: 'Service descriptions' },
    { key: 'showServiceRegions', label: 'Service regions' },
    { key: 'showUptimeHistory', label: 'Uptime history' },
    { key: 'showTeamInformation', label: 'Team ownership' },
  ];

  const getPresetSummary = (presetKey: keyof typeof PRIVACY_PRESETS) => {
    if (presetKey === 'CUSTOM') {
      return 'Custom mix of visibility settings';
    }
    const presetEntry = new Map(Object.entries(PRIVACY_PRESETS)).get(presetKey);
    if (!presetEntry) return 'Custom mix of visibility settings';
    const presetSettings = new Map(
      Object.entries(presetEntry.settings as Partial<PrivacySettings>)
    );
    const shows: string[] = [];
    const hides: string[] = [];
    PRESET_DETAIL_LABELS.forEach(({ key, label }) => {
      const value = presetSettings.get(key);
      if (value === true) {
        shows.push(label);
      } else if (value === false) {
        hides.push(label);
      }
    });
    const showText = shows.length > 0 ? `Shows: ${shows.join(', ')}` : 'Shows: basic status only';
    const hideText = hides.length > 0 ? `Hides: ${hides.join(', ')}` : 'Hides: none';
    return `${showText}. ${hideText}.`;
  };

  const updateSetting = <K extends keyof PrivacySettings>(key: K, value: PrivacySettings[K]) => {
    const updated = { ...settings, [key]: value, privacyMode: 'CUSTOM' as const };
    onChange(updated);
  };

  const applyPreset = (preset: keyof typeof PRIVACY_PRESETS) => {
    const presetSettings = new Map(Object.entries(PRIVACY_PRESETS)).get(preset);
    if (!presetSettings) return;
    const updated: PrivacySettings = {
      ...settings,
      privacyMode: preset,
      ...presetSettings.settings,
    };
    onChange(updated);
  };

  return (
    <div className="space-y-6">
      {/* Privacy Mode Presets */}
      <StatusPageSectionCard
        title="Privacy Level"
        description="Choose a privacy preset or customize individual settings below."
        icon={<Shield className="h-4 w-4" />}
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {Object.entries(PRIVACY_PRESETS).map(([key, preset]) => {
            const selected = settings.privacyMode === key;
            const expanded = expandedPreset === key;
            const presetKey = key as keyof typeof PRIVACY_PRESETS;
            return (
              <div
                key={key}
                className={cn(
                  'flex flex-col justify-between rounded-lg border p-3.5 text-left transition-colors',
                  selected
                    ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                    : 'border-border bg-card hover:border-foreground/25 hover:bg-muted/20'
                )}
              >
                <button
                  type="button"
                  onClick={() => applyPreset(presetKey)}
                  title={getPresetSummary(presetKey)}
                  aria-pressed={selected}
                  className="text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring rounded-sm cursor-pointer"
                >
                  <div
                    className={cn(
                      'text-sm font-semibold mb-1',
                      selected ? 'text-primary' : 'text-foreground'
                    )}
                  >
                    {preset.label}
                  </div>
                  <div className="text-xs text-muted-foreground leading-relaxed">
                    {preset.description}
                  </div>
                </button>

                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setExpandedPreset(current => (current === key ? null : presetKey))
                    }
                    className="self-start rounded-md border border-border bg-background px-2 py-0.5 text-2xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground cursor-pointer"
                  >
                    {expanded ? 'Hide details' : 'View details'}
                  </button>
                  {expanded && (
                    <div className="rounded-md border border-border bg-muted/40 p-2.5 text-xs leading-relaxed text-muted-foreground">
                      {getPresetSummary(presetKey)}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </StatusPageSectionCard>

      {/* Incident Privacy Settings */}
      <StatusPageSectionCard
        title="Incident Information"
        description="Configure how much detail is exposed on incident reports and timeline updates."
        icon={<AlertTriangle className="h-4 w-4" />}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Recent Incidents</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display recent incidents list on the status page
              </p>
            </div>
            <Switch
              checked={settings.showRecentIncidents}
              onChange={checked => updateSetting('showRecentIncidents', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">
                Show Timeline & Progress Updates
              </p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Chronological investigation and resolution updates
              </p>
            </div>
            <Switch
              checked={settings.showIncidentDetails}
              onChange={checked => updateSetting('showIncidentDetails', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Incident Titles</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Incident titles (falls back to generic title if off)
              </p>
            </div>
            <Switch
              checked={settings.showIncidentTitles}
              onChange={checked => updateSetting('showIncidentTitles', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">
                Show Incident Body Description
              </p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Descriptive paragraph explaining what occurred
              </p>
            </div>
            <Switch
              checked={settings.showIncidentDescriptions}
              onChange={checked => updateSetting('showIncidentDescriptions', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Affected Services</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display which services are affected by incidents
              </p>
            </div>
            <Switch
              checked={settings.showAffectedServices}
              onChange={checked => updateSetting('showAffectedServices', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Incident Timestamps</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                When incidents occurred and were resolved
              </p>
            </div>
            <Switch
              checked={settings.showIncidentTimestamps}
              onChange={checked => updateSetting('showIncidentTimestamps', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Incident Urgency</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Urgency level (High/Medium/Low) for incidents
              </p>
            </div>
            <Switch
              checked={settings.showIncidentUrgency}
              onChange={checked => updateSetting('showIncidentUrgency', checked)}
            />
          </div>
        </div>
      </StatusPageSectionCard>

      {/* Service Information */}
      <StatusPageSectionCard
        title="Service Information"
        description="Control visibility of service descriptions, regions, metrics, and team ownership."
        icon={<Server className="h-4 w-4" />}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Service Metrics</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display uptime percentages and availability metrics
              </p>
            </div>
            <Switch
              checked={settings.showServiceMetrics}
              onChange={checked => updateSetting('showServiceMetrics', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Service Descriptions</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display service descriptions and details
              </p>
            </div>
            <Switch
              checked={settings.showServiceDescriptions}
              onChange={checked => updateSetting('showServiceDescriptions', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Service Regions</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display hosting regions for each service
              </p>
            </div>
            <Switch
              checked={settings.showServiceRegions}
              onChange={checked => updateSetting('showServiceRegions', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Uptime History</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display historical uptime charts and timelines
              </p>
            </div>
            <Switch
              checked={settings.showUptimeHistory}
              onChange={checked => updateSetting('showUptimeHistory', checked)}
            />
          </div>

          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Team Information</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Display team names and ownership badges
              </p>
            </div>
            <Switch
              checked={settings.showTeamInformation}
              onChange={checked => updateSetting('showTeamInformation', checked)}
            />
          </div>
        </div>
      </StatusPageSectionCard>

      {/* Advanced Privacy Settings */}
      <StatusPageSectionCard
        title="Advanced Privacy Settings"
        description="Incident history windows, age-based redaction, and public retention caps."
        icon={<Clock className="h-4 w-4" />}
      >
        <div className="space-y-4">
          <div className="flex items-center justify-between p-3 rounded-lg border border-border/70 bg-muted/15 hover:bg-muted/30 transition-colors">
            <div className="space-y-0.5 pr-2">
              <p className="text-xs font-semibold text-foreground">Show Incident History Details</p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                When off, older resolved incidents show limited detail (title only). Active
                incidents are never redacted.
              </p>
            </div>
            <Switch
              checked={settings.showIncidentHistoryDetails ?? true}
              onChange={checked =>
                updateSetting('showIncidentHistoryDetails' as never, checked as never)
              }
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {settings.showIncidentHistoryDetails === false && (
              <FormField
                type="input"
                label="Incident History Detail Window (days)"
                inputType="number"
                value={settings.incidentHistoryDetailDays?.toString() ?? ''}
                onChange={e =>
                  updateSetting(
                    'incidentHistoryDetailDays' as never,
                    (e.target.value ? parseInt(e.target.value) : null) as never
                  )
                }
                helperText="Resolved incidents older than this are redacted (1–365). Active incidents are never redacted."
              />
            )}
            <FormField
              type="input"
              label="Maximum Incidents to Show"
              inputType="number"
              value={settings.maxIncidentsToShow.toString()}
              onChange={e => {
                const next = Math.max(1, Math.min(100, parseInt(e.target.value) || 50));
                updateSetting('maxIncidentsToShow', next);
              }}
              helperText="Number of incidents in the public snapshot (1–100; full history is paginated)"
            />
            <FormField
              type="input"
              label="Public Incident History Window (days)"
              inputType="number"
              value={settings.incidentHistoryDays.toString()}
              onChange={e => updateSetting('incidentHistoryDays', parseInt(e.target.value) || 90)}
              helperText="Show resolved incidents from the last N days (1–365)"
            />
            <FormField
              type="input"
              label="Public History Retention Cap (days, optional)"
              inputType="number"
              value={settings.dataRetentionDays?.toString() || ''}
              onChange={e =>
                updateSetting('dataRetentionDays', e.target.value ? parseInt(e.target.value) : null)
              }
              helperText="Limits how far back the public Status Page and status APIs expose incident history. Internal incident records are not deleted."
            />
          </div>
        </div>
      </StatusPageSectionCard>

      {/* Privacy Summary */}
      <StatusPageSectionCard
        title="Privacy Summary"
        description="Overview of the active privacy mode and public projection scope."
        icon={<Info className="h-4 w-4" />}
      >
        <div className="p-4 bg-muted/40 rounded-lg border border-border/50 space-y-1">
          <div className="text-sm font-medium text-foreground">
            Current privacy mode:{' '}
            <span className="font-semibold text-primary">
              {settings.privacyMode === 'PUBLIC'
                ? 'Public'
                : settings.privacyMode === 'RESTRICTED'
                  ? 'Restricted'
                  : settings.privacyMode === 'PRIVATE'
                    ? 'Private'
                    : 'Custom'}
            </span>
          </div>
          <div className="text-xs text-muted-foreground">
            These settings control what information is visible on your public status page. Changes
            take effect immediately after saving.
          </div>
        </div>
      </StatusPageSectionCard>
    </div>
  );
}
