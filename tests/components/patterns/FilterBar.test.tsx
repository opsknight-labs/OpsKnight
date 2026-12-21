import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import FilterBar, { FilterChip, FilterField } from '@/components/patterns/FilterBar';

describe('FilterBar', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders the title row, labelled filter slots and "Clear all" only when filters are active', () => {
    const onClearAll = vi.fn();
    const { rerender } = render(
      <FilterBar
        title="Filter incidents"
        filters={
          <FilterField label="Status" htmlFor="status">
            <select id="status" />
          </FilterField>
        }
        onClearAll={onClearAll}
      />
    );
    expect(screen.getByRole('region', { name: 'Filter incidents' })).toBeInTheDocument();
    expect(screen.getByLabelText('Status')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /clear all/i })).toBeNull();

    rerender(<FilterBar title="Filter incidents" hasActiveFilters onClearAll={onClearAll} />);
    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
  });

  it('debounces search and clears immediately', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<FilterBar search={{ value: '', onChange, placeholder: 'Search', debounceMs: 300 }} />);
    const input = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(input, { target: { value: 'db' } });
    expect(onChange).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onChange).toHaveBeenCalledWith('db');

    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  it('cancels a pending debounce on clear and still debounces subsequent typing', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    render(<FilterBar search={{ value: '', onChange, placeholder: 'Search', debounceMs: 300 }} />);
    const input = screen.getByRole('searchbox', { name: 'Search' });

    fireEvent.change(input, { target: { value: 'api' } });
    fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith('');

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onChange).toHaveBeenCalledTimes(1);

    fireEvent.change(input, { target: { value: 'web' } });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith('web');
  });

  it('invokes the latest onChange callback when filters rerender before the debounce fires', () => {
    vi.useFakeTimers();
    const staleOnChange = vi.fn();
    const latestOnChange = vi.fn();
    const { rerender } = render(
      <FilterBar
        search={{ value: '', onChange: staleOnChange, placeholder: 'Search', debounceMs: 300 }}
      />
    );

    fireEvent.change(screen.getByRole('searchbox', { name: 'Search' }), {
      target: { value: 'incident' },
    });

    act(() => {
      vi.advanceTimersByTime(150);
    });

    // Simulate selecting another filter before debounce fires: callback updates while value stays ''.
    rerender(
      <FilterBar
        search={{ value: '', onChange: latestOnChange, placeholder: 'Search', debounceMs: 300 }}
      />
    );

    act(() => {
      vi.advanceTimersByTime(150);
    });

    expect(staleOnChange).not.toHaveBeenCalled();
    expect(latestOnChange).toHaveBeenCalledWith('incident');
  });

  it('clears a pending unsubmitted search draft and cancels timer when Clear all is clicked', () => {
    vi.useFakeTimers();
    const onChange = vi.fn();
    const onClearAll = vi.fn();
    render(
      <FilterBar
        hasActiveFilters
        onClearAll={onClearAll}
        search={{ value: '', onChange, placeholder: 'Search', debounceMs: 300 }}
      />
    );

    const input = screen.getByRole('searchbox', { name: 'Search' });
    fireEvent.change(input, { target: { value: 'database' } });
    expect(input).toHaveValue('database');

    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(input).toHaveValue('');

    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(onChange).not.toHaveBeenCalled();
  });

  it('exposes chip state and a collapsible advanced section', () => {
    const onToggle = vi.fn();
    const onRemove = vi.fn();
    render(
      <FilterBar
        chips={
          <>
            <FilterChip active onClick={onToggle}>
              Mine
            </FilterChip>
            <FilterChip onRemove={onRemove}>Service: API</FilterChip>
          </>
        }
        advanced={<div>Team filter</div>}
        advancedActiveCount={2}
      />
    );
    expect(screen.getByRole('button', { name: 'Mine' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Remove filter: Service: API' }));
    expect(onRemove).toHaveBeenCalled();

    const toggle = screen.getByRole('button', { name: /advanced filters/i });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('Team filter')).toBeNull();
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Team filter')).toBeInTheDocument();
  });

  it('forwards the click MouseEvent so trigger composition (e.g. PopoverTrigger) can read defaultPrevented', () => {
    const events: Array<{ defaultPrevented: boolean; type: string }> = [];
    render(
      <FilterChip
        onClick={event => {
          events.push({ defaultPrevented: event.defaultPrevented, type: event.type });
        }}
      >
        Custom
      </FilterChip>
    );

    fireEvent.click(screen.getByRole('button', { name: 'Custom' }));
    expect(events).toEqual([{ defaultPrevented: false, type: 'click' }]);
  });
});
