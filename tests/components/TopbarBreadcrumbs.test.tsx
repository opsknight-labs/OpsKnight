import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import TopbarBreadcrumbs from '@/components/TopbarBreadcrumbs';
import {
  BreadcrumbLabelProvider,
  BreadcrumbTitleSync,
} from '@/components/navigation/BreadcrumbLabelContext';

let currentPathname = '/';

vi.mock('next/navigation', () => ({
  usePathname: () => currentPathname,
}));

vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    className,
    title,
  }: {
    children?: React.ReactNode;
    href: string;
    className?: string;
    title?: string;
  }) => (
    <a href={href} className={className} title={title}>
      {children}
    </a>
  ),
}));

describe('TopbarBreadcrumbs', () => {
  beforeEach(() => {
    currentPathname = '/';
  });

  it('renders nothing on home page', () => {
    const { container } = render(<TopbarBreadcrumbs showDivider />);
    expect(container).toBeEmptyDOMElement();
  });

  it('hides breadcrumbs and divider on settings subpages when hideInSettings is true', () => {
    currentPathname = '/settings/notifications';
    const { container } = render(<TopbarBreadcrumbs hideInSettings showDivider />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders collapsed breadcrumbs with ellipsis for deep routes', () => {
    currentPathname = '/settings/status-pages/cmkk2vriy0005nxa3bzkz05cx';
    render(<TopbarBreadcrumbs />);

    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.getByText('Toggle menu')).toBeInTheDocument();
    expect(screen.getByText('Status Pages')).toBeInTheDocument();
    expect(screen.getByText('cmkk2vriy0005nxa3bzkz05cx')).toBeInTheDocument();
  });

  it('labels the /reports hub Analytics', () => {
    currentPathname = '/reports/dashboards';
    render(<TopbarBreadcrumbs />);
    expect(screen.getByText('Analytics')).toBeInTheDocument();
    expect(screen.queryByText('Reports')).toBeNull();
  });

  it('replaces trailing raw CUID with the synced page title inside BreadcrumbLabelProvider', () => {
    currentPathname = '/teams/cmkk2vriy0005nxa3bzkz05cx';
    render(
      <BreadcrumbLabelProvider>
        <BreadcrumbTitleSync title="Payments Core" />
        <TopbarBreadcrumbs />
      </BreadcrumbLabelProvider>
    );

    expect(screen.getByText('Teams')).toBeInTheDocument();
    expect(screen.getByText('Payments Core')).toBeInTheDocument();
    expect(screen.queryByText('cmkk2vriy0005nxa3bzkz05cx')).toBeNull();
  });

  it('renders standard breadcrumbs for 2-segment routes without ellipsis', () => {
    currentPathname = '/settings/status-pages';
    render(<TopbarBreadcrumbs />);

    expect(screen.getByText('Home')).toBeInTheDocument();
    expect(screen.queryByText('Toggle menu')).not.toBeInTheDocument();
    expect(screen.getByText('Settings')).toBeInTheDocument();
    expect(screen.getByText('Status Pages')).toBeInTheDocument();
  });
});
