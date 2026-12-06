import { render, screen } from '@testing-library/react';
import { describe, it, expect } from 'vitest';
import AuditActionBadge, { getActionCategory } from './AuditActionBadge';

describe('AuditActionBadge', () => {
  it('correctly maps action categories', () => {
    expect(getActionCategory('LOGIN_SUCCESS')).toBe('success');
    expect(getActionCategory('USER_CREATE')).toBe('success');
    expect(getActionCategory('USER_DELETE')).toBe('danger');
    expect(getActionCategory('LOGIN_FAILED')).toBe('danger');
    expect(getActionCategory('USER_UPDATE')).toBe('info');
    expect(getActionCategory('SLA_BREACH_WARNING')).toBe('warning');
    expect(getActionCategory('SYSTEM_CONFIG')).toBe('neutral');
  });

  it('renders formatted action text with semantic styling and raw action title', () => {
    render(<AuditActionBadge action="LOGIN_SUCCESS" />);
    const label = screen.getByText('Login success');
    expect(label).toBeInTheDocument();
    const badge = screen.getByTitle('LOGIN_SUCCESS');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveClass('bg-status-ok-soft', 'text-status-ok-deep');
  });
});
