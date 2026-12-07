/**
 * Zod Schemas for Integration Payloads
 *
 * Provides runtime validation for all webhook payloads.
 * Ensures data integrity before processing.
 */

import { z } from 'zod/v3';

// ============================================
// Common Types
// ============================================

export const SeveritySchema = z.enum(['critical', 'error', 'warning', 'info']);

export const EventActionSchema = z.enum(['trigger', 'resolve', 'acknowledge']);

export const StandardEventSchema = z.object({
  event_action: EventActionSchema,
  dedup_key: z.string().min(1),
  payload: z.object({
    summary: z.string().min(1),
    source: z.string().min(1),
    severity: SeveritySchema,
    custom_details: z.unknown().optional(),
  }),
});

export type StandardEvent = z.infer<typeof StandardEventSchema>;

// ============================================
// AWS CloudWatch
// ============================================

export const CloudWatchAlarmSchema = z.object({
  AlarmName: z.string(),
  AlarmDescription: z.string().nullable().optional(),
  AWSAccountId: z.string().nullable().optional(),
  NewStateValue: z.enum(['OK', 'ALARM', 'INSUFFICIENT_DATA']),
  NewStateReason: z.string().nullable().optional(),
  StateChangeTime: z.string(),
  Region: z.string().optional(),
  Trigger: z
    .object({
      MetricName: z.string().optional(),
      Namespace: z.string().optional(),
      Statistic: z.string().optional(),
      Threshold: z.number().optional(),
      // SNS sends dimensions as [{ value, name }]; without them the alarm's metric cannot be read back.
      Dimensions: z
        .array(z.object({ name: z.string(), value: z.string() }))
        .max(30)
        .optional(),
      Period: z.number().optional(),
      EvaluationPeriods: z.number().optional(),
      ComparisonOperator: z.string().optional(),
      Unit: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});

// SNS wrapper for CloudWatch
export const SNSNotificationSchema = z
  .object({
    Type: z.enum(['Notification', 'SubscriptionConfirmation', 'UnsubscribeConfirmation']),
    Message: z.string().min(1),
    MessageId: z.string().min(1),
    TopicArn: z.string().startsWith('arn:'),
    Timestamp: z.string().datetime(),
    SignatureVersion: z.enum(['1', '2']),
    Signature: z.string().min(1),
    SigningCertURL: z.string().url(),
    Subject: z.string().optional(),
    SubscribeURL: z.string().url().optional(),
    Token: z.string().optional(),
  })
  .superRefine((value, ctx) => {
    if (value.Type !== 'Notification' && (!value.SubscribeURL || !value.Token)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'Confirmation messages require SubscribeURL and Token',
      });
    }
  });

export type CloudWatchAlarmMessage = z.infer<typeof CloudWatchAlarmSchema>;

// ============================================
// Azure Monitor
// ============================================

export const AzureAlertSchema = z
  .object({
    schemaId: z.string().optional(),
    data: z
      .object({
        essentials: z
          .object({
            alertId: z.string().optional(),
            alertRule: z.string().optional(),
            alertTargetIDs: z.array(z.string()).optional(),
            severity: z.string().optional(),
            signalType: z.string().optional(),
            monitorCondition: z.string().optional(),
            monitorService: z.string().optional(),
            firedDateTime: z.string().optional(),
            resolvedDateTime: z.string().optional(),
            description: z.string().optional(),
          })
          .optional(),
        alertContext: z.unknown().optional(),
        context: z
          .object({
            id: z.string().optional(),
            name: z.string().optional(),
            description: z.string().optional(),
            conditionType: z.string().optional(),
            condition: z
              .object({
                windowSize: z.string().optional(),
                allOf: z
                  .array(
                    z.object({
                      metricName: z.string().optional(),
                      threshold: z.number().optional(),
                    })
                  )
                  .optional(),
              })
              .optional(),
          })
          .optional(),
        properties: z.unknown().optional(),
      })
      .optional(),
  })
  // Without an alert id every malformed delivery would fold into one 'azure-unknown' incident.
  .refine(value => Boolean(value.data?.essentials?.alertId || value.data?.context?.id), {
    message: 'Azure alert must include data.essentials.alertId',
    path: ['data', 'essentials', 'alertId'],
  });

export type AzureAlertData = z.infer<typeof AzureAlertSchema>;

// ============================================
// Datadog
// ============================================

export const DatadogSingleEventSchema = z.object({
  event_type: z.string().optional(),
  title: z.string().optional(),
  text: z.string().optional(),
  alert_type: z.enum(['error', 'warning', 'info', 'success']).optional(),
  // Custom webhook templates often quote $DATE and $TAGS, sending a numeric string and "a:b,c:d".
  date_happened: z.coerce.number().finite().optional(),
  tags: z
    .preprocess(
      value =>
        typeof value === 'string'
          ? value
              .split(',')
              .map(tag => tag.trim())
              .filter(Boolean)
          : value,
      z.array(z.string())
    )
    .optional(),
  host: z.string().optional(),
  aggregation_key: z.string().optional(),
  source_type_name: z.string().optional(),
  alert: z
    .object({
      id: z.string().optional(),
      title: z.string().optional(),
      message: z.string().optional(),
      status: z.string().optional(),
      severity: z.string().optional(),
    })
    .optional(),
  monitor: z
    .object({
      id: z.number().optional(),
      name: z.string().optional(),
      status: z.string().optional(),
      message: z.string().optional(),
    })
    .optional(),
});

