/**
 * Linguistic normalization helpers for tolerant Arabic, French, and mixed commercial OCR matching.
 */

function normalizeArabicDigits(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u0660-\u0669]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, d => String(d.charCodeAt(0) - 0x06f0));
}

function normalizeOcrText(str) {
  if (str === null || str === undefined) return '';
  return normalizeArabicDigits(str)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // Strip Latin accents (é -> e, à -> a, ç -> c)
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Remove Arabic tashkeel & tatweel
    .replace(/[-_/.,()[\]{}:;'"\\|`~!@#$%^&*+=<>?]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const OCR_STOP_WORDS = new Set([
  'حليب',
  'زيت',
  'ماء',
  'مياه',
  'عصير',
  'قهوه',
  'شاي',
  'سكر',
  'دقيق',
  'فرينه',
  'سميد',
  'طماطم',
  'صابون',
  'منظف',
  'شامبو',
  'بسكويت',
  'شوكولاته',
  'شركه',
  'مؤسسه',
  'متجر',
  'محل',
  'توزيع',
  'تجاره',
  'استيراد',
  'sarl',
  'eurl',
  'spa',
  'snc',
  'ets',
  'distrib',
  'distribution',
  'commerce',
  'huile',
  'lait',
  'eau',
  'jus',
  'sucre',
  'cafe',
  'the',
]);

function tokenizeOcrText(str, { excludeStopWords = true } = {}) {
  const norm = normalizeOcrText(str);
  if (!norm) return [];
  return norm
    .split(' ')
    .filter(token => token.length >= 2 && (!excludeStopWords || !OCR_STOP_WORDS.has(token)));
}

module.exports = {
  normalizeArabicDigits,
  normalizeOcrText,
  tokenizeOcrText,
  OCR_STOP_WORDS,
};
