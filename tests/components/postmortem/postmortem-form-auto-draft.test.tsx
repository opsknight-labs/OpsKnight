import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import PostmortemForm from '@/components/PostmortemForm';
import { deriveJiraCapability } from '@/lib/jira-capabilities';
import { generatePostmortemDraft } from '@/app/(app)/postmortems/actions';
import { draftPostmortemWithAiAction } from '@/app/(app)/postmortems/ai-actions';
import { getPostmortemAssistAction } from '@/app/(app)/postmortems/intelligence-actions';
import { notify as toast } from '@/lib/toast';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/contexts/TimezoneContext', () => ({
  useTimezone: () => ({ userTimeZone: 'UTC' }),
}));
vi.mock('@/lib/toast', () => ({
  notify: { success: vi.fn(), error: vi.fn(), info: vi.fn() },
}));
vi.mock('@/app/(app)/postmortems/actions', () => ({
  upsertPostmortem: vi.fn(),
  generatePostmortemDraft: vi.fn(),
}));
vi.mock('@/app/(app)/postmortems/ai-actions', () => ({ draftPostmortemWithAiAction: vi.fn() }));
vi.mock('@/app/(app)/postmortems/intelligence-actions', () => ({
  getPostmortemAssistAction: vi.fn().mockResolvedValue(null),
  // The action-item suggestions fire on a debounce timer that can outlive a test.
  suggestForActionItemDraftAction: vi.fn().mockResolvedValue(null),
}));

const jiraCapability = deriveJiraCapability({
  workspaceState: 'ENABLED',
  canManage: true,
  serviceMapped: true,
  syncEnabled: true,
  rawEnabled: true,
});

const draft = {
  summary: 'Generated summary',
  rootCause: 'Generated root cause',
  resolution: 'Generated resolution',
  lessons: 'Generated lessons',
  timeline: [],
  impact: {},
};

function renderForm(initialData?: { id: string; title: string; summary?: string }) {
  render(
    <PostmortemForm
      incidentId="inc-1"
      initialData={initialData}
      jiraCapability={jiraCapability}
      resolvedIncidents={[
        { id: 'inc-1', title: 'DB down', resolvedAt: null, service: { name: 'Database' } },
      ]}
    />
  );
}

describe('PostmortemForm Auto-Draft', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(generatePostmortemDraft).mockResolvedValue(draft as never);
  });

  it('drafts straight away when nothing has been written', async () => {
    renderForm();

    fireEvent.click(screen.getByRole('button', { name: /auto-draft/i }));

    await waitFor(() => expect(generatePostmortemDraft).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Replace what you have written?')).not.toBeInTheDocument();
  });

  it('asks before replacing content, and keeps it when the user declines', async () => {
    renderForm({ id: 'pm-1', title: 'DB outage', summary: 'My own summary' });

    fireEvent.click(screen.getByRole('button', { name: /auto-draft/i }));
    fireEvent.click(await screen.findByRole('button', { name: /keep my content/i }));

    expect(generatePostmortemDraft).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('My own summary')).toBeInTheDocument();
  });

  it('replaces the content once the user confirms', async () => {
    renderForm({ id: 'pm-1', title: 'DB outage', summary: 'My own summary' });

    fireEvent.click(screen.getByRole('button', { name: /auto-draft/i }));
    fireEvent.click(await screen.findByRole('button', { name: /replace with draft/i }));

    await waitFor(() => expect(generatePostmortemDraft).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByDisplayValue('Generated summary')).toBeInTheDocument());
  });

  it('disables Draft with AI during incident lookup, populates blank Title, and toasts on empty AI draft', async () => {
    let resolveAssist!: (value: null) => void;
    vi.mocked(getPostmortemAssistAction).mockImplementationOnce(
      () =>
        new Promise(resolve => {
          resolveAssist = resolve;
        })
    );
    vi.mocked(draftPostmortemWithAiAction)
      .mockResolvedValueOnce({
        ok: true,
        draft: {
          summary: '',
          rootCause: '',
          resolution: '',
          lessons: '',
          impact: '',
          actionItems: [],
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        draft: {
          summary: 'AI summary',
          rootCause: 'DB lock',
          resolution: 'Restarted pool',
          lessons: 'Add lock timeout',
          impact: '',
          actionItems: [],
        },
      });

    render(
      <PostmortemForm
        incidentId=""
        aiDraftAvailable
        jiraCapability={jiraCapability}
        resolvedIncidents={[
          { id: 'inc-1', title: 'DB down', resolvedAt: null, service: { name: 'Database' } },
        ]}
      />
    );

    fireEvent.click(screen.getByText(/select a resolved incident/i).closest('button')!);
    fireEvent.click(await screen.findByRole('option', { name: /DB down \(Database\)/ }));

    const loadingButtons = screen.getAllByRole('button', { name: /loading incident/i });
    expect(loadingButtons.length).toBeGreaterThanOrEqual(1);
    for (const button of loadingButtons) expect(button).toBeDisabled();

    resolveAssist(null);
    const draftWithAi = await screen.findByRole('button', { name: /draft with ai/i });
    await waitFor(() => expect(draftWithAi).not.toBeDisabled());

    fireEvent.click(draftWithAi);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/could not generate draft/i))
    );
    expect(screen.getByLabelText(/^title/i)).toHaveValue('');

    fireEvent.click(screen.getByRole('button', { name: /draft with ai/i }));
    await waitFor(() => expect(screen.getByDisplayValue('AI summary')).toBeInTheDocument());
    expect(screen.getByLabelText(/^title/i)).toHaveValue('Postmortem: DB down');
  });
});
