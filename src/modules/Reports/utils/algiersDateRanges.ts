const ALGIERS_TZ = 'Africa/Algiers';

/**
 * Returns YYYY-MM-DD string for a given Date in Africa/Algiers timezone.
 */
export function getAlgiersYMD(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: ALGIERS_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Computes quick ranges in Africa/Algiers timezone.
 * Week definition: Rolling 7-day window ending on today (today - 6 days through today).
 */
export function computeAlgiersQuickRange(
  preset: string,
  now: Date = new Date(),
  customStart?: string,
  customEnd?: string
): { from: string; to: string } {
  const todayStr = getAlgiersYMD(now);
  const parts = todayStr.split('-').map(Number);
  const year = parts[0] ?? 2026;
  const month = parts[1] ?? 1;
  const day = parts[2] ?? 1;

  if (preset === 'custom') {
    return {
      from: customStart || '2000-01-01',
      to: customEnd || todayStr,
    };
  }

  if (preset === 'today') {
    return { from: todayStr, to: todayStr };
  }

  if (preset === 'yesterday') {
    const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    d.setUTCDate(d.getUTCDate() - 1);
    const yStr = getAlgiersYMD(d);
    return { from: yStr, to: yStr };
  }

  if (preset === 'week') {
    const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
    d.setUTCDate(d.getUTCDate() - 6);
    return { from: getAlgiersYMD(d), to: todayStr };
  }

  if (preset === 'month') {
    const monthStart = `${year}-${String(month).padStart(2, '0')}-01`;
    return { from: monthStart, to: todayStr };
  }

  if (preset === 'lastMonth') {
    const prevMonthDate = new Date(Date.UTC(year, month - 2, 1, 12, 0, 0));
    const prevParts = getAlgiersYMD(prevMonthDate).split('-').map(Number);
    const pYear = prevParts[0] ?? year;
    const pMonth = prevParts[1] ?? 1;
    const lastDayPrevMonth = new Date(Date.UTC(year, month - 1, 0, 12, 0, 0)).getUTCDate();
    const from = `${pYear}-${String(pMonth).padStart(2, '0')}-01`;
    const to = `${pYear}-${String(pMonth).padStart(2, '0')}-${String(lastDayPrevMonth).padStart(2, '0')}`;
    return { from, to };
  }

  if (preset === 'year') {
    return { from: `${year}-01-01`, to: todayStr };
  }

  if (preset === 'all') {
    return { from: '2000-01-01', to: todayStr };
  }

  return { from: todayStr, to: todayStr };
}
