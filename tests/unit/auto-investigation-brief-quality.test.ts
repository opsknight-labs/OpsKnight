import { describe, expect, it } from 'vitest';
import {
  alertContext,
  alertRun,
  datadogMetricQuery,
  metricFromCondition,
  promqlFromGeneratorUrl,
  cloudwatchAlarmQuery,
} from '@/lib/intelligence/auto-investigation/alert-context';
import {
  alertQueryRecipe,
  deepLink,
  evidenceDigest,
  gapLines,
  kpiSection,
  kubernetesText,
  runSection,
  type EvidencePack,
} from '@/lib/intelligence/auto-investigation/evidence';
import { extractVariable } from '@/lib/intelligence/auto-investigation/facts';
import { renderSummary } from '@/lib/intelligence/auto-investigation/synthesize';
import { transformGitHubToEvent } from '@/lib/integrations/github';
import { transformGitLabToEvent } from '@/lib/integrations/gitlab';
import {
  CloudWatchAlarmSchema,
  GitLabPayloadSchema,
  validatePayload,
} from '@/lib/integrations/schemas';
import {
  transformCloudWatchToEvent,
  type CloudWatchAlarmMessage,
} from '@/lib/integrations/cloudwatch';

// The shape base14 Scout's alert webhook stores (staging, 2026-12-02).
const scoutAlert = {
  labels: { 'labels.service': 'tradingapi', 'labels.env': 'prod' },
  payload: {
    source: 'base14 Scout',
    summary: '[TradingAPI] More than 50 HTTP errors in the last 5 minutes.',
    custom_details: {
      status: 'firing',
      startsAt: '2026-12-02T14:49:00Z',
      labels: { env: 'prod', service: 'tradingapi', owner_team: 'application-services' },
      annotations: {
        condition:
          'axi.core.tradingintegrations.tradingapi.internal_server_errors over * was > 50.0 in total during the last 5m.',
      },
    },
  },
};