export const DatadogEventSchema = z.union([
  DatadogSingleEventSchema,
  z.array(DatadogSingleEventSchema),
]);

export type DatadogSingleEvent = z.infer<typeof DatadogSingleEventSchema>;
export type DatadogEvent = z.infer<typeof DatadogEventSchema>;

// ============================================
// GitHub / GitLab
// ============================================

export const GitHubEventSchema = z.object({
  action: z.string().optional(),
  repository: z
    .object({
      name: z.string(),
      full_name: z.string(),
      html_url: z.string(),
    })
    .optional(),
  workflow_run: z
    .object({
      id: z.number(),
      name: z.string(),
      head_branch: z.string().optional(),
      status: z.enum(['queued', 'in_progress', 'completed', 'requested']),
      conclusion: z
        .enum([
          'success',
          'failure',
          'neutral',
          'cancelled',
          'timed_out',
          'action_required',
          'stale',
          'skipped',
        ])
        .nullable()
        .optional(),
      html_url: z.string(),
    })
    .optional(),
  check_run: z
    .object({
      id: z.number(),
      name: z.string(),
      check_suite: z
        .object({ head_branch: z.string().nullable().optional() })
        .passthrough()
        .optional(),
      status: z.enum(['queued', 'in_progress', 'completed']),
      conclusion: z
        .enum([
          'success',
          'failure',
          'neutral',
          'cancelled',
          'timed_out',
          'action_required',
          'stale',
          'skipped',
        ])
        .nullable()
        .optional(),
      html_url: z.string(),
    })
    .optional(),
  workflow_job: z
    .object({
      id: z.number(),
      run_id: z.number().optional(),
      name: z.string(),
      head_branch: z.string().optional(),
      status: z.enum(['queued', 'in_progress', 'completed', 'waiting']),
      conclusion: z
        .enum([
          'success',
          'failure',
          'neutral',
          'cancelled',
          'timed_out',
          'action_required',
          'stale',
          'skipped',
        ])
        .nullable()
        .optional(),
      html_url: z.string().optional(),
    })
    .optional(),
  // `deployment` events carry no state; deployment_status events put it on
  // deployment_status (error, failure, inactive, in_progress, queued, pending, success).
  deployment: z
    .object({
      id: z.number(),
      environment: z.string(),
      state: z.string().optional(),
    })
    .passthrough()
    .optional(),
  deployment_status: z.object({ state: z.string() }).passthrough().optional(),
  // GitLab format
  object_kind: z.string().optional(),
  project: z
    .object({
      name: z.string(),
      path_with_namespace: z.string(),
      web_url: z.string(),
    })
    .optional(),
  build_status: z.string().optional(),
  status: z.string().optional(),
  ref: z.string().optional(),
  commit: z
    .object({
      message: z.string(),
    })
    .optional(),
});

export type GitHubEvent = z.infer<typeof GitHubEventSchema>;

// ============================================
// Grafana
// ============================================

export const GrafanaAlertSchema = z.object({
  title: z.string().optional(),
  message: z.string().optional(),
  state: z.enum(['alerting', 'ok', 'no_data', 'pending', 'paused']).optional(),
  ruleId: z.number().optional(),
  ruleName: z.string().optional(),
  ruleUrl: z.string().optional(),
  evalMatches: z
    .array(
      z.object({
        metric: z.string(),
        value: z.number(),
        tags: z.record(z.string()).optional(),
      })
    )
    .optional(),
  tags: z.record(z.string()).optional(),
  dashboardId: z.number().optional(),
  panelId: z.number().optional(),
  orgId: z.number().optional(),
  // Alertmanager format
  alerts: z
    .array(
      z.object({
        status: z.string(),
        labels: z.record(z.string()),
        annotations: z.record(z.string()).optional(),
        startsAt: z.string(),
        endsAt: z.string().optional(),
        fingerprint: z.string().optional(),
      })
    )
    .optional(),
  status: z.string().optional(),
  groupLabels: z.record(z.string()).optional(),
  commonLabels: z.record(z.string()).optional(),
  commonAnnotations: z.record(z.string()).optional(),
});

export type GrafanaAlert = z.infer<typeof GrafanaAlertSchema>;

// ============================================
// Prometheus Alertmanager
// ============================================

export const PrometheusAlertSchema = z.object({
  version: z.string().optional(),
  groupKey: z.string().optional(),
  status: z.enum(['firing', 'resolved']),
  receiver: z.string().optional(),
  groupLabels: z.record(z.string()).optional(),
  commonLabels: z.record(z.string()).optional(),
  commonAnnotations: z.record(z.string()).optional(),
  externalURL: z.string().optional(),
  alerts: z
    .array(
      z.object({
        status: z.enum(['firing', 'resolved']),
        labels: z.record(z.string()),
        annotations: z.record(z.string()).optional(),
        startsAt: z.string().optional(),
        endsAt: z.string().optional(),
        generatorURL: z.string().optional(),
        fingerprint: z.string().optional(),
      })
    )
    .min(1),
});

export type PrometheusAlert = z.infer<typeof PrometheusAlertSchema>;

// ============================================
// New Relic
// ============================================

