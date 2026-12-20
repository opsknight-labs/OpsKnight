import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/users',
}));

import UserList from '@/components/users/UserList';

const person = (id: string, name: string) => ({
  id,
  name,
  email: `${id}@example.com`,
  role: 'USER',
  status: 'ACTIVE',
});
const pageOne = [person('u1', 'Alice'), person('u2', 'Bob')];
const pageTwo = [person('u3', 'Carol'), person('u4', 'Dan')];

const noop = vi.fn(async () => undefined);

function list(
  users: ReturnType<typeof person>[],
  bulkUpdateUsers = vi.fn(),
  previewUserDeactivation?: (userIds: string[]) => Promise<{ changed: boolean; message: string }>
) {
  return (
    <UserList
      users={users}
      currentUserId="me"
      isAdmin
      teams={[]}
      updateUserRole={noop}
      addUserToTeam={noop}
      deactivateUser={noop}
      reactivateUser={noop}
      deleteUser={noop}
      generateInvite={vi.fn(async () => ({ error: null }))}
      getUserDependencyReport={vi.fn(async () => ({}))}
      bulkUpdateUsers={bulkUpdateUsers}
      previewUserDeactivation={previewUserDeactivation}
    />
  );
}

describe('UserList bulk selection', () => {
  it('drops a selection once those users are no longer on screen', () => {
    const { rerender } = render(list(pageOne));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select Alice' })[0]);
    expect(screen.getByText('1 selected')).toBeInTheDocument();

    rerender(list(pageTwo));
    expect(screen.queryByText(/selected$/)).toBeNull();

    // Back on the first page the selection is on screen again, ticked and counted.
    rerender(list(pageOne));
    expect(screen.getByText('1 selected')).toBeInTheDocument();
  });

  it('asks before a bulk deactivate and names who is affected', async () => {
    const bulkUpdateUsers = vi.fn(async () => ({ success: true, message: 'Deactivated 1 user' }));
    render(list(pageOne, bulkUpdateUsers));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select Alice' })[0]);

    const actions = screen.getByRole('button', { name: /Actions/ });
    fireEvent.pointerDown(actions, { button: 0, pointerType: 'mouse' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText('Deactivate 1 user?')).toBeInTheDocument();
    expect(within(dialog).getByText(/Alice/)).toBeInTheDocument();
    expect(bulkUpdateUsers).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(bulkUpdateUsers).toHaveBeenCalledTimes(1));
  });

  it('shows who would be on call instead before a bulk deactivate', async () => {
    const preview = vi.fn(async () => ({ changed: true, message: 'Platform: Bob becomes Carol' }));
    render(list(pageOne, vi.fn(), preview));
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select Alice' })[0]);

    fireEvent.pointerDown(screen.getByRole('button', { name: /Actions/ }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate' }));

    const dialog = await screen.findByRole('alertdialog');
    expect(await within(dialog).findByText('Platform: Bob becomes Carol')).toBeInTheDocument();
    expect(preview).toHaveBeenCalledWith(['u1']);
  });

  it('opens the user quick inspect drawer with o shortcut or inspect button', () => {
    render(list(pageOne));
    const inspectBtn = screen.getAllByRole('button', { name: 'Inspect Alice' })[0];
    fireEvent.click(inspectBtn);

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('u1@example.com')).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'View Full Profile' })).toHaveAttribute(
      'href',
      '/users/u1'
    );

    fireEvent.click(within(dialog).getByRole('button', { name: /close panel/i }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reconciles reactivated invited users back to INVITED when refreshed props arrive', async () => {
    let resolveReactivate!: () => void;
    const reactivateUser = vi.fn(
      () =>
        new Promise<undefined>(resolve => {
          resolveReactivate = () => resolve(undefined);
        })
    );
    const disabledInvited = [{ ...person('u1', 'Alice'), status: 'DISABLED' }];
    const restoredInvited = [{ ...person('u1', 'Alice'), status: 'INVITED' }];

    const makeElement = (users: ReturnType<typeof person>[]) => (
      <UserList
        users={users}
        currentUserId="me"
        isAdmin
        teams={[]}
        updateUserRole={noop}
        addUserToTeam={noop}
        deactivateUser={noop}
        reactivateUser={reactivateUser}
        deleteUser={noop}
        generateInvite={vi.fn(async () => ({ error: null }))}
        getUserDependencyReport={vi.fn(async () => ({}))}
      />
    );

    const { rerender } = render(makeElement(disabledInvited));

    fireEvent.pointerDown(
      screen.getAllByRole('button', { name: 'Open user actions for Alice' })[0],
      { button: 0, pointerType: 'mouse' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Activate User' }));

    // While in-flight, optimistic status renders Active.
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);

    resolveReactivate();
    await waitFor(() => expect(reactivateUser).toHaveBeenCalledWith('u1'));

    // Authoritative server refresh restores an account without password to INVITED.
    rerender(makeElement(restoredInvited));
    expect(screen.getAllByText('Invited').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Active')).toHaveLength(0);

    fireEvent.pointerDown(
      screen.getAllByRole('button', { name: 'Open user actions for Alice' })[0],
      { button: 0, pointerType: 'mouse' }
    );
    expect(await screen.findByRole('menuitem', { name: 'Get Invite Link' })).toBeInTheDocument();
  });

  it('replaces an earlier single-user override on a subsequent bulk status change', async () => {
    const deactivateUser = vi.fn(async () => undefined);
    const bulkUpdateUsers = vi.fn(async () => ({ success: true, message: 'Activated 1 user' }));
    const activeUsers = [{ ...person('u1', 'Alice'), status: 'ACTIVE' }];

    const makeElement = (users: ReturnType<typeof person>[]) => (
      <UserList
        users={users}
        currentUserId="me"
        isAdmin
        teams={[]}
        updateUserRole={noop}
        addUserToTeam={noop}
        deactivateUser={deactivateUser}
        reactivateUser={noop}
        deleteUser={noop}
        generateInvite={vi.fn(async () => ({ error: null }))}
        getUserDependencyReport={vi.fn(async () => ({}))}
        bulkUpdateUsers={bulkUpdateUsers}
      />
    );

    const { rerender } = render(makeElement(activeUsers));

    // Trigger single-user deactivation override.
    fireEvent.pointerDown(
      screen.getAllByRole('button', { name: 'Open user actions for Alice' })[0],
      { button: 0, pointerType: 'mouse' }
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Deactivate User' }));
    const singleDialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(singleDialog).getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(deactivateUser).toHaveBeenCalledWith('u1'));
    expect(screen.getAllByText('Disabled').length).toBeGreaterThan(0);

    // Select Alice and run bulk Activate before refreshed server props arrive.
    fireEvent.click(screen.getAllByRole('checkbox', { name: 'Select Alice' })[0]);
    fireEvent.pointerDown(screen.getByRole('button', { name: /Actions/ }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Activate' }));

    await waitFor(() => expect(bulkUpdateUsers).toHaveBeenCalledTimes(1));
    expect(screen.getAllByText('Active').length).toBeGreaterThan(0);

    // Authoritative server refresh confirms INVITED or ACTIVE cleanly without old single override.
    rerender(makeElement([{ ...person('u1', 'Alice'), status: 'INVITED' }]));
    expect(screen.getAllByText('Invited').length).toBeGreaterThan(0);
    expect(screen.queryAllByText('Disabled')).toHaveLength(0);
  });

  it('excludes currentUserId from select-all and bulk updates', async () => {
    const bulkUpdateUsers = vi.fn(async (_prevState: unknown, _formData: FormData) => ({
      success: true,
      message: 'Activated 2 users',
    }));
    render(list([person('me', 'Current User'), ...pageOne], bulkUpdateUsers));

    fireEvent.click(screen.getByRole('checkbox', { name: 'Select all' }));
    expect(screen.getByText('2 selected')).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole('button', { name: /Actions/ }), {
      button: 0,
      pointerType: 'mouse',
    });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Activate' }));

    await waitFor(() => expect(bulkUpdateUsers).toHaveBeenCalledTimes(1));
    const formData = bulkUpdateUsers.mock.calls[0]?.[1];
    expect(formData?.get('bulkAction')).toBe('activate');
    expect(formData?.getAll('userIds')).toEqual(['u1', 'u2']);
  });
});
