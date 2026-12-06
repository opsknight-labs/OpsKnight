import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  error: vi.fn(),
  preview: vi.fn(),
  escalate: vi.fn(),
  options: vi.fn(),
  showToast: vi.fn(),
}));
vi.mock('@/hooks/use-product-notification', () => ({
  useToast: () => ({ showToast: mocks.showToast }),
}));
vi.mock('@/lib/toast', () => ({ notify: { error: mocks.error, success: vi.fn() } }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock('@/app/(app)/incidents/snooze-actions', () => ({ snoozeIncidentWithDuration: vi.fn() }));
vi.mock('@/app/(app)/incidents/jira/actions', () => ({
  createJiraIssueFromIncident: vi.fn(),
  linkJiraIssueToIncident: vi.fn(),
  unlinkJiraIssueFromIncident: vi.fn(),
  syncIncidentJiraIssue: vi.fn(),
}));
vi.mock('@/components/incident/war-room/WarRoomLauncher', () => ({ WarRoomLauncher: () => null }));
vi.mock('@/components/incident/ResolveIncidentModal', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/SnoozeDurationDialog', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/IncidentTags', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/StatusUpdateAction', () => ({ default: () => null }));
vi.mock('@/components/incident/detail/actions', () => ({
  previewIncidentEscalationDetail: mocks.preview,
  escalateIncidentDetail: mocks.escalate,
  listEscalationTargetOptions: mocks.options,
}));

import IncidentCommandBar from '@/components/incident/detail/IncidentCommandBar';

beforeEach(() => {
  mocks.options.mockResolvedValue({
    teams: [],
    schedules: [],
    policies: [],
    canPage: true,
    canSwitchPolicy: true,
  });
});

const noop = vi.fn();

function renderBar(overrides: Partial<React.ComponentProps<typeof IncidentCommandBar>>) {
  return render(
    <IncidentCommandBar
      incidentId="inc-1"
      currentStatus="OPEN"
      canManage
      canAcknowledge
      snoozedUntil={null}
      onAcknowledge={noop}
      onUnacknowledge={noop}
      onUnsnooze={noop}
      onSuppress={noop}
      onUnsuppress={noop}
      resolvingIncident={{} as never}
      postmortemHref="/postmortems/inc-1"
      postmortemExists={false}
      jiraCapability={{} as never}
      {...overrides}
    />
  );
}

beforeEach(() => mocks.error.mockReset());

it('shows a toast instead of throwing when acknowledging fails', async () => {
  const onAcknowledge = vi.fn().mockRejectedValue(new Error('Transition conflict'));
  renderBar({ onAcknowledge });

  fireEvent.click(screen.getAllByRole('button', { name: /^Acknowledge$/ })[0]);

  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
  expect(onAcknowledge).toHaveBeenCalledTimes(1);
});

it('shows a toast instead of throwing when Suppress from the overflow menu fails', async () => {
  const onSuppress = vi.fn().mockRejectedValue(new Error('Transition conflict'));
  renderBar({ onSuppress });

  // Radix opens its menu on pointerdown, not click.
  fireEvent.pointerDown(screen.getAllByRole('button', { name: 'More incident actions' })[0], {
    button: 0,
    ctrlKey: false,
  });
  fireEvent.click(await screen.findByRole('menuitem', { name: /Suppress/ }));

  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1));
  expect(onSuppress).toHaveBeenCalledTimes(1);
});

it('offers Reopen on a resolved incident (desktop bar and phone bottom bar) and sends the reason', async () => {
  const onReopen = vi.fn().mockResolvedValue({ ok: true, changed: true });
  renderBar({
    currentStatus: 'RESOLVED',
    onReopen,
    resolvingIncident: { id: 'inc-1', title: 'Checkout errors', service: { name: 'Payments' } },
    reopenAssignees: { users: [], teams: [] },
  });

  const buttons = screen.getAllByRole('button', { name: /Reopen/ });
  expect(buttons).toHaveLength(2);
  fireEvent.click(buttons[0]);
  fireEvent.change(await screen.findByLabelText(/Reason/), {
    target: { value: '  Errors are back  ' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Reopen Incident/ }));

  await waitFor(() => expect(onReopen).toHaveBeenCalledWith({ reason: 'Errors are back' }));
});

it('shows the server message when a reopen is refused', async () => {
  const onReopen = vi
    .fn()
    .mockResolvedValue({ ok: false, error: 'You do not have permission to reopen this incident.' });
  renderBar({
    currentStatus: 'RESOLVED',
    onReopen,
    resolvingIncident: { id: 'inc-1', title: 'Checkout errors', service: { name: 'Payments' } },
    reopenAssignees: { users: [], teams: [] },
  });

  fireEvent.click(screen.getAllByRole('button', { name: /Reopen/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Reopen Incident/ }));

  expect(await screen.findByText(/do not have permission to reopen/)).toBeTruthy();
  expect(mocks.showToast).toHaveBeenCalledWith(
    'You do not have permission to reopen this incident.',
    'error'
  );
});

it('says the chosen owner was not applied when someone else reopened first', async () => {
  const onReopen = vi.fn().mockResolvedValue({ ok: true, changed: false });
  renderBar({
    currentStatus: 'RESOLVED',
    onReopen,
    resolvingIncident: { id: 'inc-1', title: 'Checkout errors', service: { name: 'Payments' } },
    reopenAssignees: { users: [], teams: [{ id: 't1', name: 'Platform team' }] },
  });

  fireEvent.click(screen.getAllByRole('button', { name: /Reopen/ })[0]);
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /Assign to/ }));
  fireEvent.click(await screen.findByText('Platform team'));
  fireEvent.click(within(dialog).getByRole('button', { name: /Reopen Incident/ }));

  await waitFor(() => expect(onReopen).toHaveBeenCalledWith({ teamId: 't1' }));
  await waitFor(() =>
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.stringMatching(
        /already reopened by someone else; the owner you chose was not applied/
      ),
      'info'
    )
  );
});

