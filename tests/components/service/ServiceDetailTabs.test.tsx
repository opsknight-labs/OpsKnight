import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import ServiceDetailTabs from '@/components/service/ServiceDetailTabs';

const pushMock = vi.fn();
const replaceMock = vi.fn();

vi.mock('next/navigation', () => ({
  usePathname: () => '/services/svc-1',
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: replaceMock, push: pushMock, prefetch: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  pushMock.mockReset();
  replaceMock.mockReset();
});

function selectTab(pattern: RegExp) {
  const tab = screen.getByRole('tab', { name: pattern });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}

describe('ServiceDetailTabs', () => {
  it('renders Runbooks and Automation as separate top-level tabs and navigates via server query params', () => {
    render(
      <ServiceDetailTabs
        defaultTab="overview"
        activeIncidentCount={2}
        runbooksCount={4}
        showAutomationTab={true}
        overviewContent={<div>Overview Content</div>}
        incidentsContent={<div>Incidents Content</div>}
        runbooksContent={<div>Runbooks Content</div>}
        automationContent={<div>Automation Content</div>}
        maintenanceContent={<div>Maintenance Content</div>}
        settingsContent={<div>Settings Content</div>}
        settingsBadge="9/9"
      />
    );

    const runbooksTab = screen.getByRole('tab', { name: /Runbooks/i });
    const automationTab = screen.getByRole('tab', { name: /Automation/i });

    expect(runbooksTab).toHaveTextContent('4');
    expect(automationTab).toHaveTextContent('Automation');
    expect(automationTab).not.toHaveTextContent('Beta');

    selectTab(/Runbooks/i);
    expect(pushMock).toHaveBeenCalledWith('/services/svc-1?tab=runbooks', { scroll: false });

    selectTab(/Automation/i);
    expect(pushMock).toHaveBeenCalledWith('/services/svc-1?tab=automation', { scroll: false });
  });

  it('displays the dedicated Runbooks and Automation panels when selected as defaultTab', () => {
    const { rerender } = render(
      <ServiceDetailTabs
        defaultTab="runbooks"
        activeIncidentCount={0}
        runbooksCount={4}
        showAutomationTab={true}
        overviewContent={<div>Overview Content</div>}
        incidentsContent={<div>Incidents Content</div>}
        runbooksContent={<div>Runbooks Content</div>}
        automationContent={<div>Automation Content</div>}
        maintenanceContent={<div>Maintenance Content</div>}
        settingsContent={<div>Settings Content</div>}
      />
    );

    expect(screen.getByRole('tab', { name: /Runbooks/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Runbooks Content')).toBeVisible();

    rerender(
      <ServiceDetailTabs
        defaultTab="automation"
        activeIncidentCount={0}
        runbooksCount={4}
        showAutomationTab={true}
        overviewContent={<div>Overview Content</div>}
        incidentsContent={<div>Incidents Content</div>}
        runbooksContent={<div>Runbooks Content</div>}
        automationContent={<div>Automation Content</div>}
        maintenanceContent={<div>Maintenance Content</div>}
        settingsContent={<div>Settings Content</div>}
      />
    );

    expect(screen.getByRole('tab', { name: /Automation/i })).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(screen.getByText('Automation Content')).toBeVisible();
  });

  it('omits the Automation tab when showAutomationTab is false', () => {
    render(
      <ServiceDetailTabs
        defaultTab="overview"
        activeIncidentCount={0}
        runbooksCount={1}
        showAutomationTab={false}
        overviewContent={<div>Overview Content</div>}
        incidentsContent={<div>Incidents Content</div>}
        runbooksContent={<div>Runbooks Content</div>}
        maintenanceContent={<div>Maintenance Content</div>}
        settingsContent={<div>Settings Content</div>}
      />
    );

    expect(screen.getByRole('tab', { name: /Runbooks/i })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Automation/i })).not.toBeInTheDocument();
  });
});