export const NewRelicEventSchema = z
  .object({
    account_id: z.number().optional(),
    account_name: z.string().optional(),
    event_type: z.string().optional(),
    incident: z
      .object({
        id: z.string(),
        title: z.string(),
        state: z.string().optional(),
        severity: z.string().optional(),
        created_at: z.string().optional(),
        updated_at: z.string().optional(),
        condition_name: z.string().optional(),
        condition_id: z.number().optional(),
        policy_name: z.string().optional(),
        policy_id: z.number().optional(),
      })
      .optional(),
    alert: z
      .object({
        id: z.string(),
        alert_policy_name: z.string(),
        alert_condition_name: z.string(),
        severity: z.string(),
        timestamp: z.number(),
        state: z.string().optional(),
        message: z.string().optional(),
      })
      .optional(),
    alertType: z.string().optional(),
    alertSeverity: z.string().optional(),
    alertTitle: z.string().optional(),
    alertMessage: z.string().optional(),
    alertTimestamp: z.number().optional(),
  })
  // Workflow ({issueId, state, title, priority}) and legacy channel ({incident_id, current_state})
  // payloads carry their own keys; keep them for the transformer.
  .passthrough();

export type NewRelicEvent = z.infer<typeof NewRelicEventSchema>;

// ============================================
// Sentry
// ============================================