it('hides Reopen from people who may not manage the incident', () => {
  renderBar({
    currentStatus: 'RESOLVED',
    canManage: false,
    canAcknowledge: true,
    onReopen: vi.fn(),
  });

  expect(screen.queryByRole('button', { name: /Reopen/ })).toBeNull();
});

it.each(['OPEN', 'ACKNOWLEDGED'] as const)(
  'offers Escalate on a %s incident (desktop bar and phone bottom bar)',
  currentStatus => {
    renderBar({ currentStatus, canEscalate: true });
    expect(screen.getAllByRole('button', { name: /^Escalate$/ })).toHaveLength(2);
  }
);

it.each(['RESOLVED', 'SNOOZED', 'SUPPRESSED'] as const)(
  'hides Escalate on a %s incident',
  currentStatus => {
    renderBar({ currentStatus, canEscalate: true });
    expect(screen.queryByRole('button', { name: /^Escalate$/ })).toBeNull();
  }
);

it('hides Escalate from people who may not escalate', () => {
  renderBar({ currentStatus: 'OPEN' });
  expect(screen.queryByRole('button', { name: /^Escalate$/ })).toBeNull();
});

const preview = {
  incidentId: 'inc-1',
  target: { type: 'NEXT_LEVEL' },
  eligible: true,
  reason: null,
  targetName: null,
  stepLabel: 'Level 2 of 3 (Payments primary)',
  delayMinutes: null,
  willUnacknowledge: true,
  recipients: [{ userId: 'u1', name: 'Ada', channels: ['EMAIL'], deferredChannels: ['SMS'] }],
  unreachable: [{ userId: 'u2', name: 'Bob' }],
};

