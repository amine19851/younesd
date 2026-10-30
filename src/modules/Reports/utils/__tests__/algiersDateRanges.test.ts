import { describe, it, expect } from 'vitest';
import { getAlgiersYMD, computeAlgiersQuickRange } from '../algiersDateRanges';

describe('computeAlgiersQuickRange - Africa/Algiers timezone and boundaries', () => {
  it('handles midnight boundary in Africa/Algiers (UTC+1)', () => {
    // 2026-10-31 22:59:59 UTC is 23:59:59 in Algiers (still Oct 31)
    const beforeMidnight = new Date('2026-10-31T22:59:59.000Z');
    expect(getAlgiersYMD(beforeMidnight)).toBe('2026-10-31');

    const rangeBefore = computeAlgiersQuickRange('today', beforeMidnight);
    expect(rangeBefore).toEqual({ from: '2026-10-31', to: '2026-10-31' });

    // 2026-10-31 23:00:00 UTC is exactly 00:00:00 on 2026-11-01 in Algiers
    const atMidnight = new Date('2026-10-31T23:00:00.000Z');
    expect(getAlgiersYMD(atMidnight)).toBe('2026-11-01');

    const rangeAtMidnight = computeAlgiersQuickRange('today', atMidnight);
    expect(rangeAtMidnight).toEqual({ from: '2026-11-01', to: '2026-11-01' });

    // Yesterday on midnight boundary
    const yesterdayRange = computeAlgiersQuickRange('yesterday', atMidnight);
    expect(yesterdayRange).toEqual({ from: '2026-10-31', to: '2026-10-31' });
  });

  it('handles month start boundary in Africa/Algiers', () => {
    // Exactly at month start: 2026-11-01 00:00:01 in Algiers (2026-10-31 23:00:01Z)
    const monthStart = new Date('2026-10-31T23:00:01.000Z');
    const range = computeAlgiersQuickRange('month', monthStart);

    // On month start day, from should be the 1st and to should be the 1st
    expect(range).toEqual({ from: '2026-11-01', to: '2026-11-01' });

    // Mid-month check: 2026-11-15 in Algiers
    const midMonth = new Date('2026-11-15T12:00:00.000Z');
    const midRange = computeAlgiersQuickRange('month', midMonth);
    expect(midRange).toEqual({ from: '2026-11-01', to: '2026-11-15' });

    // Last month from month start: should return the entire previous month (October)
    const lastMonthRange = computeAlgiersQuickRange('lastMonth', monthStart);
    expect(lastMonthRange).toEqual({ from: '2026-10-01', to: '2026-10-31' });
  });

  it('handles week range (7-day window) in Africa/Algiers', () => {
    // 2026-10-30 in Algiers
    const now = new Date('2026-10-30T10:00:00.000Z');
    const range = computeAlgiersQuickRange('week', now);

    // Rolling 7-day window ending on today: 2026-10-24 through 2026-10-30
    expect(range).toEqual({ from: '2026-10-24', to: '2026-10-30' });

    // Boundary at month turnover: 2026-11-03
    const turnover = new Date('2026-11-03T12:00:00.000Z');
    const turnoverRange = computeAlgiersQuickRange('week', turnover);
    // 6 days before Nov 3 is Oct 28
    expect(turnoverRange).toEqual({ from: '2026-10-28', to: '2026-11-03' });
  });

  it('handles custom ranges and year presets correctly', () => {
    const now = new Date('2026-06-15T10:00:00.000Z');

    const custom = computeAlgiersQuickRange('custom', now, '2026-05-01', '2026-05-31');
    expect(custom).toEqual({ from: '2026-05-01', to: '2026-05-31' });

    const yearRange = computeAlgiersQuickRange('year', now);
    expect(yearRange).toEqual({ from: '2026-01-01', to: '2026-06-15' });

    const allRange = computeAlgiersQuickRange('all', now);
    expect(allRange).toEqual({ from: '2000-01-01', to: '2026-06-15' });
  });
});