export const SentryEventSchema = z
  .object({
    action: z.string().optional(),
    issue: z
      .object({
        id: z.union([z.string(), z.number()]).optional(),
        shortId: z.string().nullable().optional(),
        title: z.string().optional(),
        culprit: z.string().nullable().optional(),
        level: z.string().optional(),
        status: z.string().optional(),
        assignedTo: z
          .object({
            name: z.string().optional(),
            email: z.string().optional(),
          })
          .passthrough()
          .nullable()
          .optional(),
        metadata: z
          .object({
            type: z.string().optional(),
            value: z.string().optional(),
          })
          .passthrough()
          .nullable()
          .optional(),
        permalink: z.string().nullable().optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    event: z
      .object({
        event_id: z.string().optional(),
        issue_id: z.union([z.string(), z.number()]).optional(),
        group_id: z.union([z.string(), z.number()]).optional(),
        fingerprint: z.array(z.string()).optional(),
        title: z.string().optional(),
        message: z.string().optional(),
        level: z.string().optional(),
        timestamp: z.union([z.number(), z.string()]).optional(),
        platform: z.string().optional(),
        // Legacy plugin sends tags as [key, value] pairs.
        tags: z.union([z.record(z.string()), z.array(z.array(z.string()))]).optional(),
        contexts: z.record(z.unknown()).optional(),
      })
      .passthrough()
      .nullable()
      .optional(),
    // Integration-platform webhooks wrap the resource in data (issue, event or metric_alert).
    data: z.record(z.unknown()).nullable().optional(),
    // Legacy plugin sends the project slug as a string.
    project: z
      .union([
        z.string(),
        z
          .object({
            name: z.string().optional(),
            slug: z.string().optional(),
          })
          .passthrough(),
      ])
      .nullable()
      .optional(),
  })
  .passthrough();

export type SentryEvent = z.infer<typeof SentryEventSchema>;

// ============================================
// Google Cloud Monitoring (Pub/Sub)
// ============================================

export const GoogleCloudMonitoringSchema = z
  .object({
    incident: z
      .object({
        incident_id: z.string().optional(),
        state: z.string().optional(),
        summary: z.string().optional(),
        policy_name: z.string().optional(),
        severity: z.string().optional(),
        resource: z
          .object({
            type: z.string().optional(),
            display_name: z.string().optional(),
            labels: z.record(z.string()).optional(),
          })
          .optional(),
        condition: z
          .object({
            name: z.string().optional(),
          })
          .optional(),
        started_at: z.string().optional(),
        ended_at: z.string().optional(),
      })
      .optional(),
    summary: z.string().optional(),
    state: z.string().optional(),
    severity: z.string().optional(),
  })
  .passthrough()
  // An empty or undecodable body would otherwise become one bogus 'GCP Monitoring Alert' incident.
  .refine(value => Boolean(value.incident || value.summary || value.policy_name), {
    message: 'Expected a Cloud Monitoring incident payload',
    path: ['incident'],
  });

export type GoogleCloudMonitoringEvent = z.infer<typeof GoogleCloudMonitoringSchema>;

// ============================================
// Splunk On-Call
// ============================================

export const SplunkOnCallSchema = z
  .object({
    message_type: z.string().optional(),
    entity_id: z.string().optional(),
    entity_display_name: z.string().optional(),
    state_message: z.string().optional(),
    incident_id: z.union([z.string(), z.number()]).optional(),
    state: z.string().optional(),
    status: z.string().optional(),
    message: z.string().optional(),
    severity: z.string().optional(),
    alert: z
      .object({
        id: z.string().optional(),
        message: z.string().optional(),
        severity: z.string().optional(),
      })
      .optional(),
  })
  .passthrough();

export type SplunkOnCallEvent = z.infer<typeof SplunkOnCallSchema>;

// ============================================
// Splunk Observability
// ============================================

export const SplunkObservabilitySchema = z
  .object({
    incidentId: z.union([z.string(), z.number()]).optional(),
    detectorId: z.union([z.string(), z.number()]).optional(),
    detectorName: z.string().optional(),
    severity: z.string().optional(),
    title: z.string().optional(),
    description: z.string().optional(),
    eventType: z.string().optional(),
    status: z.string().optional(),
    link: z.string().optional(),
  })
  .passthrough();

export type SplunkObservabilityEvent = z.infer<typeof SplunkObservabilitySchema>;

// ============================================
// Dynatrace
// ============================================

export const DynatraceSchema = z
  .object({
    ProblemID: z.union([z.string(), z.number()]).optional(),
    ProblemTitle: z.string().optional(),
    ProblemDetailsText: z.string().optional(),
    State: z.string().optional(),
    SeverityLevel: z.string().optional(),
    ProblemSeverity: z.string().optional(),
    ProblemImpact: z.string().optional(),
    ProblemURL: z.string().optional(),
  })
  .passthrough();

export type DynatraceEvent = z.infer<typeof DynatraceSchema>;

// ============================================
// AppDynamics
// ============================================

export const AppDynamicsSchema = z
  .object({
    eventType: z.string().optional(),
    eventMessage: z.string().optional(),
    summary: z.string().optional(),
    severity: z.string().optional(),
    eventSeverity: z.string().optional(),
    application: z.string().optional(),
    incidentId: z.union([z.string(), z.number()]).optional(),
    eventId: z.union([z.string(), z.number()]).optional(),
    eventTime: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export type AppDynamicsEvent = z.infer<typeof AppDynamicsSchema>;

// ============================================
// Elastic (Kibana Alerting)
// ============================================

export const ElasticSchema = z
  .object({
    rule: z
      .object({
        id: z.string().optional(),
        name: z.string().optional(),
      })
      .optional(),
    alert: z
      .object({
        id: z.string().optional(),
        status: z.string().optional(),
        severity: z.string().optional(),
        reason: z.string().optional(),
      })
      .optional(),
    context: z
      .object({
        message: z.string().optional(),
        severity: z.string().optional(),
      })
      .optional(),
    event: z
      .object({
        action: z.string().optional(),
      })
      .optional(),
    message: z.string().optional(),
    status: z.string().optional(),
    severity: z.string().optional(),
  })
  .passthrough();

export type ElasticEvent = z.infer<typeof ElasticSchema>;

// ============================================
// Honeycomb
// ============================================

export const HoneycombSchema = z
  .object({
    alert_id: z.string().optional(),
    alert_name: z.string().optional(),
    alert_severity: z.string().optional(),
    event_type: z.string().optional(),
    status: z.string().optional(),
    trigger_reason: z.string().optional(),
    result_url: z.string().optional(),
    dataset: z.string().optional(),
  })
  .passthrough();

export type HoneycombEvent = z.infer<typeof HoneycombSchema>;

// ============================================
// Bitbucket
// ============================================

export const BitbucketSchema = z
  .object({
    event: z.string().optional(),
    repository: z
      .object({
        name: z.string().optional(),
        full_name: z.string().optional(),
        uuid: z.string().optional(),
        links: z
          .object({
            html: z
              .object({
                href: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
      })
      .optional(),
    pipeline: z
      .object({
        uuid: z.string().optional(),
        build_number: z.number().optional(),
        state: z
          .object({
            name: z.string().optional(),
            result: z
              .object({
                name: z.string().optional(),
              })
              .optional(),
          })
          .optional(),
      })
      .optional(),
    status: z.string().optional(),
  })
  .passthrough();

export type BitbucketEvent = z.infer<typeof BitbucketSchema>;

// ============================================
// UptimeRobot
// ============================================

export const UptimeRobotSchema = z
  .object({
    alertType: z.union([z.string(), z.number()]).optional(),
    alertTypeFriendlyName: z.string().optional(),
    monitorID: z.union([z.string(), z.number()]).optional(),
    monitorFriendlyName: z.string().optional(),
    alertDetails: z.string().optional(),
    alertDateTime: z.string().optional(),
  })
  .passthrough();

export type UptimeRobotEvent = z.infer<typeof UptimeRobotSchema>;

// ============================================
// Pingdom
// ============================================

export const PingdomSchema = z
  .object({
    check_id: z.union([z.string(), z.number()]).optional(),
    check_name: z.string().optional(),
    state: z.string().optional(),
    current_state: z.string().optional(),
    previous_state: z.string().optional(),
    importance_level: z.string().optional(),
    message: z.string().optional(),
    description: z.string().optional(),
    last_error: z.string().optional(),
    time: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export type PingdomEvent = z.infer<typeof PingdomSchema>;

// ============================================
// Better Uptime
// ============================================

const BetterUptimeIncidentSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    name: z.string().optional(),
    status: z.string().optional(),
    severity: z.string().optional(),
    cause: z.string().optional(),
    started_at: z.string().nullish(),
    resolved_at: z.string().nullish(),
    acknowledged_at: z.string().nullish(),
    url: z.string().optional(),
  })
  .passthrough();

export const BetterUptimeSchema = z
  .object({
    incident: z.union([BetterUptimeIncidentSchema, z.string(), z.number()]).optional(),
    data: z
      .object({
        id: z.union([z.string(), z.number()]).optional(),
        attributes: BetterUptimeIncidentSchema.optional(),
      })
      .passthrough()
      .optional(),
    name: z.string().optional(),
    status: z.string().optional(),
    severity: z.string().optional(),
  })
  .passthrough();

export type BetterUptimeEvent = z.infer<typeof BetterUptimeSchema>;

// ============================================
// Uptime Kuma
// ============================================

export const UptimeKumaSchema = z
  .object({
    heartbeat: z
      .object({
        status: z.union([z.number(), z.string(), z.null()]).optional(),
        msg: z.union([z.string(), z.null()]).optional(),
        monitorID: z.union([z.number(), z.string(), z.null()]).optional(),
        monitorid: z.union([z.number(), z.string(), z.null()]).optional(),
        time: z.string().max(64).nullable().optional(),
        ping: z.union([z.number().finite(), z.string().max(32), z.null()]).optional(),
        duration: z.number().finite().nullable().optional(),
      })
      .nullable()
      .optional(),
    monitor: z
      .object({
        id: z.union([z.number(), z.string(), z.null()]).optional(),
        name: z.union([z.string(), z.null()]).optional(),
        url: z.union([z.string(), z.null()]).optional(),
        type: z.string().max(64).nullable().optional(),
        hostname: z.string().max(255).nullable().optional(),
        port: z.union([z.number().int().min(1).max(65535), z.string().max(5), z.null()]).optional(),
        service: z.string().max(128).nullable().optional(),
        tags: z
          .array(
            z.object({ name: z.string().max(64), value: z.string().max(128).nullable().optional() })
          )
          .max(30)
          .optional(),
      })
      .nullable()
      .optional(),
    status: z.union([z.string(), z.null()]).optional(),
    msg: z.union([z.string(), z.null()]).optional(),
    text: z.string().max(8000).optional(),
    message: z.string().max(8000).optional(),
    service: z.string().max(128).optional(),
    environment: z.string().max(128).optional(),
    env: z.string().max(128).optional(),
    url: z.string().max(2048).optional(),
  })
  .passthrough();

export type UptimeKumaEvent = z.infer<typeof UptimeKumaSchema>;

// ============================================
// Generic Webhook
// ============================================

export const GenericWebhookSchema = z
  .object({
    // Standard fields (optional for flexibility)
    summary: z.string().optional(),
    title: z.string().optional(),
    message: z.string().optional(),
    name: z.string().optional(),

    severity: z.string().optional(),
    level: z.string().optional(),
    priority: z.string().optional(),

    status: z.string().optional(),
    action: z.string().optional(),
    state: z.string().optional(),

    id: z.union([z.string(), z.number()]).optional(),
    alert_id: z.string().optional(),
    dedup_key: z.string().optional(),

    source: z.string().optional(),
    origin: z.string().optional(),
    system: z.string().optional(),
  })
  .passthrough(); // Allow additional unknown fields

export type GenericWebhookPayload = z.infer<typeof GenericWebhookSchema>;

// ============================================
// Nagios (Core & XI)
// ============================================

export const NagiosPayloadSchema = z
  .object({
    notificationtype: z.string().optional(),
    NOTIFICATIONTYPE: z.string().optional(),
    hostname: z.string().optional(),
    HOSTNAME: z.string().optional(),
    hostalias: z.string().optional(),
    HOSTALIAS: z.string().optional(),
    hostaddress: z.string().optional(),
    HOSTADDRESS: z.string().optional(),
    hoststate: z.string().optional(),
    HOSTSTATE: z.string().optional(),
    hostoutput: z.string().optional(),
    HOSTOUTPUT: z.string().optional(),
    servicedesc: z.string().optional(),
    SERVICEDESC: z.string().optional(),
    service: z.string().optional(),
    SERVICE: z.string().optional(),
    servicestate: z.string().optional(),
    SERVICESTATE: z.string().optional(),
    serviceoutput: z.string().optional(),
    SERVICEOUTPUT: z.string().optional(),
    longserviceoutput: z.string().optional(),
    LONGSERVICEOUTPUT: z.string().optional(),
    longhostoutput: z.string().optional(),
    LONGHOSTOUTPUT: z.string().optional(),
    checkcommand: z.string().optional(),
    CHECKCOMMAND: z.string().optional(),
    notificationnumber: z.union([z.string(), z.number()]).optional(),
    NOTIFICATIONNUMBER: z.union([z.string(), z.number()]).optional(),
    author: z.string().optional(),
    AUTHOR: z.string().optional(),
    comment: z.string().optional(),
    COMMENT: z.string().optional(),
    serviceackauthor: z.string().optional(),
    SERVICEACKAUTHOR: z.string().optional(),
    serviceackcomment: z.string().optional(),
    SERVICEACKCOMMENT: z.string().optional(),
    hostackauthor: z.string().optional(),
    HOSTACKAUTHOR: z.string().optional(),
    hostackcomment: z.string().optional(),
    HOSTACKCOMMENT: z.string().optional(),
  })
  .passthrough();

export type NagiosPayload = z.infer<typeof NagiosPayloadSchema>;

// ============================================
// Icinga (Icinga 2)
// ============================================

export const IcingaPayloadSchema = z
  .object({
    notification_type: z.string().optional(),
    notificationType: z.string().optional(),
    type: z.string().optional(),
    host_name: z.string().optional(),
    hostName: z.string().optional(),
    host: z.string().optional(),
    host_display_name: z.string().optional(),
    host_state: z.union([z.string(), z.number()]).optional(),
    hostState: z.union([z.string(), z.number()]).optional(),
    host_output: z.string().optional(),
    hostOutput: z.string().optional(),
    service_name: z.string().optional(),
    serviceName: z.string().optional(),
    service: z.string().optional(),
    service_display_name: z.string().optional(),
    service_state: z.union([z.string(), z.number()]).optional(),
    serviceState: z.union([z.string(), z.number()]).optional(),
    service_output: z.string().optional(),
    serviceOutput: z.string().optional(),
    output: z.string().optional(),
    check_command: z.string().optional(),
    checkCommand: z.string().optional(),
    author: z.string().optional(),
    comment: z.string().optional(),
    timestamp: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

export type IcingaPayload = z.infer<typeof IcingaPayloadSchema>;

// ============================================
// Zabbix
// ============================================

export const ZabbixPayloadSchema = z
  .object({
    event_id: z.union([z.string(), z.number()]).optional(),
    eventId: z.union([z.string(), z.number()]).optional(),
    event_name: z.string().optional(),
    eventName: z.string().optional(),
    event_status: z.string().optional(),
    eventStatus: z.string().optional(),
    event_value: z.union([z.string(), z.number()]).optional(),
    eventValue: z.union([z.string(), z.number()]).optional(),
    event_severity: z.union([z.string(), z.number()]).optional(),
    eventSeverity: z.union([z.string(), z.number()]).optional(),
    event_source: z.union([z.string(), z.number()]).optional(),
    event_object: z.union([z.string(), z.number()]).optional(),
    event_date: z.string().optional(),
    event_time: z.string().optional(),
    event_tags: z.union([z.string(), z.array(z.any()), z.record(z.any())]).optional(),
    event_url: z.string().optional(),
    eventUrl: z.string().optional(),
    event_opdata: z.string().optional(),
    eventOpdata: z.string().optional(),
    host_name: z.string().optional(),
    hostName: z.string().optional(),
    host_ip: z.string().optional(),
    hostIp: z.string().optional(),
    item_name: z.string().optional(),
    itemName: z.string().optional(),
    item_key: z.string().optional(),
    itemKey: z.string().optional(),
    item_value: z.union([z.string(), z.number()]).optional(),
    itemValue: z.union([z.string(), z.number()]).optional(),
    trigger_id: z.union([z.string(), z.number()]).optional(),
    triggerId: z.union([z.string(), z.number()]).optional(),
    trigger_name: z.string().optional(),
    triggerName: z.string().optional(),
    trigger_description: z.string().optional(),
    triggerDescription: z.string().optional(),
    trigger_status: z.string().optional(),
    trigger_value: z.union([z.string(), z.number()]).optional(),
    action: z.string().optional(),
    message: z.string().optional(),
    subject: z.string().optional(),
    severity: z.string().optional(),
    status: z.string().optional(),
    ack_user: z.string().optional(),
    ack_message: z.string().optional(),
  })
  .passthrough();

export type ZabbixPayload = z.infer<typeof ZabbixPayloadSchema>;

// ============================================
// PagerDuty Events API v2
// ============================================

export const PagerDutyEventSchema = z
  .object({
    routing_key: z.string().optional(),
    routingKey: z.string().optional(),
    event_action: z.enum(['trigger', 'acknowledge', 'resolve']).optional(),
    eventAction: z.enum(['trigger', 'acknowledge', 'resolve']).optional(),
    action: z.string().optional(),
    dedup_key: z.string().optional(),
    dedupKey: z.string().optional(),
    client: z.string().optional(),
    client_url: z.string().optional(),
    payload: z
      .object({
        summary: z.string().optional(),
        source: z.string().optional(),
        severity: z.enum(['critical', 'error', 'warning', 'info']).optional(),
        timestamp: z.string().optional(),
        component: z.string().optional(),
        group: z.string().optional(),
        class: z.string().optional(),
        custom_details: z.record(z.unknown()).optional(),
      })
      .optional(),
    images: z
      .array(
        z.object({
          src: z.string(),
          href: z.string().optional(),
          alt: z.string().optional(),
        })
      )
      .optional(),
    links: z
      .array(
        z.object({
          href: z.string(),
          text: z.string().optional(),
        })
      )
      .optional(),
  })
  .passthrough();

export type PagerDutyEvent = z.infer<typeof PagerDutyEventSchema>;

// ============================================
// GitLab Webhooks
// ============================================

export const GitLabPayloadSchema = z
  .object({
    object_kind: z.string().optional(),
    event_type: z.string().optional(),
    user: z
      .object({
        name: z.string().optional(),
        username: z.string().optional(),
        email: z.string().optional(),
      })
      .optional(),
    project: z
      .object({
        id: z.number().optional(),
        name: z.string().optional(),
        description: z.string().optional(),
        web_url: z.string().optional(),
        path_with_namespace: z.string().optional(),
      })
      .optional(),
    object_attributes: z
      .object({
        id: z.number().optional(),
        title: z.string().optional(),
        description: z.string().optional(),
        state: z.string().optional(),
        status: z.string().optional(),
        action: z.string().optional(),
        url: z.string().optional(),
        severity: z.string().optional(),
        iid: z.number().optional(),
        source_branch: z.string().optional(),
        target_branch: z.string().optional(),
        ref: z.string().optional(),
        issue_type: z.string().optional(),
      })
      .passthrough()
      .optional(),
    build_status: z.string().optional(),
    build_id: z.number().optional(),
    build_name: z.string().optional(),
    build_stage: z.string().optional(),
    ref: z.string().optional(),
    tag: z.boolean().optional(),
    sha: z.string().optional(),
    before_sha: z.string().optional(),
    status: z.string().optional(),
    deployment_status: z.string().optional(),
    environment: z.string().optional(),
    stages: z.array(z.string()).optional(),
    // Job events send the commit's pipeline id as a number here, and the sha separately.
    pipeline_id: z.number().optional(),
    commit: z
      .object({
        id: z.union([z.string(), z.number()]).optional(),
        sha: z.string().optional(),
        message: z.string().optional(),
        title: z.string().optional(),
        timestamp: z.string().optional(),
        url: z.string().optional(),
        author: z
          .object({
            name: z.string().optional(),
            email: z.string().optional(),
          })
          .optional(),
      })
      .optional(),
  })
  .passthrough();

export type GitLabPayload = z.infer<typeof GitLabPayloadSchema>;

// ============================================
// Vercel Webhooks
// ============================================

export const VercelPayloadSchema = z
  .object({
    id: z.string().optional(),
    type: z.string().optional(),
    createdAt: z.union([z.string(), z.number()]).optional(),
    payload: z
      .object({
        deployment: z
          .object({
            id: z.string().optional(),
            name: z.string().optional(),
            url: z.string().optional(),
            meta: z.record(z.unknown()).optional(),
          })
          .passthrough()
          .optional(),
        project: z
          .object({
            id: z.string().optional(),
            name: z.string().optional(),
          })
          .passthrough()
          .optional(),
        target: z.string().nullish(),
        plan: z.string().optional(),
        user: z.object({ id: z.string().optional(), username: z.string().optional() }).optional(),
        team: z.object({ id: z.string().optional(), slug: z.string().optional() }).optional(),
        error: z.object({ code: z.string().optional(), message: z.string().optional() }).optional(),
        name: z.string().optional(),
        domain: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type VercelPayload = z.infer<typeof VercelPayloadSchema>;

// ============================================
// ManageEngine (OpManager, Applications Manager, Site24x7, ServiceDesk Plus, Log360)
// ============================================

const ManageEngineNamedObjectSchema = z
  .object({
    id: z.union([z.string(), z.number()]).optional(),
    name: z.string().optional(),
    label: z.string().optional(),
    value: z.union([z.string(), z.number()]).optional(),
  })
  .passthrough();

const ManageEngineScalarOrObjectSchema = z.union([
  z.string(),
  z.number(),
  ManageEngineNamedObjectSchema,
]);

export const ManageEnginePayloadSchema = z
  .object({
    // Alarm / Alert / Request IDs
    alarmid: z.union([z.string(), z.number()]).optional(),
    alarmId: z.union([z.string(), z.number()]).optional(),
    alarm_id: z.union([z.string(), z.number()]).optional(),
    Alarm_ID: z.union([z.string(), z.number()]).optional(),
    Alert_ID: z.union([z.string(), z.number()]).optional(),
    alert_id: z.union([z.string(), z.number()]).optional(),
    alertId: z.union([z.string(), z.number()]).optional(),
    id: z.union([z.string(), z.number()]).optional(),
    eventId: z.union([z.string(), z.number()]).optional(),
    event_id: z.union([z.string(), z.number()]).optional(),
    resourceid: z.union([z.string(), z.number()]).optional(),
    resourceId: z.union([z.string(), z.number()]).optional(),
    monitorid: z.union([z.string(), z.number()]).optional(),
    monitorId: z.union([z.string(), z.number()]).optional(),
    MONITOR_ID: z.union([z.string(), z.number()]).optional(),
    MONITORID: z.union([z.string(), z.number()]).optional(),

    // Entity / Device / Resource / Host names
    entity: z.string().optional(),
    Entity: z.string().optional(),
    source: z.string().optional(),
    Source: z.string().optional(),
    displayName: z.string().optional(),
    display_name: z.string().optional(),
    deviceName: z.string().optional(),
    device_name: z.string().optional(),
    Device_Name: z.string().optional(),
    host: z.string().optional(),
    hostName: z.string().optional(),
    host_name: z.string().optional(),
    resourcename: z.string().optional(),
    resourceName: z.string().optional(),

    // Severity / Urgency / Priority / Level
    stringseverity: z.string().optional(),
    stringSeverity: z.string().optional(),
    string_severity: z.string().optional(),
    String_Severity: z.string().optional(),
    severity: ManageEngineScalarOrObjectSchema.optional(),
    Severity: ManageEngineScalarOrObjectSchema.optional(),
    severity_id: z.union([z.string(), z.number()]).optional(),
    severityId: z.union([z.string(), z.number()]).optional(),
    urgency: ManageEngineScalarOrObjectSchema.optional(),
    Urgency: ManageEngineScalarOrObjectSchema.optional(),
    priority: ManageEngineScalarOrObjectSchema.optional(),
    Priority: ManageEngineScalarOrObjectSchema.optional(),
    level: ManageEngineScalarOrObjectSchema.optional(),
    Level: ManageEngineScalarOrObjectSchema.optional(),

    // Status / Health / Availability / Action
    status: ManageEngineScalarOrObjectSchema.optional(),
    Status: ManageEngineScalarOrObjectSchema.optional(),
    STATUS: ManageEngineScalarOrObjectSchema.optional(),
    event_status: z.string().optional(),
    eventStatus: z.string().optional(),
    availability: z.string().optional(),
    availabilityStatus: z.string().optional(),
    health: z.string().optional(),
    healthStatus: z.string().optional(),
    state: z.string().optional(),
    action: z.string().optional(),
    Action: z.string().optional(),
    operation: z.string().optional(),
    acknowledged: z.union([z.boolean(), z.string(), z.number()]).optional(),
    isAcknowledged: z.union([z.boolean(), z.string(), z.number()]).optional(),

    // Message / Summary / Description
    message: z.string().optional(),
    Message: z.string().optional(),
    alarmMessage: z.string().optional(),
    alarm_message: z.string().optional(),
    logMessage: z.string().optional(),
    log_message: z.string().optional(),
    INCIDENT_REASON: z.string().optional(),
    reason: z.string().optional(),
    description: z.string().optional(),
    Description: z.string().optional(),
    subject: z.string().optional(),
    summary: z.string().optional(),

    // Monitor / Event Type / Attribute / Category
    eventType: z.string().optional(),
    event_type: z.string().optional(),
    Event_Type: z.string().optional(),
    monitorname: z.string().optional(),
    monitorName: z.string().optional(),
    monitor_name: z.string().optional(),
    Monitor_Name: z.string().optional(),
    MONITOR_NAME: z.string().optional(),
    MONITORNAME: z.string().optional(),
    monitortype: z.string().optional(),
    monitorType: z.string().optional(),
    attribute: z.string().optional(),
    attributeName: z.string().optional(),
    alertName: z.string().optional(),
    alert_name: z.string().optional(),
    profileName: z.string().optional(),
    profile_name: z.string().optional(),
    category: ManageEngineScalarOrObjectSchema.optional(),
    Category: ManageEngineScalarOrObjectSchema.optional(),
    group: ManageEngineScalarOrObjectSchema.optional(),
    Group: ManageEngineScalarOrObjectSchema.optional(),
    groupname: z.string().optional(),
    groupName: z.string().optional(),
    MONITOR_GROUPNAME: z.string().optional(),

    // Network / Device Metadata
    ipAddress: z.string().optional(),
    ip_address: z.string().optional(),
    Device_IP: z.string().optional(),
    deviceIp: z.string().optional(),
    device_ip: z.string().optional(),
    hostIp: z.string().optional(),
    host_ip: z.string().optional(),
    vendor: z.string().optional(),
    Vendor: z.string().optional(),
    ifName: z.string().optional(),
    interfaceName: z.string().optional(),
    interface_name: z.string().optional(),

    // Timestamps
    strModTime: z.union([z.string(), z.number()]).optional(),
    modTime: z.union([z.string(), z.number()]).optional(),
    mod_time: z.union([z.string(), z.number()]).optional(),
    timestamp: z.union([z.string(), z.number()]).optional(),
    Timestamp: z.union([z.string(), z.number()]).optional(),
    INCIDENT_TIME: z.union([z.string(), z.number()]).optional(),
    INCIDENT_TIME_ISO: z.string().optional(),
    createdAt: z.union([z.string(), z.number()]).optional(),
    time: z.union([z.string(), z.number()]).optional(),

    // Links
    url: z.string().optional(),
    URL: z.string().optional(),
    alarmUrl: z.string().optional(),
    alarm_url: z.string().optional(),
    eventUrl: z.string().optional(),
    event_url: z.string().optional(),
    webUrl: z.string().optional(),
    MONITOR_URL: z.string().optional(),
    RCA_LINK: z.string().optional(),
    rcaUrl: z.string().optional(),
    detailsUrl: z.string().optional(),

    // Operator / Acknowledgment Metadata
    ackUser: ManageEngineScalarOrObjectSchema.optional(),
    ack_user: ManageEngineScalarOrObjectSchema.optional(),
    acknowledgedBy: ManageEngineScalarOrObjectSchema.optional(),
    owner: ManageEngineScalarOrObjectSchema.optional(),
    technician: ManageEngineScalarOrObjectSchema.optional(),
    notes: z.string().optional(),
    ackMessage: z.string().optional(),
    ack_message: z.string().optional(),
  })
  .passthrough();

export type ManageEnginePayload = z.infer<typeof ManageEnginePayloadSchema>;

// ============================================
// Schema Validation Helper
// ============================================

export type ValidationResult<T> =
  { success: true; data: T } | { success: false; errors: Array<{ path: string; message: string }> };

/**
 * Validate a payload against a schema and return structured result
 */
export function validatePayload<T>(schema: z.ZodSchema<T>, payload: unknown): ValidationResult<T> {
  const result = schema.safeParse(payload);

  if (result.success) {
    return { success: true, data: result.data };
  }

  const errors = result.error.errors.map(err => ({
    path: err.path.join('.'),
    message: err.message,
  }));

  return { success: false, errors };
}

// ============================================
// Export schemas by integration type
// ============================================

export const IntegrationSchemas = {
  CLOUDWATCH: CloudWatchAlarmSchema,
  AZURE: AzureAlertSchema,
  DATADOG: DatadogEventSchema,
  GITHUB: GitHubEventSchema,
  GRAFANA: GrafanaAlertSchema,
  BASE14: GrafanaAlertSchema,
  PROMETHEUS: PrometheusAlertSchema,
  NEWRELIC: NewRelicEventSchema,
  SENTRY: SentryEventSchema,
  GOOGLE_CLOUD_MONITORING: GoogleCloudMonitoringSchema,
  SPLUNK_ONCALL: SplunkOnCallSchema,
  SPLUNK_OBSERVABILITY: SplunkObservabilitySchema,
  DYNATRACE: DynatraceSchema,
  APPDYNAMICS: AppDynamicsSchema,
  ELASTIC: ElasticSchema,
  HONEYCOMB: HoneycombSchema,
  BITBUCKET: BitbucketSchema,
  UPTIMEROBOT: UptimeRobotSchema,
  PINGDOM: PingdomSchema,
  BETTER_UPTIME: BetterUptimeSchema,
  UPTIME_KUMA: UptimeKumaSchema,
  NAGIOS: NagiosPayloadSchema,
  ICINGA: IcingaPayloadSchema,
  ZABBIX: ZabbixPayloadSchema,
  MANAGEENGINE: ManageEnginePayloadSchema,
  PAGERDUTY: PagerDutyEventSchema,
  GITLAB: GitLabPayloadSchema,
  VERCEL: VercelPayloadSchema,
  WEBHOOK: GenericWebhookSchema,
} as const;

export type IntegrationSchemaType = keyof typeof IntegrationSchemas;