describe('what fired', () => {
  it('reads a Scout alert: condition, start, owner and the metric behind it', () => {
    const fired = alertContext(scoutAlert);
    expect(fired.query).toEqual({
      dialect: 'scout',
      text: 'axi.core.tradingintegrations.tradingapi.internal_server_errors',
    });
    expect(fired.startsAt?.toISOString()).toBe('2026-12-02T14:49:00.000Z');
    expect(fired.lines).toEqual([
      'Alert: [TradingAPI] More than 50 HTTP errors in the last 5 minutes.',
      'Condition: axi.core.tradingintegrations.tradingapi.internal_server_errors over * was > 50.0 in total during the last 5m.',
      'Started: 2026-12-02T14:49:00.000Z',
      'Owner team label: application-services',
    ]);
  });

  it('shows the firing instance details next to a generic condition', () => {
    const fired = alertContext({
      payload: {
        summary: 'Service ERRORs',
        custom_details: {
          annotations: {
            condition: 'Services logged between 1 and 9 ERROR lines in the last 5m.',
            description: 'taker-quote on session S1 for XAU/USD: Received an invalid snapshot',
          },
        },
      },
    });
    expect(fired.lines).toContain(
      'Details: taker-quote on session S1 for XAU/USD: Received an invalid snapshot'
    );
  });

  it('says when an alert covers every service, so its routed service is not taken as the failing one', () => {
    // Staging: a Scout "5xx above 10%" rule over every service (service=all) was tied to FIX log errors.
    const lines = (service: string) =>
      alertContext({
        payload: {
          summary: 'Service failure: 5xx error rate above 10% (prod)',
          custom_details: { labels: { service } },
        },
      }).lines.join('\n');
    expect(lines('all')).toContain('this alert covers every service (service=all)');
    expect(lines('checkout')).not.toContain('covers every service');
  });

  it('reads the PromQL rule and namespace from an Alertmanager alert', () => {
    const fired = alertContext({
      payload: {
        summary: 'High error ratio',
        custom_details: {
          alert: {
            labels: { namespace: 'checkout-prod' },
            annotations: { description: 'Error ratio above 5%' },
            startsAt: '2026-12-01T10:00:00Z',
            generatorURL:
              'http://prom:9090/graph?g0.expr=sum%28rate%28http_errors_total%7Bjob%3D%22checkout%22%7D%5B5m%5D%29%29+%3E+5&g0.tab=1',
          },
        },
      },
    });
    expect(fired.query).toEqual({
      dialect: 'promql',
      text: 'sum(rate(http_errors_total{job="checkout"}[5m])) > 5',
    });
    expect(fired.namespace).toBe('checkout-prod');
  });

  it('takes a Datadog monitor metric query and a Grafana value', () => {
    expect(
      datadogMetricQuery(
        'avg(last_5m):sum:trace.http.request.errors{service:web,env:prod}.as_count() > 50'
      )
    ).toBe('sum:trace.http.request.errors{service:web,env:prod}.as_count()');
    expect(
      datadogMetricQuery('logs("status:error").index("*").rollup("count").last("5m") > 10')
    ).toBeNull();
    const grafana = alertContext({
      payload: { custom_details: { value: 'B=97.3', ruleName: 'CPU' } },
    });
    expect(grafana.lines).toContain('Value when it fired: B=97.3');
  });

  it('never passes on a multi-line or unparsable query', () => {
    expect(promqlFromGeneratorUrl('http://x/graph?g0.expr=up%0A%7D')).toBeNull();
    expect(promqlFromGeneratorUrl('not a url')).toBeNull();
    expect(metricFromCondition('Error rate is high')).toBeNull();
  });

  it("runs the alert's own query only on a tool that speaks its dialect", () => {
    const fired = alertContext(scoutAlert);
    expect(alertQueryRecipe(fired, 'BASE14_SCOUT')?.query).toBe(
      'service={{service}} metric=axi.core.tradingintegrations.tradingapi.internal_server_errors'
    );
    expect(alertQueryRecipe(fired, 'DATADOG')).toBeNull();
  });
});

describe('service KPIs', () => {
  it('reads error rate and latency against a week ago', () => {
    const section = kpiSection(
      { spans: 18_230, errors: 2_260, error_pct: 12.4, p95_ms: 840, p99_ms: 1_900 },
      { spans: 17_900, errors: 50, error_pct: 0.3, p95_ms: 210, p99_ms: 400 }
    );
    expect(section.summary).toBe(
      '18230 spans (week ago 17900), 2260 errors, error rate 12.4% (week ago 0.3%, +4033%), p95 840 ms (week ago 210 ms, +300%), p99 1900 ms (week ago 400 ms, +375%).'
    );
    expect(section.metric).toMatchObject({ mean: 12.4, baselineMean: 0.3, deltaPct: 4033 });
  });
});

describe('Kubernetes', () => {
  it('names restarting pods, why they stopped and warning events', () => {
    const text = kubernetesText('checkout', {
      namespace: 'checkout',
      workloads: [
        {
          kind: 'Deployment',
          name: 'api',
          desired: 3,
          ready: 1,
          updated: 3,
          available: 1,
          rollout: 'progressing',
        },
      ],
      pods: [
        {
          name: 'api-7d9-x',
          phase: 'Running',
          ready: false,
          restarts: 6,
          reason: 'CrashLoopBackOff',
          lastTermination: 'OOMKilled',
        },
        { name: 'api-7d9-y', phase: 'Running', ready: true, restarts: 0 },
      ],
      events: [
        {
          at: '2026-12-03T04:19:12Z',
          type: 'Warning',
          reason: 'BackOff',
          object: 'Pod/api-7d9-x',
          message: 'Back-off restarting failed container',
          count: 12,
        },
        {
          at: null,
          type: 'Normal',
          reason: 'Pulled',
          object: 'Pod/api-7d9-y',
          message: 'pulled',
          count: 1,
        },
      ],
      truncated: { workloads: false, pods: false, events: false },
    });
    expect(text).toContain('1 not healthy (api 1/3 progressing)');
    expect(text).toContain(
      'api-7d9-x 6 restarts, CrashLoopBackOff, last exit OOMKilled, not ready'
    );
    // The time lets the summary tell a start-up event from one at the incident's onset.
    expect(text).toContain('BackOff ×12 on Pod/api-7d9-x (last 2026-12-03T04:19Z)');
    expect(text).not.toContain('Pulled');
  });
});

