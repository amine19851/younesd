export const formatDZD = (n: number | string | undefined | null): string => {
  if (n === undefined || n === null) return '0.00 دج';
  const num = typeof n === 'string' ? parseFloat(n) : n;
  if (isNaN(num)) return '0.00 دج';

  return (
    num.toLocaleString('fr-FR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) + ' دج'
  );
};

export const formatDZDPlain = (n: number | string | undefined | null): string =>
  formatDZD(n).replace(/\s*دج$/, '');

export const formatDZDCents = (cents: number | null | undefined): string =>
  formatDZD((cents || 0) / 100);

export const money = (c: number, currency = 'DZD', locale = 'ar-DZ') =>
  new Intl.NumberFormat(locale, { style: 'currency', currency }).format((c || 0) / 100);
export const num = (n: number, locale = 'ar-DZ') => new Intl.NumberFormat(locale).format(n || 0);
