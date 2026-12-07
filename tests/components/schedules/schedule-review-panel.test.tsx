import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import ScheduleReviewPanel from '@/components/schedules/ScheduleReviewPanel';

const explain = vi.fn(async () => ({ detail: 'Healthy rotation.', phrasing: null }));

describe('ScheduleReviewPanel', () => {
  it('shows built-in facts and admin setup hint when helpers and Squire are off', () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    render(
      <ScheduleReviewPanel
        scheduleId="sc1"
        scheduleName="Primary"
        timeZone="UTC"
        layers={[
          {
            id: 'l1',
            name: 'Day shift',
            end: null,
            users: [{ userId: 'u1' }],
          },
        ]}
        shifts={[{ start: yesterday, end: tomorrow }]}
        activeOverrideCount={0}
        onCallInsightsOn={false}
        helpersOn={false}
        squireEnabled={false}
        assistantName="Squire"
        canManageAi
        explainAction={explain}
      />
    );

    expect(screen.getByText('Coverage review')).toBeInTheDocument();
    expect(screen.getByText('“Day shift” has only 1 responder')).toBeInTheDocument();
    expect(screen.getByText('Built-in schedule facts')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Enable AI helpers/i })).toHaveAttribute(
      'href',
      '/settings/intelligence'
    );
    expect(screen.queryByRole('button', { name: /Explain this rotation/i })).toBeNull();
  });

  it('hides admin setup hint from non-managers and renders AI controls when enabled', () => {
    const yesterday = new Date(Date.now() - 86_400_000).toISOString();
    const twoWeeksPlus = new Date(Date.now() + 16 * 86_400_000).toISOString();
    render(
      <ScheduleReviewPanel
        scheduleId="sc1"
        scheduleName="Primary"
        timeZone="UTC"
        layers={[
          {
            id: 'l1',
            name: 'Primary 24/7',
            end: null,
            users: [{ userId: 'u1' }, { userId: 'u2' }],
          },
        ]}
        shifts={[{ start: yesterday, end: twoWeeksPlus }]}
        activeOverrideCount={0}
        onCallInsightsOn
        helpersOn
        squireEnabled
        assistantName="Squire"
        canManageAi={false}
        explainAction={explain}
      />
    );

    expect(screen.getByText('14d clear')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explain this rotation' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask Squire about Primary' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Load & fairness' })).toHaveAttribute(
      'href',
      '/schedules/sc1?tab=load'
    );
    expect(screen.queryByRole('link', { name: /Enable AI helpers/i })).toBeNull();
  });
});
