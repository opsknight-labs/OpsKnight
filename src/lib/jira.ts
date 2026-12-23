import prisma from '@/lib/prisma';
import { decrypt } from '@/lib/encryption';
import { AppError } from '@/lib/errors';
import { integrationProviderError } from '@/lib/provider-errors';
import { normalizeJiraBaseUrl, stripTrailingSlashes } from '@/lib/jira-validation';
import { safeOutboundFetch } from '@/lib/network-security';
import { logger } from '@/lib/logger';

export type JiraIssueSummary = {
  id: string;
  key: string;
  url: string;
  status?: string;
  assignee?: string;
  statusCategoryKey?: string;
  statusCategoryName?: string;
};

type JiraConfigForRequest = {
  baseUrl: string;
  userEmail: string;
  apiToken: string;
};

type JiraIssueResponse = {
  id: string;
  key: string;
  self?: string;
  fields?: {
    status?: {
      name?: string;
      statusCategory?: {
        id?: number;
        key?: string;
        name?: string;
        colorName?: string;
      };
    };
    assignee?: { displayName?: string; emailAddress?: string };
  };
};

type JiraCreateIssueResponse = {
  id: string;
  key: string;
  self: string;
};

type JiraSearchResponse = { issues?: JiraIssueResponse[] };

type CreateJiraIssueInput = {
  projectKey: string;
  issueType: string;
  summary: string;
  description?: string | null;
  labels?: string[];
  component?: string | null;
};

const JIRA_REQUEST_TIMEOUT_MS = 8_000;

function authHeader(config: JiraConfigForRequest) {
  const token = Buffer.from(`${config.userEmail}:${config.apiToken}`).toString('base64');
  return `Basic ${token}`;
}

function jiraIssueUrl(baseUrl: string, key: string) {
  return `${stripTrailingSlashes(baseUrl)}/browse/${encodeURIComponent(key)}`;
}

type AdfInline =
  | { type: 'text'; text: string; marks?: Array<{ type: 'link'; attrs: { href: string } }> }
  | { type: 'hardBreak' };

