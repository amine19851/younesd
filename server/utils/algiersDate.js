const ALGIERS_TZ = 'Africa/Algiers';
const algiersDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: ALGIERS_TZ,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/**
 * Pure date helper (zero DB side effects) converting any stored date/timestamp string
 * to a YYYY-MM-DD date in Africa/Algiers timezone.
 */
function getAlgiersDate(dateStr) {
  if (!dateStr) return null;
  const str = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    return str;
  }
  let iso = str;
  if (!iso.includes('T') && iso.includes(' ')) {
    iso = iso.replace(' ', 'T');
  }
  if (!iso.endsWith('Z') && !/[+-]\d{2}(:?\d{2})?$/.test(iso)) {
    iso += 'Z';
  }
  const d = new Date(iso);
  if (isNaN(d.getTime())) {
    return str.substring(0, 10);
  }
  return algiersDateFormatter.format(d);
}

function isValidYmd(ymd) {
  if (!ymd || typeof ymd !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false;
  const d = new Date(`${ymd}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === ymd;
}

function getTodayAlgiers() {
  return algiersDateFormatter.format(new Date());
}

module.exports = {
  ALGIERS_TZ,
  getAlgiersDate,
  isValidYmd,
  getTodayAlgiers,
};
