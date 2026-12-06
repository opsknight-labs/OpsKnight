import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import AppHeaderBrandSlot from '@/components/layout/AppHeaderBrandSlot';

const sidebarState = vi.hoisted(() => ({
  isCollapsed: false,
  isMobile: false,
}));

vi.mock('@/contexts/SidebarContext', () => ({
  useSidebar: () => sidebarState,
}));

describe('AppHeaderBrandSlot', () => {
  it('aligns with expanded desktop sidebar width so alert pill clears the sidebar', () => {
    sidebarState.isCollapsed = false;
    sidebarState.isMobile = false;

    const { rerender } = render(
      <AppHeaderBrandSlot>
        <span>OpsKnight</span>
      </AppHeaderBrandSlot>
    );

    expect(screen.getByText('OpsKnight').parentElement).toHaveAttribute(
      'data-sidebar-aligned',
      'true'
    );

    sidebarState.isCollapsed = true;
    rerender(
      <AppHeaderBrandSlot>
        <span>OpsKnight</span>
      </AppHeaderBrandSlot>
    );
    expect(screen.getByText('OpsKnight').parentElement).toHaveAttribute(
      'data-sidebar-aligned',
      'false'
    );

    sidebarState.isCollapsed = false;
    sidebarState.isMobile = true;
    rerender(
      <AppHeaderBrandSlot>
        <span>OpsKnight</span>
      </AppHeaderBrandSlot>
    );
    expect(screen.getByText('OpsKnight').parentElement).toHaveAttribute(
      'data-sidebar-aligned',
      'false'
    );
  });
});