it('previews the next level and escalates with a request key', async () => {
  mocks.preview.mockResolvedValue({ ok: true, preview });
  mocks.escalate.mockResolvedValue({
    ok: true,
    requested: true,
    escalated: true,
    message: 'Escalated',
  });
  renderBar({ currentStatus: 'ACKNOWLEDGED', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);

  expect(await screen.findByText('Level 2 of 3 (Payments primary)')).toBeTruthy();
  expect(screen.getByText(/acknowledgement is withdrawn/)).toBeTruthy();
  expect(screen.getByText(/held by quiet hours: SMS/)).toBeTruthy();
  expect(screen.getByText(/reached: Bob/)).toBeTruthy();
  expect(mocks.preview).toHaveBeenCalledWith('inc-1', { type: 'NEXT_LEVEL' });

  const dialog = screen.getByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: /^Escalate$/ }));
  await waitFor(() =>
    expect(mocks.escalate).toHaveBeenCalledWith('inc-1', { type: 'NEXT_LEVEL' }, expect.any(String))
  );
});

it('blocks confirming when the preview says nobody would be paged', async () => {
  mocks.preview.mockResolvedValue({
    ok: true,
    preview: { ...preview, eligible: false, reason: 'No next level.' },
  });
  renderBar({ currentStatus: 'OPEN', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);

  expect(await screen.findByText('No next level.')).toBeTruthy();
  const confirm = within(screen.getByRole('dialog')).getByRole('button', { name: /^Escalate$/ });
  expect((confirm as HTMLButtonElement).disabled).toBe(true);
});

it('shows the server message when an escalation is refused', async () => {
  mocks.preview.mockResolvedValue({ ok: true, preview });
  mocks.escalate.mockResolvedValue({ ok: false, error: 'Someone just changed this incident.' });
  renderBar({ currentStatus: 'OPEN', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);
  await screen.findByText('Level 2 of 3 (Payments primary)');
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /^Escalate$/ }));

  expect(await screen.findByText('Someone just changed this incident.')).toBeTruthy();
});

it('offers only the next level to someone who may escalate but not manage', async () => {
  mocks.options.mockResolvedValue({
    teams: [],
    schedules: [],
    policies: [],
    canPage: false,
    canSwitchPolicy: false,
  });
  mocks.preview.mockResolvedValue({ ok: true, preview });
  renderBar({ currentStatus: 'OPEN', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);
  await screen.findByText('Level 2 of 3 (Payments primary)');
  await waitFor(() => expect(mocks.options).toHaveBeenCalled());
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('radio', { name: /next level/ })).toBeTruthy();
  expect(within(dialog).queryByRole('radio', { name: /Page a person/ })).toBeNull();
  expect(within(dialog).queryByRole('radio', { name: /Switch escalation policy/ })).toBeNull();
});

it('keeps the snooze "resumes in" countdown ticking', () => {
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    renderBar({
      currentStatus: 'SNOOZED',
      snoozedUntil: new Date('2026-01-01T00:10:00Z'),
    });
    expect(screen.getAllByText(/resumes in 10m/).length).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(5 * 60_000);
    });
    expect(screen.getAllByText(/resumes in 5m/).length).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

