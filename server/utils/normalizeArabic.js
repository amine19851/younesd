const { stringSimilarity } = require('./stringSimilarity');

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
  'ياغورت',
  'زبادي',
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
  'yaourt',
  'yogourt',
  'farine',
  'semoule',
  'tomate',
  'savon',
  'shampooing',
  'biscuit',
  'chocolat',
]);

function tokenizeOcrText(str, { excludeStopWords = true } = {}) {
  const norm = normalizeOcrText(str);
  if (!norm) return [];
  return norm
    .split(' ')
    .filter(token => token.length >= 2 && (!excludeStopWords || !OCR_STOP_WORDS.has(token)));
}

const ARABIC_TO_PHONETIC_MAP = {
  ا: 'a',
  أ: 'a',
  إ: 'a',
  آ: 'a',
  ٱ: 'a',
  ء: 'a',
  ؤ: 'u',
  ئ: 'i',
  ب: 'b',
  پ: 'b',
  ت: 't',
  ط: 't',
  ث: 's',
  س: 's',
  ص: 's',
  ج: 'j',
  ژ: 'j',
  ح: 'h',
  خ: 'h',
  د: 'd',
  ض: 'd',
  ذ: 'd',
  ظ: 'd',
  ر: 'r',
  ز: 'z',
  ش: 'sh',
  ع: 'a',
  غ: 'g',
  ف: 'f',
  ڤ: 'f',
  ق: 'k',
  ك: 'k',
  گ: 'k',
  ل: 'l',
  م: 'm',
  ن: 'n',
  و: 'u',
  ي: 'i',
  ى: 'i',
  ه: 'h',
  ة: 'h',
};

/**
 * Converts either an Arabic or French/Latin commercial token into a shared
 * phonetic skeleton so bilingual Algerian brand names (e.g. كانديا <-> Candia,
 * صومام <-> Soummam, سيفيتال <-> Cevital, رويبة <-> Rouiba) compare accurately.
 */
function toPhoneticBrandSkeleton(rawToken) {
  const clean = normalizeOcrText(rawToken);
  if (!clean || /^\d+$/.test(clean)) return '';

  let raw = '';
  if (/[\u0600-\u06FF]/.test(clean)) {
    const trimmed =
      clean.length >= 4 && (clean.endsWith('ه') || clean.endsWith('ة'))
        ? clean.slice(0, -1)
        : clean;
    for (const ch of trimmed) {
      if (ARABIC_TO_PHONETIC_MAP[ch]) raw += ARABIC_TO_PHONETIC_MAP[ch];
      else if (/[a-z0-9]/.test(ch)) raw += ch;
    }
  } else {
    const trimmedLatin = clean.length >= 4 && clean.endsWith('e') ? clean.slice(0, -1) : clean;
    raw = trimmedLatin
      .replace(/ph/g, 'f')
      .replace(/ch/g, 'sh')
      .replace(/qu/g, 'k')
      .replace(/eau|au/g, 'u')
      .replace(/ou/g, 'u')
      .replace(/ai|ei/g, 'i')
      .replace(/c(?=[eiy])/g, 's')
      .replace(/[cq]/g, 'k')
      .replace(/g(?=[eiy])/g, 'j')
      .replace(/v/g, 'f')
      .replace(/p/g, 'b')
      .replace(/o/g, 'u')
      .replace(/[ey]/g, 'i')
      .replace(/[^a-z0-9]/g, '');
  }

  return raw.replace(/(.)\1+/g, '$1');
}

/**
 * Computes cross-script Arabic <-> French brand similarity in [0, 1].
 * Returns 0 when strings are in the same script or lack meaningful brand tokens.
 */
function computeCrossScriptPhoneticScore(rawA, rawB) {
  const strA = String(rawA || '');
  const strB = String(rawB || '');
  const aHasAr = /[\u0600-\u06FF]/.test(strA);
  const bHasAr = /[\u0600-\u06FF]/.test(strB);
  const aHasLat = /[a-zA-Z]/.test(strA);
  const bHasLat = /[a-zA-Z]/.test(strB);

  // Only invoke cross-script transliteration when one side contains Arabic and the other Latin
  if (!((aHasAr && bHasLat) || (aHasLat && bHasAr))) {
    return 0;
  }

  const tokensA = tokenizeOcrText(strA, { excludeStopWords: true }).filter(
    t => !/^\d+(?:ml|cl|dl|l|kg|gr|g|مل|سل|لتر|ل|كغ|غ)?$/i.test(t) && t.length >= 3
  );
  const tokensB = tokenizeOcrText(strB, { excludeStopWords: true }).filter(
    t => !/^\d+(?:ml|cl|dl|l|kg|gr|g|مل|سل|لتر|ل|كغ|غ)?$/i.test(t) && t.length >= 3
  );
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const skelsA = tokensA.map(toPhoneticBrandSkeleton).filter(s => s.length >= 3);
  const skelsB = tokensB.map(toPhoneticBrandSkeleton).filter(s => s.length >= 3);
  if (skelsA.length === 0 || skelsB.length === 0) return 0;

  let matchedSum = 0;
  let strongMatches = 0;
  const shorter = skelsA.length <= skelsB.length ? skelsA : skelsB;
  const longer = skelsA.length <= skelsB.length ? skelsB : skelsA;

  for (const sa of shorter) {
    let best = 0;
    for (const sb of longer) {
      const score =
        sa === sb
          ? 1
          : sa.length >= 4 && sb.length >= 4 && (sa.includes(sb) || sb.includes(sa))
            ? 0.9
            : stringSimilarity.compareTwoStrings(sa, sb);
      if (score > best) best = score;
    }
    if (best >= 0.72) {
      strongMatches += 1;
      matchedSum += best;
    }
  }

  if (strongMatches === 0) return 0;
  return matchedSum / shorter.length;
}

module.exports = {
  normalizeArabicDigits,
  normalizeOcrText,
  tokenizeOcrText,
  toPhoneticBrandSkeleton,
  computeCrossScriptPhoneticScore,
  OCR_STOP_WORDS,
};