describe('service names', () => {
  it('skips a catch-all label such as service=all', () => {
    const view = { labels: { 'labels.service': 'all', 'labels.job': 'checkout' }, details: {} };
    expect(extractVariable('service', view, null, [])).toBe('checkout');
    expect(
      extractVariable('service', { labels: { 'labels.service': '*' }, details: {} }, null, [])
    ).toBeNull();
  });
});

describe('citations', () => {
  it('credits the right tool when two tools have a section with the same recipe', () => {
    const section = (label: string) => ({
      recipeId: 'error-logs',
      signal: 'logs' as const,
      label,
      connection: null,
      binding: 'INFERRED' as const,
      status: 'ok' as const,
      summary: 'x',
    });
    const pack = {
      sections: [section('Error logs (base14 Scout)'), section('Error logs (Datadog)')],
      missing: [],
    } as unknown as EvidencePack;
    const { answer } = renderSummary(
      {
        headline: 'h',
        hypotheses: [{ title: 't', explanation: 'e', confidence: 0.5, evidence: ['s1'] }],
        nextChecks: [],
        inconclusive: false,
      },
      pack
    );
    expect(answer).toContain('Evidence: Error logs (base14 Scout)');
    expect(answer).not.toContain('Evidence: Error logs (Datadog)');
  });
  it('names a section the model mentions by id in its prose', () => {
    const pack = {
      sections: [
        {
          recipeId: 'targets',
          label: 'Targets up (Prometheus)',
          status: 'empty',
          summary: 'No targets',
          signal: 'golden',
          connection: null,
        },
        {
          recipeId: 'changes',
          label: 'Changes',
          status: 'empty',
          summary: 'No changes',
          signal: 'changes',
          connection: null,
        },
      ],
      missing: [],
    } as unknown as EvidencePack;
    const { answer } = renderSummary(
      {
        headline: 'h',
        hypotheses: [],
        nextChecks: ['Confirm a deploy happened, since the changes read (s2) was empty; see s9.'],
        inconclusive: true,
      },
      pack
    );
    expect(answer).toContain('since the changes read (Changes) was empty; see s9.');
  });
});

