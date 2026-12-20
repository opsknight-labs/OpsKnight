import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import DetailTabs from '@/components/ui/DetailTabs';
const navigation = vi.hoisted(() => ({ push: vi.fn(), prefetch: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => '/services/fixture',
  useSearchParams: () => new URLSearchParams(),
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/');
});
function selectRunbooks() {
  const tab = screen.getByRole('tab', { name: 'Runbooks' });
  fireEvent.mouseDown(tab, { button: 0, ctrlKey: false });
  fireEvent.click(tab);
}
const tabs = [
  { id: 'overview', label: 'Overview' },
  { id: 'runbooks', label: 'Runbooks' },
];
it('performs one server navigation for service data tabs', () => {
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  selectRunbooks();
  expect(navigation.push).toHaveBeenCalledExactlyOnceWith('/services/fixture?tab=runbooks', {
    scroll: false,
  });
});
it('preserves shallow client navigation for settings and restores tab on Back', () => {
  const pushStateSpy = vi.spyOn(window.history, 'pushState');
  render(<DetailTabs tabs={tabs} />);
  selectRunbooks();
  expect(navigation.push).not.toHaveBeenCalled();
  expect(window.location.search).toBe('?tab=runbooks');
  expect(pushStateSpy).toHaveBeenCalledWith(null, '', '/services/fixture?tab=runbooks');

  window.history.replaceState(null, '', '/services/fixture');
  fireEvent(window, new PopStateEvent('popstate'));
  expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
});
it('honors a cancelled settings navigation guard before navigating', () => {
  const guard = (event: Event) => event.preventDefault();
  window.addEventListener('opsknight:settings-navigation', guard);
  try {
    render(<DetailTabs tabs={tabs} navigationMode="server" />);
    selectRunbooks();
    expect(navigation.push).not.toHaveBeenCalled();
    expect(window.location.search).toBe('');
  } finally {
    window.removeEventListener('opsknight:settings-navigation', guard);
  }
});

it('navigates once for a real pointer sequence and repeated selection while navigation is pending', async () => {
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  const tab = screen.getByRole('tab', { name: 'Runbooks' });
  fireEvent.pointerDown(tab, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(tab, { button: 0 });
  fireEvent.pointerUp(tab, { button: 0, pointerType: 'mouse' });
  fireEvent.click(tab);
  fireEvent.click(tab);
  expect(navigation.push).toHaveBeenCalledTimes(1);
});

it('supports keyboard tab activation without duplicate server navigation', async () => {
  navigation.push.mockImplementationOnce(() => new Promise(() => {}));
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  const first = screen.getByRole('tab', { name: 'Overview' });
  act(() => first.focus());
  fireEvent.keyDown(first, { key: 'ArrowRight' });
  const next = screen.getByRole('tab', { name: 'Runbooks' });
  act(() => next.focus());
  fireEvent.keyDown(next, { key: 'Enter' });
  // Shown as the active tab at once; aria-selected moves when the server renders that tab.
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Runbooks' })).toHaveAttribute('data-look', 'active')
  );
  expect(navigation.push).toHaveBeenCalledTimes(1);
});

it('supports controlled tab switching back and forth without dropping click events', async () => {
  function ControlledTabsWrapper() {
    const [current, setCurrent] = React.useState('overview');
    return <DetailTabs tabs={tabs} activeTab={current} onTabChange={setCurrent} />;
  }
  render(<ControlledTabsWrapper />);
  const runbooksTab = screen.getByRole('tab', { name: 'Runbooks' });
  const overviewTab = screen.getByRole('tab', { name: 'Overview' });

  // 1. Switch to Runbooks
  fireEvent.pointerDown(runbooksTab, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(runbooksTab, { button: 0 });
  fireEvent.click(runbooksTab);
  await waitFor(() => expect(runbooksTab).toHaveAttribute('aria-selected', 'true'));

  // 2. Switch back to Overview
  fireEvent.pointerDown(overviewTab, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(overviewTab, { button: 0 });
  fireEvent.click(overviewTab);
  await waitFor(() => expect(overviewTab).toHaveAttribute('aria-selected', 'true'));

  // 3. Switch to Runbooks again (must not be blocked by stale selection ref)
  fireEvent.pointerDown(runbooksTab, { button: 0, pointerType: 'mouse' });
  fireEvent.mouseDown(runbooksTab, { button: 0 });
  fireEvent.click(runbooksTab);
  await waitFor(() => expect(runbooksTab).toHaveAttribute('aria-selected', 'true'));
});

it('keeps a keepMounted tab mounted with its local state while another tab is shown', () => {
  function Draft() {
    const [value, setValue] = React.useState('');
    return <input aria-label="draft" value={value} onChange={e => setValue(e.target.value)} />;
  }
  render(
    <DetailTabs
      tabs={[
        { id: 'overview', label: 'Overview', content: <Draft />, keepMounted: true },
        { id: 'runbooks', label: 'Runbooks', content: <p>other</p> },
      ]}
    />
  );
  fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'unsaved edit' } });
  selectRunbooks();
  expect(screen.getByText('other')).toBeTruthy();
  const hidden = screen.getByLabelText('draft') as HTMLInputElement;
  expect(hidden.closest('[role="tabpanel"]')?.getAttribute('data-state')).toBe('inactive');
  fireEvent.mouseDown(screen.getByRole('tab', { name: 'Overview' }), { button: 0 });
  fireEvent.click(screen.getByRole('tab', { name: 'Overview' }));
  expect((screen.getByLabelText('draft') as HTMLInputElement).value).toBe('unsaved edit');
});

