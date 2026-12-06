import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { WorkspaceSettingsNav } from '@/components/settings/layout/WorkspaceSettingsNav';
import { AccessProvider } from '@/components/access/AccessProvider';

let mockPathname = '/settings/profile';

vi.mock('next/navigation', () => ({
  usePathname: () => mockPathname,
}));

function renderNav() {
  return render(
    <AccessProvider
      snapshot={
        {
          role: 'ADMIN',
          capabilities: [],
          permissions: {},
          grants: [],
        } as never
      }
    >
      <WorkspaceSettingsNav isAdmin isResponderOrAbove />
    </AccessProvider>
  );
}

describe('WorkspaceSettingsNav persistence across navigation and Back', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockPathname = '/settings/profile';
  });

  it('keeps expanded sidebar groups after unmounting and returning via Back', () => {
    const first = renderNav();

    const responseToggle = screen.getByRole('button', { name: /Incident response/i });
    expect(responseToggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(responseToggle);
    expect(responseToggle).toHaveAttribute('aria-expanded', 'true');

    // Simulate leaving to a contextual rail page where WorkspaceSettingsNav unmounts, then pressing Back
    first.unmount();
    renderNav();

    expect(screen.getByRole('button', { name: /Incident response/i })).toHaveAttribute(
      'aria-expanded',
      'true'
    );
  });

  it('reveals the active section when returning via Back even if previously collapsed elsewhere', async () => {
    const view = renderNav();

    // Expand then collapse Incident response while browsing Profile
    const responseToggle = screen.getByRole('button', { name: /Incident response/i });
    fireEvent.click(responseToggle);
    fireEvent.click(responseToggle);
    expect(responseToggle).toHaveAttribute('aria-expanded', 'false');

    // Navigate to a route inside Incident response
    mockPathname = '/settings/custom-fields';
    view.rerender(
      <AccessProvider
        snapshot={
          {
            role: 'ADMIN',
            capabilities: [],
            permissions: {},
            grants: [],
          } as never
        }
      >
        <WorkspaceSettingsNav isAdmin isResponderOrAbove />
      </AccessProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Incident response/i })).toHaveAttribute(
        'aria-expanded',
        'true'
      );
    });
  });
});