describe('CI alerts', () => {
  it('names the GitHub workflow run and GitLab pipeline an alert is about', () => {
    expect(
      alertRun({
        repository: {
          full_name: 'opsknight-labs/OpsKnight',
          html_url: 'https://github.com/opsknight-labs/OpsKnight',
        },
        workflow_run: { id: 46911361712, name: 'Develop image', conclusion: 'cancelled' },
      })
    ).toEqual({
      provider: 'github',
      host: 'github.com',
      repository: 'opsknight-labs/OpsKnight',
      runId: '46911361712',
    });
    // The commit the run built, so its diff can be read.
    expect(
      alertRun({
        repository: { full_name: 'acme/app', html_url: 'https://github.com/acme/app' },
        workflow_run: { id: 1, head_sha: '847891daa5cb0000000000000000000000000000' },
      })
    ).toMatchObject({ sha: '847891daa5cb0000000000000000000000000000' });
    expect(
      alertRun({
        repository: { full_name: 'acme/app' },
        workflow_run: { id: 1, head_sha: 'not a sha; rm -rf' },
      })
    ).not.toHaveProperty('sha');
    expect(
      alertRun({
        object_kind: 'pipeline',
        project: {
          path_with_namespace: 'group/app',
          web_url: 'https://gitlab.example.com/group/app',
        },
        object_attributes: { id: 77 },
      })
    ).toEqual({
      provider: 'gitlab',
      host: 'gitlab.example.com',
      repository: 'group/app',
      runId: '77',
    });
    expect(alertRun({ repository: { full_name: '../x' }, workflow_run: { id: 1 } })).toBeNull();
  });

  it("offers the alert's job and instance labels as matchers, only when they are safe", () => {
    const fired = (labels: Record<string, unknown>) =>
      alertContext({ payload: { custom_details: { alert: { labels } } } }).matchers;
    expect(fired({ job: 'api', instance: '10.0.0.1:9090', severity: 'page' })).toBe(
      'job="api",instance="10.0.0.1:9090"'
    );
    expect(fired({ job: 'api' })).toBe('job="api"');
    expect(fired({ job: 'a"} or vector(1)' })).toBeNull();
    expect(fired({ service: 'x' })).toBeNull();
  });

  it("links to each vendor's own UI host for its site or region", () => {
    const recipe = { capability: 'metrics' } as never;
    const link = (kind: string, baseUrl: string) =>
      deepLink({ kind: kind as never, baseUrl, org: null }, recipe, 'q', 'checkout');
    expect(link('DATADOG', 'https://api.datadoghq.com')).toBe(
      'https://app.datadoghq.com/apm/services/checkout'
    );
    expect(link('DATADOG', 'https://api.us3.datadoghq.com')).toBe(
      'https://us3.datadoghq.com/apm/services/checkout'
    );
    expect(link('DATADOG', 'https://api.datadoghq.eu')).toBe(
      'https://app.datadoghq.eu/apm/services/checkout'
    );
    expect(link('NEW_RELIC', 'https://api.eu.newrelic.com')).toBe(
      'https://one.eu.newrelic.com/data-exploration'
    );
    expect(link('LOKI', 'https://loki.example.com')).toBeUndefined();
  });

  it('finds the run in what the GitLab and GitHub mappers actually store', () => {
    const sha = 'b3d6f2a9c1e0000000000000000000000000abcd';
    const pipeline = transformGitLabToEvent({
      object_kind: 'pipeline',
      project: {
        name: 'app',
        path_with_namespace: 'group/app',
        web_url: 'https://gitlab.example.com/group/app',
      },
      object_attributes: { id: 77, status: 'failed', ref: 'main', sha },
    } as never).payload.custom_details;
    expect(alertRun(pipeline)).toEqual({
      provider: 'gitlab',
      host: 'gitlab.example.com',
      repository: 'group/app',
      runId: '77',
      sha,
    });
    // A job hook: build_id is the job, pipeline_id the pipeline, commit.id a number.
    const job = transformGitLabToEvent({
      object_kind: 'build',
      build_id: 9001,
      pipeline_id: 78,
      build_status: 'failed',
      sha,
      ref: 'main',
      commit: { id: 78, sha },
      project: {
        name: 'app',
        path_with_namespace: 'group/app',
        web_url: 'https://gitlab.example.com/group/app',
      },
    } as never).payload.custom_details;
    expect(alertRun(job)).toMatchObject({ runId: '78', sha });
    expect(
      GitLabPayloadSchema.safeParse({ object_kind: 'build', commit: { id: 78, sha } }).success
    ).toBe(true);

    const failedJob = transformGitHubToEvent({
      action: 'completed',
      repository: { full_name: 'acme/api', html_url: 'https://github.com/acme/api' },
      workflow_job: {
        id: 5,
        run_id: 444,
        name: 'test',
        status: 'completed',
        conclusion: 'failure',
        head_sha: sha,
        head_branch: 'main',
        html_url: 'https://github.com/acme/api/actions/runs/444/job/5',
      },
    } as never).payload.custom_details;
    expect(alertRun(failedJob)).toEqual({
      provider: 'github',
      host: 'github.com',
      repository: 'acme/api',
      runId: '444',
      sha,
    });
  });

  it('summarises the run: outcome, duration, failed jobs and steps', () => {
    const section = runSection('acme/api', {
      provider: 'github_actions',
      repository: 'acme/api',
      runs: [
        {
          id: '1',
          name: 'Deploy',
          branch: 'main',
          sha: 'abcdef1234567890',
          event: 'push',
          status: 'completed',
          conclusion: 'failure',
          startedAt: '2026-12-01T10:00:00Z',
          updatedAt: '2026-12-01T10:12:00Z',
          url: 'https://github.com/acme/api/actions/runs/1',
        },
      ],
      failedJobs: [
        {
          id: '9',
          name: 'build',
          conclusion: 'failure',
          failedSteps: ['npm ci'],
          url: 'u',
          logTail: 'ok\nnpm ERR! code E404 at 10:01:22\n',
        },
      ],
    });
    expect(section.summary).toBe(
      'acme/api: Deploy on main (push) at abcdef123456, failure after 12 min.\nFailed jobs: build failure at npm ci (last line: npm err! code e<num> at <num>:<num>:<num>).\nBuild result only; deployment state is not verified.'
    );
    expect(section).toMatchObject({
      status: 'ok',
      dataClass: 'PERSONAL',
      link: 'https://github.com/acme/api/actions/runs/1',
    });
  });
});