it('offers a mobile section picker that switches the active tab', async () => {
  render(<DetailTabs tabs={tabs} />);
  const picker = screen.getByRole('button', { name: 'Section: Overview' });
  fireEvent.pointerDown(picker, { button: 0, ctrlKey: false, pointerType: 'mouse' });
  fireEvent.click(await screen.findByRole('menuitemradio', { name: 'Runbooks' }));
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: 'Runbooks' })).toHaveAttribute('aria-selected', 'true')
  );
  expect(window.location.search).toBe('?tab=runbooks');
  expect(screen.getByRole('button', { name: 'Section: Runbooks' })).toBeTruthy();
});

it('keeps the shown panel and marks the clicked tab busy until the server tab arrives', () => {
  // A push that never settles, like a slow RSC round trip.
  navigation.push.mockImplementationOnce(() => new Promise(() => {}));
  render(
    <DetailTabs
      navigationMode="server"
      defaultTab="overview"
      tabs={[
        { id: 'overview', label: 'Overview', content: <p>Overview body</p> },
        { id: 'runbooks', label: 'Runbooks', content: null },
      ]}
    />
  );
  selectRunbooks();
  expect(screen.getByText('Overview body')).toBeInTheDocument();
  expect(screen.queryByRole('status', { name: 'Loading Runbooks' })).not.toBeInTheDocument();
  expect(screen.getByRole('tab', { name: 'Runbooks' })).toHaveAttribute('data-look', 'active');
  expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('data-look', 'idle');
});

it('opens a modified click in a new browser tab instead of navigating, and drops the old section', () => {
  window.history.replaceState(null, '', '/services/fixture?tab=overview&section=jira&page=3');
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  const tab = screen.getByRole('tab', { name: 'Runbooks' });
  fireEvent.mouseDown(tab, { button: 0, metaKey: true });
  fireEvent.click(tab, { button: 0, metaKey: true });
  expect(navigation.push).not.toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith('/services/fixture?tab=runbooks', '_blank', 'noopener');
  open.mockRestore();
});

it('prefetches a server tab on hover', () => {
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  fireEvent.pointerEnter(screen.getByRole('tab', { name: 'Runbooks' }));
  expect(navigation.prefetch).toHaveBeenCalledWith('/services/fixture?tab=runbooks');
});

it('uses replaceState instead of pushState when historyMode is replace', () => {
  const pushStateSpy = vi.spyOn(window.history, 'pushState');
  const replaceStateSpy = vi.spyOn(window.history, 'replaceState');
  render(<DetailTabs tabs={tabs} historyMode="replace" />);
  selectRunbooks();
  expect(pushStateSpy).not.toHaveBeenCalled();
  expect(replaceStateSpy).toHaveBeenCalledWith(null, '', '/services/fixture?tab=runbooks');
  expect(window.location.search).toBe('?tab=runbooks');
});

it('allows retrying the same server tab after a failed navigation call', async () => {
  navigation.push.mockImplementationOnce(() => Promise.reject(new Error('navigation aborted')));
  render(<DetailTabs tabs={tabs} navigationMode="server" />);
  await act(async () => {
    selectRunbooks();
  });
  expect(navigation.push).toHaveBeenCalledTimes(1);

  selectRunbooks();
  expect(navigation.push).toHaveBeenCalledTimes(2);
});
