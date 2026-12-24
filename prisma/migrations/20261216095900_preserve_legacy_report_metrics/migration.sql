-- Capture original units and filters before 20261216100000 translates the keys.
-- Dashboards already migrated on development builds require their original backup.
CREATE TABLE "DashboardMigrationSnapshot" (
  "dashboardId" TEXT PRIMARY KEY REFERENCES "Dashboard"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "original" JSONB NOT NULL
);
INSERT INTO "DashboardMigrationSnapshot" ("dashboardId", original)
SELECT d.id, jsonb_build_object('config', d.config, 'layout', d.layout,
  'widgets', jsonb_agg(to_jsonb(w) ORDER BY w.id))
FROM "Dashboard" d JOIN "DashboardWidget" w ON w."dashboardId" = d.id
WHERE (d.config->>'metricsVersion') IS DISTINCT FROM '2'
GROUP BY d.id;

UPDATE "DashboardWidget" w SET
  "metricKey" = 'note', "widgetType" = 'note',
  config = jsonb_build_object('text', 'Choose a replacement for legacy metric ' || w."metricKey" ||
    '. No equivalent metric is available.'),
  title = 'Metric needs review'
FROM "Dashboard" d
WHERE w."dashboardId" = d.id AND (d.config->>'metricsVersion') IS DISTINCT FROM '2'
  AND w."metricKey" IN ('unassignedActive', 'mttd', 'ackBreaches', 'resolveBreaches', 'ackRate', 'resolveRate', 'highUrgencyRate', 'coverageGapDays', 'coveragePercent', 'mtbfMs', 'statusMix', 'activeIncidentSummaries', 'currentShifts', 'totalAlerts', 'onCallCoverage');