describe('CloudWatch alarms', () => {
  it('keeps every dimension of a many-dimension alarm in the query', () => {
    const dimensions = Array.from({ length: 11 }, (_, i) => ({
      name: `dimension${String(i).padStart(4, '0')}`,
      value: `value${String(i).padStart(8, '0')}`,
    }));
    const query = cloudwatchAlarmQuery({
      MetricName: 'Errors',
      Namespace: 'App',
      Dimensions: dimensions,
    });
    expect(query).not.toBeNull();
    expect(query!.match(/" = '/g)).toHaveLength(11);
  });

  it('keeps the dimensions of a real SNS alarm message, so the alarm metric is read back', () => {
    // As AWS sent it to staging (2026-12-03): upper-case statistic, dimensions as [{ value, name }].
    const message = {
      AlarmName: 'opsknight-e2e-checkout-5xx',
      AlarmDescription: 'Checkout 5xx error rate above 10% (CloudWatch E2E)',
      AWSAccountId: '779492320799',
      NewStateValue: 'ALARM',
      NewStateReason:
        'Threshold Crossed: 1 datapoint [35.5 (03/12/26 08:34:00)] was greater than the threshold (10.0).',
      StateChangeTime: '2026-12-03T08:35:10.071+0000',
      Region: 'US East (Ohio)',
      Trigger: {
        MetricName: 'ErrorRate',
        Namespace: 'OpsKnightE2E',
        StatisticType: 'Statistic',
        Statistic: 'AVERAGE',
        Unit: null,
        Dimensions: [{ value: 'checkout', name: 'service' }],
        Period: 60,
        EvaluationPeriods: 1,
        ComparisonOperator: 'GreaterThanThreshold',
        Threshold: 10,
        TreatMissingData: 'notBreaching',
      },
    };
    const parsed = validatePayload(CloudWatchAlarmSchema, message);
    if (!parsed.success) throw new Error(JSON.stringify(parsed.errors));
    const event = transformCloudWatchToEvent(parsed.data as CloudWatchAlarmMessage);
    expect(alertContext({ payload: event.payload }).query).toEqual({
      dialect: 'cloudwatch',
      text: `SELECT AVG("ErrorRate") FROM SCHEMA("OpsKnightE2E", "service") WHERE "service" = 'checkout'`,
    });
  });

  it('turns the alarm metric into a Metrics Insights query, never a quoted value', () => {
    const fired = alertContext({
      payload: {
        custom_details: {
          NewStateReason:
            'Threshold Crossed: 1 datapoint [95.0] was greater than the threshold (80.0).',
          trigger: {
            MetricName: 'CPUUtilization',
            Namespace: 'AWS/EC2',
            Statistic: 'Maximum',
            Dimensions: [{ name: 'InstanceId', value: 'i-0abc' }],
          },
        },
      },
    });
    expect(fired.query).toEqual({
      dialect: 'cloudwatch',
      text: `SELECT MAX("CPUUtilization") FROM SCHEMA("AWS/EC2", "InstanceId") WHERE "InstanceId" = 'i-0abc'`,
    });
    expect(
      cloudwatchAlarmQuery({
        MetricName: 'x',
        Namespace: 'n',
        Dimensions: [{ name: 'a', value: "b' OR '1" }],
      })
    ).toBeNull();
    expect(metricFromCondition('Threshold Crossed: 1 datapoint was greater')).toBeNull();
  });
});

describe('gaps', () => {
  it('collapses a tool with nothing for the service into one line, keeps gaps on tools that answered', () => {
    const conn = (id: string, name: string) => ({ id, name, kind: 'X' });
    const section = (
      label: string,
      status: 'ok' | 'empty' | 'error' | 'skipped',
      connection: ReturnType<typeof conn> | null,
      binding: 'INFERRED' | 'MANUAL' = 'INFERRED'
    ) => ({
      recipeId: 'r',
      signal: 'golden' as const,
      label,
      connection,
      binding,
      status,
      summary: status === 'ok' ? 'numbers' : 'No data in the window.',
    });
    const prom = conn('p', 'Prometheus');
    const scout = conn('s', 'Scout');
    const dd = conn('d', 'Datadog');
    const lines = gapLines([
      section('Error ratio (Prometheus)', 'ok', prom),
      section('Targets up (Prometheus)', 'empty', prom),
      section('KPIs (Scout)', 'empty', scout),
      section('Dependencies (Scout)', 'error', scout),
      section('Requests (Datadog)', 'empty', dd, 'MANUAL'),
      section('Changes', 'empty', null),
      { ...section('Availability (Prometheus)', 'skipped', prom), reason: 'UNRESOLVED' },
    ]);
    expect(lines).toEqual([
      'Targets up (Prometheus): empty. No data in the window.',
      'Dependencies (Scout): error. No data in the window.',
      'Changes: empty. No data in the window.',
      'Availability (Prometheus): skipped (UNRESOLVED). No data in the window.',
      'Scout: nothing for this service in 1 read; it is not bound to this service, so it most likely does not monitor it.',
      'Datadog: nothing for this service in 1 read; it is bound to this service, so the data is missing there.',
    ]);
  });
});

describe('conclusion reuse', () => {
  const pack = (k8s: string, onset: number) => [
    {
      recipeId: 'error-ratio',
      signal: 'golden' as const,
      label: 'Server error ratio',
      connection: null,
      binding: 'INFERRED' as const,
      status: 'ok' as const,
      summary: 'mean 0.1',
      metric: { mean: 0.1, last: 0.2, max: 0.3, onsetDeltaPct: onset },
    },
    {
      recipeId: 'workloads',
      signal: 'changes' as const,
      label: 'Workload rollouts',
      connection: null,
      binding: 'INFERRED' as const,
      status: 'ok' as const,
      summary: k8s,
    },
  ];
  it('matches the same failure with new pod ids and jitter, never a different failure', () => {
    const oom = evidenceDigest(
      pack('worker-85bf944d58-r6rrl 5 restarts, last exit OOMKilled', 874)
    );
    expect(
      evidenceDigest(pack('worker-7c9d1a2b33-x1yz9 6 restarts, last exit OOMKilled', 812))
    ).toBe(oom);
    expect(
      evidenceDigest(pack('checkout-d54d78984-zljmn 0 restarts, ImagePullBackOff', 874))
    ).not.toBe(oom);
    expect(
      evidenceDigest(pack('worker-85bf944d58-r6rrl 5 restarts, last exit OOMKilled', 40))
    ).not.toBe(oom);
  });
});
