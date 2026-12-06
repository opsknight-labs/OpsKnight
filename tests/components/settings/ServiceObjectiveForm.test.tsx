import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const saveObjective = vi.hoisted(() => vi.fn());
vi.mock('@/app/(app)/settings/service-objectives/actions', () => ({ saveObjective }));
vi.mock('@/components/runbooks/SearchableRunbookSelect', () => ({
  SearchableRunbookSelect: () => null,
}));
vi.mock('@/components/settings/SloAlertingStep', () => ({ SloAlertingStep: () => null }));
vi.mock('@/lib/toast', () => ({ notify: { success: vi.fn(), error: vi.fn() } }));

import { ServiceObjectiveForm } from '@/components/settings/ServiceObjectiveForm';

function comparatorValue(container: HTMLElement) {
  return container.querySelector<HTMLInputElement>('input[name="comparator"]')?.value;
}

describe('ServiceObjectiveForm', () => {
  it('follows the measurement: percent is at least, minutes is at most', () => {
    const { container } = render(<ServiceObjectiveForm />);
    const target = () => container.querySelector<HTMLInputElement>('input[name="target"]')!;

    expect(comparatorValue(container)).toBe('GREATER_THAN_OR_EQUAL');
    expect(target().value).toBe('99.9');

    fireEvent.click(screen.getByRole('combobox', { name: 'Measurement' }));
    fireEvent.click(screen.getByRole('option', { name: 'MTTA (minutes)' }));

    expect(comparatorValue(container)).toBe('LESS_THAN_OR_EQUAL');
    expect(target().value).toBe('');

    fireEvent.click(screen.getByRole('combobox', { name: 'Measurement' }));
    fireEvent.click(screen.getByRole('option', { name: 'AVAILABILITY (percent)' }));

    expect(comparatorValue(container)).toBe('GREATER_THAN_OR_EQUAL');
    expect(target().value).toBe('99.9');
  });

  it('keeps an edited objective on the direction of its own measurement', () => {
    const { container } = render(
      <ServiceObjectiveForm
        objective={{
          id: 'so_1',
          version: 2,
          name: 'MTTR goal',
          description: null,
          metricType: 'MTTR',
          target: 60,
          comparator: 'LESS_THAN_OR_EQUAL',
          windowType: 'THIRTY_DAYS',
          windowValue: null,
        }}
      />
    );

    expect(comparatorValue(container)).toBe('LESS_THAN_OR_EQUAL');
  });

  it('keeps what the admin typed when the server rejects the objective', async () => {
    saveObjective.mockResolvedValue({ ok: false, message: 'Target is out of range.' });
    const { container } = render(<ServiceObjectiveForm />);
    const name = container.querySelector<HTMLInputElement>('input[name="name"]')!;
    fireEvent.change(name, { target: { value: 'Checkout uptime' } });

    await act(async () => {
      fireEvent.submit(container.querySelector('form')!);
    });

    await waitFor(() => expect(saveObjective).toHaveBeenCalledTimes(1));
    expect((saveObjective.mock.calls[0][1] as FormData).get('name')).toBe('Checkout uptime');
    expect(name.value).toBe('Checkout uptime');
  });
});
