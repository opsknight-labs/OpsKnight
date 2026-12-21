import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TeamMemberRosterTable from '@/components/teams/TeamMemberRosterTable';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/components/UserAvatar', () => ({ default: () => null }));

const owner = (id: string, name: string, status: string) => ({
  id: `m-${id}`,
  userId: id,
  role: 'OWNER',
  receiveTeamNotifications: true,
  user: { id, name, email: `${id}@example.com`, status },
});

describe('TeamMemberRosterTable sole-owner guard', () => {
  it('counts only active owners, like the server', () => {
    render(
      <TeamMemberRosterTable
        members={[owner('alice', 'Alice', 'ACTIVE'), owner('bob', 'Bob', 'DISABLED')]}
        teamId="team-1"
        ownerCount={1}
        canManageMembers
        canManageNotifications
        canAssignOwnerAdmin
        updateMemberRole={vi.fn()}
        updateMemberNotifications={vi.fn()}
        removeMember={vi.fn()}
      />
    );
    const removeButtons = screen.getAllByTitle(/Cannot remove the sole team owner|Remove member/);
    const byTitle = removeButtons.map(button => [
      button.getAttribute('title'),
      (button as HTMLButtonElement).disabled,
    ]);
    // Alice is the only active owner; removing the disabled Bob leaves her in place.
    expect(byTitle).toEqual([
      ['Cannot remove the sole team owner', true],
      ['Remove member', false],
    ]);
  });

  it('allows setting a sole active owner as team lead directly', async () => {
    const designateLead = vi.fn().mockResolvedValue({});
    render(
      <TeamMemberRosterTable
        members={[owner('alice', 'Alice', 'ACTIVE')]}
        teamId="team-1"
        ownerCount={1}
        canManageMembers
        canManageNotifications
        canAssignOwnerAdmin
        updateMemberRole={vi.fn()}
        updateMemberNotifications={vi.fn()}
        removeMember={vi.fn()}
        designateTeamLeadAction={designateLead}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Set lead' }));
    await waitFor(() => {
      expect(designateLead).toHaveBeenCalledWith('team-1', 'alice');
    });
  });
});
