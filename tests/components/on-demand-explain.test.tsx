import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import OnDemandExplain, { splitFacts } from '@/components/intelligence/OnDemandExplain';

describe('OnDemandExplain', () => {
  it('asks nothing until clicked, then shows the phrasing and the deterministic detail', async () => {
    const load = vi.fn(async () => ({ detail: 'Step “Probe” failed.', phrasing: 'It timed out.' }));
    render(<OnDemandExplain label="Explain this failure" load={load} />);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Explain this failure' }));
    expect(await screen.findByText('It timed out.')).toBeInTheDocument();
    expect(screen.getByText('AI summary')).toBeInTheDocument();
    // The same facts are folded under the phrasing, not shown twice.
    expect(screen.getByText('Step “Probe” failed.').closest('details')).not.toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('lists the facts and next steps when there is no AI phrasing', async () => {
    const load = async () => ({
      detail: '18 incidents in 30 days. Mean time to resolve 1.6h.',
      phrasing: null,
      links: [{ label: 'Connect an alert source', href: '/services/s1?tab=settings' }],
    });
    render(<OnDemandExplain label="Explain" load={load} />);
    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));
    expect(await screen.findByText('From your data')).toBeInTheDocument();
    expect(screen.getByText('Mean time to resolve 1.6h.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Connect an alert source' })).toHaveAttribute(
      'href',
      '/services/s1?tab=settings'
    );
  });

  it('says so when the helper has nothing', async () => {
    render(<OnDemandExplain label="Summarise this week" load={async () => null} />);
    fireEvent.click(screen.getByRole('button', { name: 'Summarise this week' }));
    expect(await screen.findByText('Nothing more to add right now.')).toBeInTheDocument();
  });

  it('reports a failure and retries on request', async () => {
    const load = vi
      .fn<() => Promise<{ detail: string; phrasing: null } | null>>()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ detail: 'All good.', phrasing: null });
    render(<OnDemandExplain label="Explain" load={load} />);
    fireEvent.click(screen.getByRole('button', { name: 'Explain' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('All good.')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('renders inline variant with footerAction when expanded', async () => {
    const load = vi.fn(async () => ({ detail: 'No gaps.', phrasing: null }));
    render(
      <OnDemandExplain
        variant="inline"
        label="Summary"
        load={load}
        footerAction={<button type="button">Ask assistant</button>}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: 'Summary' }));
    expect(await screen.findByText('No gaps.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask assistant' })).toBeInTheDocument();
  });

  it('keeps the answer when closed and reopened', async () => {
    const load = vi.fn(async () => ({ detail: 'Fine.', phrasing: null }));
    render(<OnDemandExplain label="Explain" load={load} />);
    const button = screen.getByRole('button', { name: 'Explain' });
    fireEvent.click(button);
    expect(await screen.findByText('Fine.')).toBeInTheDocument();
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(await screen.findByText('Fine.')).toBeInTheDocument();
    expect(load).toHaveBeenCalledTimes(1);
  });
});

describe('splitFacts', () => {
  it('breaks at sentence ends, never inside a number', () => {
    expect(splitFacts('Resolve 1.6h. 3 open now. “DB pool” 4×.')).toEqual([
      'Resolve 1.6h.',
      '3 open now.',
      '“DB pool” 4×.',
    ]);
  });
});
