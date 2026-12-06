import { render, screen, fireEvent, within } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import AuditLogTable from './AuditLogTable';

describe('AuditLogTable', () => {
  const sampleLogs = [
    {
      id: 'aud_1',
      createdAt: '2026-08-30T17:00:00.000Z',
      action: 'LOGIN_SUCCESS',
      entityType: 'USER',
      entityId: 'usr_1',
      actorName: 'Dushyant',
      actorEmail: 'admin@opsknight.com',
      actor: {
        id: 'usr_1',
        name: 'Dushyant',
        email: 'admin@opsknight.com',
        avatarUrl: null,
      },
      details: '{"ip":"127.0.0.1"}',
    },
  ];

  it('renders audit rows and opens modal on click', () => {
    render(
      <AuditLogTable
        logs={sampleLogs}
        userTimeZone="UTC"
        page={1}
        pageSize={50}
        totalCount={1}
        prevHref={undefined}
        nextHref={undefined}
      />
    );

    const table = within(screen.getByRole('table'));
    expect(table.getByText('Dushyant')).toBeInTheDocument();
    expect(table.getByText('Login success')).toBeInTheDocument();
    expect(table.getByTitle('LOGIN_SUCCESS')).toBeInTheDocument();
    expect(table.getByText('usr_1')).toBeInTheDocument();

    expect(screen.getByRole('navigation', { name: 'Audit log pages' })).toBeInTheDocument();
    const viewButton = table.getByRole('button', {
      name: 'View details for LOGIN_SUCCESS by Dushyant',
    });
    fireEvent.click(viewButton);

    expect(screen.getByText('Audit Record Details')).toBeInTheDocument();
  });

  it('renders empty state when no logs exist', () => {
    render(
      <AuditLogTable
        logs={[]}
        userTimeZone="UTC"
        page={1}
        pageSize={50}
        totalCount={0}
        hasFilters={true}
      />
    );

    expect(screen.getByText('No audit entries match these filters')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Clear filters' })).toHaveAttribute('href', '/audit');
  });
});