it('asks for confirmation before unlinking a Jira issue', async () => {
  const { unlinkJiraIssueFromIncident } = await import('@/app/(app)/incidents/jira/actions');
  vi.mocked(unlinkJiraIssueFromIncident).mockResolvedValue({ success: true });
  renderBar({
    jira: {
      links: [
        {
          id: 'link-1',
          externalKey: 'OPS-1',
          externalUrl: 'https://acme.atlassian.net/browse/OPS-1',
          externalStatus: 'To Do',
          externalAssignee: null,
          syncState: 'SYNCED',
          lastSyncedAt: null,
        },
      ],
      enabled: true,
      serviceMapped: true,
      serviceSettingsHref: '/services/svc-1',
    },
    jiraCapability: {
      serviceMapped: true,
      showOperationalJira: true,
      canUnlink: true,
      canSync: false,
      canCreate: false,
      canLink: false,
    } as never,
  });

  fireEvent.click(screen.getAllByRole('button', { name: /Jira issues: OPS-1/ })[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Manage/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Unlink Jira issue OPS-1' }));
  expect(unlinkJiraIssueFromIncident).not.toHaveBeenCalled();

  fireEvent.click(await screen.findByRole('button', { name: 'Unlink' }));
  await waitFor(() => expect(unlinkJiraIssueFromIncident).toHaveBeenCalledWith('link-1', 'inc-1'));
});

it("marks the incident's current policy and will not switch to it", async () => {
  mocks.options.mockResolvedValue({
    teams: [],
    schedules: [],
    policies: [
      { id: 'p-gh', name: 'github policy' },
      { id: 'p-cur', name: 'Payments' },
    ],
    currentPolicyId: 'p-cur',
    canPage: true,
    canSwitchPolicy: true,
  });
  mocks.preview.mockResolvedValue({ ok: true, preview });
  renderBar({ currentStatus: 'OPEN', canEscalate: true });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(await within(dialog).findByRole('radio', { name: /Switch escalation policy/ }));
  const select = within(dialog).getByLabelText('Escalation policy') as HTMLSelectElement;
  await within(dialog).findByRole('option', { name: 'Payments (current)' });
  expect(select.value).toBe('');
  expect(
    (within(dialog).getByRole('option', { name: 'Payments (current)' }) as HTMLOptionElement)
      .disabled
  ).toBe(true);
});

it('says an in-app-only page reached nobody by phone or email', async () => {
  mocks.preview.mockResolvedValue({
    ok: true,
    preview: {
      ...preview,
      target: { type: 'USER', userId: 'u3' },
      stepLabel: null,
      targetName: 'Dushyant',
      willUnacknowledge: false,
      recipients: [{ userId: 'u3', name: 'Dushyant', channels: [], deferredChannels: [] }],
      unreachable: [{ userId: 'u3', name: 'Dushyant', reason: 'in-app only' }],
    },
  });
  mocks.escalate.mockResolvedValue({
    ok: true,
    requested: true,
    escalated: true,
    message: 'Paged “Dushyant” (1 person).',
  });
  renderBar({
    currentStatus: 'OPEN',
    canEscalate: true,
    escalationUsers: [{ id: 'u3', name: 'Dushyant' }],
  });

  fireEvent.click(screen.getAllByRole('button', { name: /^Escalate$/ })[0]);
  const dialog = screen.getByRole('dialog');
  fireEvent.click(await within(dialog).findByRole('radio', { name: /Page a person/ }));
  fireEvent.change(within(dialog).getByLabelText('Person'), { target: { value: 'u3' } });
  await within(dialog).findByRole('list', { name: 'Will be notified' });
  // The person is named in the list, not again as a heading.
  expect(within(dialog).queryByText('Dushyant', { selector: 'p' })).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: /^Escalate$/ }));

  await waitFor(() =>
    expect(mocks.showToast).toHaveBeenCalledWith(
      expect.stringMatching(/^Notified Dushyant in the app only/),
      'info'
    )
  );
});

it('shows both Acknowledge and Resolve on the mobile bottom sticky bar for OPEN incidents', () => {
  const { container } = renderBar({
    currentStatus: 'OPEN',
    canAcknowledge: true,
    canResolve: true,
  });

  const mobileBar = container.querySelector('[data-mobile-command-bar]') as HTMLElement;
  expect(mobileBar).not.toBeNull();
  const mobileAck = within(mobileBar).getByRole('button', { name: 'Acknowledge' });
  expect(mobileAck).toBeDefined();
  expect(mobileAck.className).toContain('bg-amber-700');
  expect(within(mobileBar).getByRole('button', { name: 'Resolve' })).toBeDefined();

  const desktopAck = container.querySelector('[data-incident-action="acknowledge"]') as HTMLElement;
  expect(desktopAck.className).toContain('bg-amber-700');
});
