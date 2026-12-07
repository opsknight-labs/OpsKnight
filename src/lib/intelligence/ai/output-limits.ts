/**
 * The one place that says how long each AI feature's answer may be. Callers pass `outputTokensFor(feature)`
 * instead of a literal; an architecture test rejects numeric `maxOutputTokens` anywhere else. The gateway
 * still clamps plain answers to the administrator's answer-length setting.
 */
export const AI_OUTPUT_TOKENS = {
  'incident.summary': 1_024,
  // A postmortem draft fills many fields; a summary is short.
  'postmortem.draft': 4_096,
  'handoff.narrative': 200,
  // A few sentences for a stakeholder update.
  'stakeholder.nudge': 250,
  'squire.context-summary': 400,
  'squire.classify': 64,
  // Room for up to eight calls: at 600 a long step was cut mid-JSON and the investigation stopped early.
  'squire.plan': 1_200,
  // A maximal valid diagnosis (summary, six hypotheses, six next checks); at 1,200 a thorough answer was cut
  // mid-JSON, failed to parse, and the run fell back to the one-call brief.
  'squire.diagnose': 3_500,
  // The one-call auto-investigation summary: a headline, up to four hypotheses and next checks.
  'squire.auto-summary': 1_800,
  // One plain-language sentence or two for each insight of one scope, in a single call.
  'insights.phrasing': 900,
  // Two sentences under an analytics card.
  'analytics.metric-change': 120,
  // Two sentences per team in the weekly digest.
  'digest.team-brief': 120,
  // On demand only: a few sentences on why a runbook step failed.
  'runbooks.failure-explain': 300,
  // One analytics filter object; a handful of short fields.
  'analytics.query': 120,
  // One paragraph on the reports page from the weekly digest facts.
  'reports.narrative': 220,
  // A dashboard draft: title, period and up to 16 widget picks.
  'reports.dashboard': 600,
  // "Summarise this dashboard": one short paragraph from the dashboard's own numbers.
  'reports.dashboard-summary': 220,
  // The AI summary at the top of a scheduled report email.
  'reports.schedule-summary': 220,
  // A service's health brief: three sentences and one next step.
  'service.health-brief': 220,
  // A business service's "why this status" paragraph for stakeholders.
  'business-service.status-narrative': 200,
  // A few sentences on which history-based targets to adopt first.
  'service.tuning': 220,
  // A few sentences on which services to add to a business service, and why.
  'business-service.modelling': 220,
  // A stakeholder update draft: two to four sentences, put in the editable message box.
  'business-service.stakeholder-draft': 250,
  // "What drove this period" on the business impact report: one short paragraph.
  'business-service.period-review': 260,
  // "Explain this …" helpers on schedules, policies, integrations, postmortems, alerts and teams.
  'schedules.explain': 220,
  'policies.explain': 220,
  'teams.explain': 220,
  'integrations.explain': 220,
  'postmortems.themes': 220,
  'alerts.noise-explain': 220,
  // An announcement, maintenance notice, or starter runbook drafted from a short description.
  'status-pages.announcement-draft': 400,
  'runbooks.draft-steps': 450,
  // Compact responder resolution note, action-item prioritization, and deploy risk summaries.
  'incidents.resolution-draft': 180,
  'action-items.prioritize': 220,
  'changes.risk-explain': 220,
} as const;

export type AiFeature = keyof typeof AI_OUTPUT_TOKENS;

// eslint-disable-next-line security/detect-object-injection -- feature is a key of the closed table above
export const outputTokensFor = (feature: AiFeature): number => AI_OUTPUT_TOKENS[feature];
