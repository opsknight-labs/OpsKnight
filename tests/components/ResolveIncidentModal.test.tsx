import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import ResolveIncidentModal from '@/components/incident/ResolveIncidentModal';
import { resolveIncidentWithNote } from '@/app/(app)/incidents/actions';
import { draftIncidentResolutionAction } from '@/app/(app)/incidents/resolution-draft-action';
import {
  SQUIRE_CELEBRATE_EVENT,
  type SquireCelebrationDetail,
} from '@/components/squire/squire-bus';

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
}));

const mockNotifySuccess = vi.hoisted(() => vi.fn());
vi.mock('@/lib/toast', () => ({
  notify: { success: mockNotifySuccess, error: vi.fn(), warning: vi.fn(), info: vi.fn() },
}));

vi.mock('@/app/(app)/incidents/actions', () => ({
  resolveIncidentWithNote: vi.fn(),
}));

vi.mock('@/app/(app)/incidents/resolution-draft-action', () => ({
  draftIncidentResolutionAction: vi.fn(),
}));

describe('ResolveIncidentModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const testIncident = {
    id: 'inc-1234567890',
    title: 'High CPU utilization on worker pool',
    service: { name: 'Worker Service' },
  };

  it('renders modal with incident details and disabled resolve button when note is empty', () => {
    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);

    expect(screen.getByRole('heading', { name: /resolve incident/i })).toBeDefined();
    expect(screen.getByText('High CPU utilization on worker pool')).toBeDefined();
    expect(screen.getByText('Worker Service')).toBeDefined();

    const submitBtn = screen.getByRole('button', { name: /resolve incident/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);
  });

  it('enables submit button only when note is at least 10 characters', () => {
    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);

    const textarea = screen.getByRole('textbox', { name: /resolution note/i });
    const submitBtn = screen.getByRole('button', { name: /resolve incident/i });

    // Type 8 characters (too short)
    fireEvent.change(textarea, { target: { value: 'Fixed it' } });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/2 more chars needed/i)).toBeDefined();

    // Type 15 characters (valid)
    fireEvent.change(textarea, { target: { value: 'Scaled worker pods to 5 replicas' } });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(false);
  });

  it('submits resolution note and triggers actions and callbacks on success', async () => {
    vi.mocked(resolveIncidentWithNote).mockResolvedValue({ replayed: false, changed: true });
    const onOpenChange = vi.fn();
    const onSuccess = vi.fn();
    const celebrations: SquireCelebrationDetail[] = [];
    const onCelebrate = (e: Event) =>
      celebrations.push((e as CustomEvent<SquireCelebrationDetail>).detail);
    window.addEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);

    try {
      render(
        <ResolveIncidentModal
          incident={testIncident}
          open={true}
          onOpenChange={onOpenChange}
          onSuccess={onSuccess}
        />
      );

      const textarea = screen.getByRole('textbox', { name: /resolution note/i });
      fireEvent.change(textarea, {
        target: { value: 'Scaled worker pool replicas to resolve CPU saturation.' },
      });

      const submitBtn = screen.getByRole('button', { name: /resolve incident/i });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(resolveIncidentWithNote).toHaveBeenCalledWith(
          'inc-1234567890',
          'Scaled worker pool replicas to resolve CPU saturation.'
        );
        expect(mockNotifySuccess).toHaveBeenCalledWith(
          expect.stringContaining('resolved successfully')
        );
        expect(onOpenChange).toHaveBeenCalledWith(false);
        expect(onSuccess).toHaveBeenCalledWith('inc-1234567890');
        expect(celebrations).toEqual([
          { reason: 'resolved', incidentId: 'inc-1234567890', count: 1 },
        ]);
      });
    } finally {
      window.removeEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);
    }
  });

  it('displays error if resolve action fails', async () => {
    vi.mocked(resolveIncidentWithNote).mockRejectedValue(new Error('Database network timeout'));

    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);

    const textarea = screen.getByRole('textbox', { name: /resolution note/i });
    fireEvent.change(textarea, {
      target: { value: 'Patched DNS config to resolve reachability.' },
    });

    const submitBtn = screen.getByRole('button', { name: /resolve incident/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(screen.getByText('Database network timeout')).toBeDefined();
    });
  });

  it('offers to start the postmortem next, on by default for P1, and opens it after resolving', async () => {
    vi.mocked(resolveIncidentWithNote).mockResolvedValue({ replayed: false, changed: true });
    render(
      <ResolveIncidentModal
        incident={{
          ...testIncident,
          priority: 'P1',
          postmortemHref: '/postmortems/inc-1234567890',
        }}
        open={true}
        onOpenChange={vi.fn()}
      />
    );
    const option = screen.getByRole('checkbox', { name: /start the postmortem next/i });
    expect(option).toBeChecked();
    fireEvent.change(screen.getByRole('textbox', { name: /resolution note/i }), {
      target: { value: 'Rolled back v2.41.0 and confirmed recovery.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /resolve incident/i }));
    await waitFor(() => expect(router.push).toHaveBeenCalledWith('/postmortems/inc-1234567890'));
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it('skips celebration when the incident was already resolved concurrently', async () => {
    vi.mocked(resolveIncidentWithNote).mockResolvedValue({ replayed: false, changed: false });
    const celebrations: SquireCelebrationDetail[] = [];
    const onCelebrate = (e: Event) =>
      celebrations.push((e as CustomEvent<SquireCelebrationDetail>).detail);
    window.addEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);

    try {
      render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);
      fireEvent.change(screen.getByRole('textbox', { name: /resolution note/i }), {
        target: { value: 'Confirmed service healthy after concurrent resolve.' },
      });
      fireEvent.click(screen.getByRole('button', { name: /resolve incident/i }));

      await waitFor(() => expect(resolveIncidentWithNote).toHaveBeenCalled());
      expect(celebrations).toEqual([]);
    } finally {
      window.removeEventListener(SQUIRE_CELEBRATE_EVENT, onCelebrate);
    }
  });

  it('starts each opening unchecked instead of keeping the last choice', () => {
    const incident = { ...testIncident, priority: 'P3', postmortemHref: '/postmortems/x' };
    const { rerender } = render(
      <ResolveIncidentModal incident={incident} open={true} onOpenChange={vi.fn()} />
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /start the postmortem next/i }));
    expect(screen.getByRole('checkbox', { name: /start the postmortem next/i })).toBeChecked();
    rerender(<ResolveIncidentModal incident={incident} open={false} onOpenChange={vi.fn()} />);
    rerender(<ResolveIncidentModal incident={incident} open={true} onOpenChange={vi.fn()} />);
    expect(screen.getByRole('checkbox', { name: /start the postmortem next/i })).not.toBeChecked();
  });

  it('does not offer the postmortem without a link (viewer cannot write it)', () => {
    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);
    expect(screen.queryByRole('checkbox', { name: /start the postmortem next/i })).toBeNull();
  });

  it('drafts an editable resolution note from timeline without auto-submitting', async () => {
    vi.mocked(draftIncidentResolutionAction).mockResolvedValue({
      ok: true,
      source: 'timeline',
      text: 'Resolved "High CPU utilization on worker pool" on Worker Service after 18m.',
    });

    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /draft from timeline/i }));

    await waitFor(() => {
      expect(draftIncidentResolutionAction).toHaveBeenCalledWith('inc-1234567890');
      const textarea = screen.getByRole('textbox', {
        name: /resolution note/i,
      }) as HTMLTextAreaElement;
      expect(textarea.value).toContain('Resolved "High CPU utilization on worker pool"');
      expect(screen.getByText(/0 tokens/i)).toBeDefined();
    });
    expect(resolveIncidentWithNote).not.toHaveBeenCalled();
  });

  it('shows inline feedback when timeline drafting fails', async () => {
    vi.mocked(draftIncidentResolutionAction).mockResolvedValue({
      ok: false,
      message: 'Incident not found or outside your visibility scope.',
    });

    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /draft from timeline/i }));

    await waitFor(() => {
      expect(
        screen.getByText('Incident not found or outside your visibility scope.')
      ).toBeDefined();
    });
  });

  it('preserves manual edits if the operator types while drafting is in flight', async () => {
    let resolveDraft!: (val: { ok: true; source: 'timeline'; text: string }) => void;
    vi.mocked(draftIncidentResolutionAction).mockReturnValue(
      new Promise(resolve => {
        resolveDraft = resolve;
      })
    );

    render(<ResolveIncidentModal incident={testIncident} open={true} onOpenChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: /draft from timeline/i }));
    const textarea = screen.getByRole('textbox', {
      name: /resolution note/i,
    }) as HTMLTextAreaElement;

    fireEvent.change(textarea, { target: { value: 'Manual operator root cause note.' } });
    expect(textarea.value).toBe('Manual operator root cause note.');

    resolveDraft({
      ok: true,
      source: 'timeline',
      text: 'Late timeline draft that must not overwrite manual edits.',
    });

    await waitFor(() => {
      expect(textarea.value).toBe('Manual operator root cause note.');
      expect(screen.queryByText(/Drafted from timeline/i)).toBeNull();
    });
  });
});