function adfLine(line: string): AdfInline[] {
  // Bare http(s) URLs become link marks; everything else stays plain text.
  return line
    .split(/(https?:\/\/[^\s<>"]+)/)
    .filter(Boolean)
    .map((part): AdfInline =>
      /^https?:\/\//.test(part)
        ? { type: 'text', text: part, marks: [{ type: 'link', attrs: { href: part } }] }
        : { type: 'text', text: part }
    );
}

/** Plain text to ADF: blank lines split paragraphs, single newlines become hard breaks. */
export function toADF(text: string) {
  const paragraphs = text
    .replace(/\r\n?/g, '\n')
    .split(/\n\s*\n/)
    .map(paragraph =>
      paragraph
        .split('\n')
        .flatMap((line, index): AdfInline[] => [
          ...(index > 0 ? [{ type: 'hardBreak' as const }] : []),
          ...adfLine(line),
        ])
    )
    .filter(content => content.some(node => node.type === 'text'));
  return {
    type: 'doc',
    version: 1,
    // Jira rejects paragraphs with an empty content array as invalid ADF.
    content: (paragraphs.length ? paragraphs : [[{ type: 'text', text: '\u00a0' }]]).map(
      content => ({ type: 'paragraph', content })
    ),
  };
}

export function parseJiraRetryAfterMs(
  value: string | null | undefined,
  nowMs = Date.now()
): number | undefined {
  const raw = value?.trim();
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(Math.max(Math.ceil(seconds * 1000), 1000), 24 * 60 * 60_000);
  }

  const retryAt = Date.parse(raw);
  if (!Number.isFinite(retryAt)) return undefined;
  return Math.min(Math.max(retryAt - nowMs, 1000), 24 * 60 * 60_000);
}

async function jiraRequest<T>(
  config: JiraConfigForRequest,
  path: string,
  init: RequestInit = {}
): Promise<T> {
  let response: Response;
  const controller = new AbortController();
  let timedOut = false;
  const upstreamSignal = init.signal;
  const abortFromUpstream = () => controller.abort(upstreamSignal?.reason);
  const timeout = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, JIRA_REQUEST_TIMEOUT_MS);

  if (upstreamSignal?.aborted) {
    abortFromUpstream();
  } else {
    upstreamSignal?.addEventListener('abort', abortFromUpstream, { once: true });
  }

  try {
    const requestUrl = `${config.baseUrl}${path}`;
    if (new URL(requestUrl).protocol !== 'https:') {
      throw new Error('Jira URL must use HTTPS.');
    }
    response = await safeOutboundFetch(requestUrl, {
      ...init,
      // Never forward Jira credentials to an HTTP redirect target.
      redirect: 'error',
      signal: controller.signal,
      headers: {
        Authorization: authHeader(config),
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    const cause = timedOut
      ? new Error(`Jira request timed out after ${JIRA_REQUEST_TIMEOUT_MS}ms.`)
      : error;
    throw integrationProviderError({
      provider: 'jira',
      operation: `${init.method || 'GET'} ${path}`,
      cause,
    });
  } finally {
    clearTimeout(timeout);
    upstreamSignal?.removeEventListener('abort', abortFromUpstream);
  }

  if (!response.ok) {
    const body = await response.text().catch(() => '');
    throw integrationProviderError({
      provider: 'jira',
      operation: `${init.method || 'GET'} ${path}`,
      status: response.status,
      retryAfterMs: parseJiraRetryAfterMs(response.headers.get('retry-after')),
      cause: body
        ? new Error(
            `Jira request failed (${response.status}) with a provider response body.${jiraErrorFieldSuffix(body)}`
          )
        : new Error(`Jira request failed (${response.status}).`),
    });
  }

  return (await response.json()) as T;
}

/**
 * Names (never values) of the fields Jira rejected, e.g. " Fields: issuetype,components."
 * so callers can tell a bad issue type from a bad component without exposing content.
 */
function jiraErrorFieldSuffix(body: string): string {
  try {
    const parsed = JSON.parse(body) as { errors?: unknown };
    if (!parsed.errors || typeof parsed.errors !== 'object') return '';
    const fields = Object.keys(parsed.errors)
      .filter(field => /^[A-Za-z0-9_.-]{1,64}$/.test(field))
      .slice(0, 10);
    return fields.length ? ` Fields: ${fields.join(',')}.` : '';
  } catch {
    return '';
  }
}

export async function getDecryptedJiraConfig(): Promise<JiraConfigForRequest | null> {
  const config = await prisma.jiraConfig.findUnique({
    where: { id: 'default' },
    select: {
      baseUrl: true,
      userEmail: true,
      apiTokenEncrypted: true,
      enabled: true,
    },
  });

  if (!config?.enabled) return null;

  return {
    baseUrl: normalizeJiraBaseUrl(config.baseUrl),
    userEmail: config.userEmail,
    apiToken: await decrypt(config.apiTokenEncrypted),
  };
}

function jiraNotConfigured(): AppError {
  return new AppError({
    code: 'INTEGRATION_DISABLED',
    userMessage: 'Jira is not configured or is disabled.',
    action: 'Configure and enable Jira before using Jira workflows.',
    details: { provider: 'jira' },
  });
}

export async function testJiraConnection(config: JiraConfigForRequest): Promise<{
  accountId?: string;
  displayName?: string;
  emailAddress?: string;
}> {
  return jiraRequest(config, '/rest/api/3/myself');
}

export async function createJiraIssue(input: CreateJiraIssueInput): Promise<JiraIssueSummary> {
  const config = await getDecryptedJiraConfig();
  if (!config) {
    throw jiraNotConfigured();
  }

  const payload = {
    fields: {
      project: { key: input.projectKey },
      issuetype: { name: input.issueType },
      summary: input.summary.slice(0, 255),
      description: toADF(input.description ?? ''),
      labels: input.labels ?? [],
      ...(input.component ? { components: [{ name: input.component }] } : {}),
    },
  };

  const created = await jiraRequest<JiraCreateIssueResponse>(config, '/rest/api/3/issue', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

  // Fetch actual issue fields so newly created issues have their true Jira status (e.g. 'To Do', 'Open')
  // instead of a hardcoded placeholder like 'Created'.
  try {
    const issue = await jiraRequest<JiraIssueResponse>(
      config,
      `/rest/api/3/issue/${encodeURIComponent(created.key)}?fields=status,assignee`
    );
    return {
      id: created.id,
      key: created.key,
      url: jiraIssueUrl(config.baseUrl, created.key),
      status: issue.fields?.status?.name ?? 'Open',
      assignee: issue.fields?.assignee?.displayName ?? issue.fields?.assignee?.emailAddress,
      statusCategoryKey: issue.fields?.status?.statusCategory?.key,
      statusCategoryName: issue.fields?.status?.statusCategory?.name,
    };
  } catch (error) {
    logger.warn('Could not fetch newly created Jira issue details, falling back to Open status', {
      key: created.key,
      error: error instanceof Error ? error.message : String(error),
    });
    return {
      id: created.id,
      key: created.key,
      url: jiraIssueUrl(config.baseUrl, created.key),
      status: 'Open',
    };
  }
}

export async function getJiraIssue(issueKeyOrId: string): Promise<JiraIssueSummary> {
  const config = await getDecryptedJiraConfig();
  if (!config) {
    throw jiraNotConfigured();
  }

  const issue = await jiraRequest<JiraIssueResponse>(
    config,
    `/rest/api/3/issue/${encodeURIComponent(issueKeyOrId)}?fields=status,assignee`
  );

  return {
    id: issue.id,
    key: issue.key,
    url: jiraIssueUrl(config.baseUrl, issue.key),
    status: issue.fields?.status?.name,
    assignee: issue.fields?.assignee?.displayName ?? issue.fields?.assignee?.emailAddress,
    statusCategoryKey: issue.fields?.status?.statusCategory?.key,
    statusCategoryName: issue.fields?.status?.statusCategory?.name,
  };
}

/** Reconcile an ambiguous create using a machine-generated, exact label. */
export async function findJiraIssueByCorrelationLabel(
  label: string
): Promise<JiraIssueSummary | null> {
  if (!/^[A-Za-z0-9_-]{1,255}$/.test(label)) {
    throw new Error('Invalid Jira correlation label');
  }
  const config = await getDecryptedJiraConfig();
  if (!config) throw jiraNotConfigured();
  const jql = encodeURIComponent(`labels = "${label}" ORDER BY created DESC`);
  const result = await jiraRequest<JiraSearchResponse>(
    config,
    `/rest/api/3/search/jql?jql=${jql}&fields=status,assignee&maxResults=2`
  );
  const issue = result.issues?.[0];
  if (!issue) return null;
  return {
    id: issue.id,
    key: issue.key,
    url: jiraIssueUrl(config.baseUrl, issue.key),
    status: issue.fields?.status?.name,
    assignee: issue.fields?.assignee?.displayName ?? issue.fields?.assignee?.emailAddress,
    statusCategoryKey: issue.fields?.status?.statusCategory?.key,
    statusCategoryName: issue.fields?.status?.statusCategory?.name,
  };
}

export async function addJiraComment(issueKeyOrId: string, commentText: string): Promise<void> {
  const config = await getDecryptedJiraConfig();
  if (!config) throw jiraNotConfigured();

  const payload = {
    body: toADF(commentText),
  };

  await jiraRequest(config, `/rest/api/3/issue/${encodeURIComponent(issueKeyOrId)}/comment`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function hasJiraCommentMarker(issueKeyOrId: string, marker: string): Promise<boolean> {
  if (!/^opsknight-comment-[A-Za-z0-9_-]{1,200}$/.test(marker))
    throw new Error('Invalid Jira comment marker');
  const config = await getDecryptedJiraConfig();
  if (!config) throw jiraNotConfigured();
  const result = await jiraRequest<{ comments?: Array<{ body?: unknown }> }>(
    config,
    `/rest/api/3/issue/${encodeURIComponent(issueKeyOrId)}/comment?maxResults=100&orderBy=-created`
  );
  return (result.comments ?? []).some(comment =>
    JSON.stringify(comment.body ?? '').includes(marker)
  );
}
