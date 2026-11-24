const ALGIERS_TZ = 'Africa/Algiers';

const algiersDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ALGIERS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const algiersHourFormatter = new Intl.DateTimeFormat('en-US', {
  timeZone: ALGIERS_TZ,
  hour: 'numeric',
  hour12: false,
});

function parseTimestampAsUtcOrOffset(dateStr: string): Date | null {
  const str = dateStr.trim();
  if (!str) return null;
  let iso = str;
  if (!iso.includes('T') && iso.includes(' ')) {
    iso = iso.replace(' ', 'T');
  }
  if (!iso.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(iso)) {
    iso += 'Z';
  }
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Returns YYYY-MM-DD string for a given Date in Africa/Algiers timezone.
 */
export function getAlgiersYMD(date: Date = new Date()): string {
  return algiersDateFormatter.format(date);
}

/**
 * Converts any stored date/timestamp string to YYYY-MM-DD in Africa/Algiers timezone,
 * matching server profitService.js getAlgiersDate().
 */
export function getAlgiersDateKey(dateStr?: string | null): string {
  if (!dateStr) return '';
  const str = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  const parsed = parseTimestampAsUtcOrOffset(str);
  if (!parsed) {
    return /^\d{4}-\d{2}-\d{2}/.test(str) ? str.slice(0, 10) : '';
  }
  return algiersDateFormatter.format(parsed);
}

/**
 * Extracts local hour (0-23) in Africa/Algiers timezone from a stored timestamp string.
 */
export function getAlgiersHour(dateStr?: string | null): number {
  if (!dateStr) return -1;
  const parsed = parseTimestampAsUtcOrOffset(String(dateStr));
  if (!parsed) return -1;
  const hourStr = algiersHourFormatter.format(parsed);
  const h = parseInt(hourStr, 10);
  if (!Number.isFinite(h)) return -1;
  return h === 24 ? 0 : h;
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
