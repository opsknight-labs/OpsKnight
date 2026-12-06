import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import IncidentCustomFieldsCard from '@/components/incident/detail/IncidentCustomFieldsCard';
import { notify } from '@/lib/toast';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock('@/lib/toast', () => ({
  notify: { error: vi.fn(), success: vi.fn() },
}));

const textField = {
  id: 'cf-ticket',
  name: 'Ticket',
  key: 'ticket',
  type: 'TEXT' as const,
  required: true,
  defaultValue: null,
};

const dateField = {
  id: 'cf-date',
  name: 'Started',
  key: 'started',
  type: 'DATE' as const,
  required: false,
  defaultValue: null,
};

describe('IncidentCustomFieldsCard', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchMock);
  });

  it('saves a typed text value on blur', async () => {
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[]}
        allCustomFields={[textField]}
        canManage
      />
    );
    const input = screen.getByPlaceholderText('Enter value...');
    fireEvent.change(input, { target: { value: 'INC-42' } });
    fireEvent.blur(input, { target: { value: 'INC-42' } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      customFieldId: 'cf-ticket',
      value: 'INC-42',
    });
  });

  it('shows the server validation message when a save is refused', async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ success: false, error: 'Ticket is required.' }),
    });
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[]}
        allCustomFields={[textField]}
        canManage
      />
    );
    const input = screen.getByPlaceholderText('Enter value...');
    fireEvent.change(input, { target: { value: 'x' } });
    fireEvent.blur(input, { target: { value: 'x' } });
    await waitFor(() => expect(notify.error).toHaveBeenCalledWith('Ticket is required.'));
  });

  it('shows a stored date on its calendar day, whatever the viewer time zone', () => {
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[
          { id: 'v1', value: '2026-11-18T00:00:00.000Z', customField: dateField },
        ]}
        allCustomFields={[dateField]}
        canManage={false}
      />
    );
    expect(
      screen.getByText(new Date(Date.UTC(2026, 10, 18, 12)).toLocaleDateString())
    ).toBeDefined();
  });

  it('shows a stored ISO date in the date input and does not erase it on blur', () => {
    const { container } = render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[
          {
            id: 'v1',
            value: '2026-01-05T00:00:00.000Z',
            customField: dateField,
          },
        ]}
        allCustomFields={[dateField]}
        canManage
      />
    );
    const input = container.querySelector('input[type="date"]') as HTMLInputElement;
    expect(input.value).toBe('2026-01-05');
    fireEvent.blur(input);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows an unsaved default as a hint, and saves it when the responder confirms the same value', async () => {
    const withDefault = { ...textField, defaultValue: 'Multi-Tenant Enterprise' };
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[]}
        allCustomFields={[withDefault]}
        canManage
      />
    );
    const input = screen.getByPlaceholderText(
      'Default: Multi-Tenant Enterprise (not saved)'
    ) as HTMLInputElement;
    // The default is not presented as stored: the field is empty until it is saved.
    expect(input.value).toBe('');

    fireEvent.change(input, { target: { value: 'Multi-Tenant Enterprise' } });
    fireEvent.blur(input, { target: { value: 'Multi-Tenant Enterprise' } });

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      customFieldId: 'cf-ticket',
      value: 'Multi-Tenant Enterprise',
    });
  });

  it('keeps showing a stored value over the default', () => {
    const withDefault = { ...textField, defaultValue: 'Multi-Tenant Enterprise' };
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[{ id: 'v1', value: 'Single-Tenant', customField: withDefault }]}
        allCustomFields={[withDefault]}
        canManage
      />
    );
    expect((screen.getByLabelText('Ticket') as HTMLInputElement).value).toBe('Single-Tenant');
  });

  it('collapses empty optional fields in embedded sidebar mode until expanded', () => {
    render(
      <IncidentCustomFieldsCard
        incidentId="inc-1"
        customFieldValues={[]}
        allCustomFields={[textField, dateField]}
        canManage
        embedded
      />
    );
    expect(screen.getByLabelText('Ticket')).toBeDefined();
    expect(screen.queryByLabelText('Started')).toBeNull();

    const toggle = screen.getByTestId('custom-fields-toggle-empty');
    expect(toggle).toHaveTextContent('+ 1 unset optional field');
    fireEvent.click(toggle);
    expect(screen.getByLabelText('Started')).toBeDefined();
  });
});
