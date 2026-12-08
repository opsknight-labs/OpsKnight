import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import QuickActions from '@/components/QuickActions';

const pushMock = vi.fn();
const openCreateIncidentMock = vi.fn();

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: pushMock,
  }),
}));

vi.mock('@/contexts/IncidentCreationModalContext', () => ({
  useCreateIncidentModal: () => ({
    openCreateIncident: openCreateIncidentMock,
  }),
}));

describe('QuickActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render when canCreate is false', () => {
    const { container } = render(<QuickActions canCreate={false} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders grouped compact actions with short notes and routes correctly', () => {
    render(<QuickActions />);

    const trigger = screen.getByRole('button', { name: 'Create new' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);

    expect(screen.getByText('Incident Response')).toBeInTheDocument();
    expect(screen.getByText('Catalog & On-Call')).toBeInTheDocument();
    expect(screen.getByText('C')).toBeInTheDocument();
    expect(screen.getByText('Trigger a new incident response')).toBeInTheDocument();
    expect(screen.getByText('Group customer capabilities')).toBeInTheDocument();
    expect(screen.getByText('Track uptime or latency SLO')).toBeInTheDocument();
    expect(screen.getByText('Add a responder or admin')).toBeInTheDocument();
    expect(screen.getAllByText('Admin')).toHaveLength(3);

    fireEvent.click(screen.getByRole('menuitem', { name: /New Incident/i }));
    expect(openCreateIncidentMock).toHaveBeenCalledTimes(1);
    expect(pushMock).not.toHaveBeenCalled();

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: /New Business Service/i }));
    expect(pushMock).toHaveBeenCalledWith('/services/business/new');

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: /New Objective/i }));
    expect(pushMock).toHaveBeenCalledWith('/settings/service-objectives?create=1');

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('menuitem', { name: /Invite User/i }));
    expect(pushMock).toHaveBeenCalledWith('/users?create=1');
  });

  it('toggles menu via the openQuickCreate keyboard event', () => {
    render(<QuickActions />);

    expect(screen.queryByText('New Incident')).not.toBeInTheDocument();
    fireEvent(window, new CustomEvent('openQuickCreate'));
    expect(screen.getByText('New Incident')).toBeInTheDocument();
  });

  it('keeps the Create text label hidden below md breakpoint so compact topbars stay clear', () => {
    render(<QuickActions />);
    const label = screen.getByText('Create');
    expect(label.className).toContain('hidden md:inline');
  });
});
