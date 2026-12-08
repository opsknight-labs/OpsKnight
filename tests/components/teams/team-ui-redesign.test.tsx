import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const refreshMock = vi.fn();
const pushMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: refreshMock, push: pushMock }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/UserAvatar', () => ({
  default: ({ name }: { name: string }) => <span data-testid="avatar">{name[0]}</span>,
}));

import TeamAssignServicesModal from '@/components/teams/TeamAssignServicesModal';
import TeamDirectoryList from '@/components/teams/TeamDirectoryList';
import TeamLeadBadge from '@/components/teams/TeamLeadBadge';
import TeamOwnedServicesGrid from '@/components/teams/TeamOwnedServicesGrid';
import EditTeamForm from '@/app/(app)/teams/[id]/EditTeamForm';

const sampleTeams = [
  {
    id: 'team-1',
    name: 'Core Platform',
    description: 'Platform infrastructure and API gateways.',
    teamLead: { id: 'u1', name: 'Alex Vance' },
    members: [
      { userId: 'u1', role: 'OWNER', user: { id: 'u1', name: 'Alex Vance' } },
      { userId: 'u2', role: 'MEMBER', user: { id: 'u2', name: 'Sarah Chen' } },
    ],
    services: [
      { id: 'svc-1', name: 'Edge Gateway' },
      { id: 'svc-2', name: 'Billing API' },
    ],
    _count: { members: 2, services: 2 },
  },
];

describe('Teams UI redesign', () => {
  beforeEach(() => {
    window.localStorage.clear();
    refreshMock.mockClear();
    pushMock.mockClear();
  });

  it('hides table column and density controls when switching TeamDirectoryList to Card view', () => {
    render(
      <TeamDirectoryList
        teams={sampleTeams}
        filterCounts={{ total: 1, configured: 1, needsLead: 0 }}
      />
    );

    expect(screen.getByRole('button', { name: /Columns/ })).toBeInTheDocument();
    expect(screen.getByRole('group', { name: 'Row density' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Edge Gateway' })).toBeInTheDocument();
    expect(screen.getByText('+1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Card view' }));

    expect(screen.queryByRole('button', { name: /Columns/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Row density' })).not.toBeInTheDocument();
  });

  it('renders accessible checkbox rows and live filtering inside TeamAssignServicesModal', async () => {
    const assignAction = vi.fn().mockResolvedValue(undefined);
    render(
      <TeamAssignServicesModal
        teamId="team-1"
        teamName="Core Platform"
        availableServices={[
          { id: 'svc-1', name: 'AP-South Ingestion', team: null },
          { id: 'svc-2', name: 'Billing Settlement', team: { name: 'Payments' } },
        ]}
        canManage
        assignServicesAction={assignAction}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Assign Services' }));
    const searchInput = await screen.findByRole('textbox', { name: 'Filter available services' });
    fireEvent.change(searchInput, { target: { value: 'Billing' } });

    expect(screen.queryByRole('checkbox', { name: /AP-South Ingestion/ })).not.toBeInTheDocument();
    const billingOption = screen.getByRole('checkbox', { name: /Billing Settlement/ });
    expect(billingOption).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(billingOption);
    expect(billingOption).toHaveAttribute('aria-checked', 'true');

    const submitButton = screen.getByRole('button', { name: 'Assign (1)' });
    fireEvent.click(submitButton);
    await waitFor(() => expect(assignAction).toHaveBeenCalledWith('team-1', ['svc-2']));
  });

  it('renders owned services with live status, policy label, and open incident badge', () => {
    render(
      <TeamOwnedServicesGrid
        teamId="team-1"
        services={[
          {
            id: 'svc-1',
            name: 'Checkout API',
            description: 'Storefront checkout service',
            status: 'CRITICAL',
            policy: { id: 'pol-1', name: 'Tier-0 Escalation' },
            openIncidentCount: 3,
          },
        ]}
      />
    );

    expect(screen.getByText('Checkout API')).toBeInTheDocument();
    expect(screen.getByText('Tier-0 Escalation')).toBeInTheDocument();
    expect(screen.getByText('3 open')).toBeInTheDocument();
    expect(screen.getByText('Critical')).toBeInTheDocument();
  });

  it('renders TeamLeadBadge calmly without duplicate lead sub-pills', () => {
    const { rerender } = render(<TeamLeadBadge lead={{ id: 'u1', name: 'Alex Vance' }} />);
    expect(screen.getByText('Alex Vance')).toBeInTheDocument();
    expect(screen.getByText('· Lead')).toBeInTheDocument();

    rerender(<TeamLeadBadge lead={null} />);
    expect(screen.getByText('No lead')).toBeInTheDocument();
  });

  it('renders EditTeamForm with accessible combobox lead picker and multiline description', () => {
    render(
      <EditTeamForm
        team={{
          id: 'team-1',
          name: 'Core Platform',
          description: 'Owns core APIs.',
          teamLeadId: 'u1',
        }}
        members={[{ userId: 'u1', role: 'OWNER', user: { name: 'Alex Vance', status: 'ACTIVE' } }]}
        canUpdate
        updateTeamAction={vi.fn()}
      />
    );

    expect(screen.getByLabelText(/Team name/)).toHaveValue('Core Platform');
    expect(screen.getByRole('combobox', { name: 'Team lead' })).toBeInTheDocument();
    const desc = screen.getByLabelText('Description');
    expect(desc.tagName).toBe('TEXTAREA');
    expect(desc).toHaveValue('Owns core APIs.');
  });
});
