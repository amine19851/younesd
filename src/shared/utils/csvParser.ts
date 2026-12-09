export interface CsvHeaderDescriptor {
  key: string;
  label: string;
  sampleValue?: string;
}

export interface ParsedCsvWithHeaders {
  headers: CsvHeaderDescriptor[];
  rows: Record<string, string>[];
  rowNumbers: number[];
}

/**
 * Strips invisible bidi/zero-width markers and normalizes whitespace inside spreadsheet headers.
 */
export function normalizeImportHeaderText(raw: string): string {
  return raw
    .replace(/[\uFEFF\u200B\u200E\u200F]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[\r\n\s]+/g, ' ')
    .trim();
}

/**
 * Allocates a unique lowercase lookup key when a spreadsheet repeats the same column title.
 */
export function createUniqueImportHeaderKey(
  baseKey: string,
  label: string,
  usedKeys: Set<string>
): { key: string; label: string } {
  if (!usedKeys.has(baseKey)) {
    usedKeys.add(baseKey);
    return { key: baseKey, label };
  }
  let suffix = 2;
  while (usedKeys.has(`${baseKey}__col_${suffix}`)) {
    suffix++;
  }
  const uniqueKey = `${baseKey}__col_${suffix}`;
  usedKeys.add(uniqueKey);
  return { key: uniqueKey, label: `${label} (#${suffix})` };
}

function detectDelimiterFromText(text: string): string {
  let commaCount = 0;
  let semiCount = 0;
  let tabCount = 0;
  let inQuotes = false;
  let atFieldStart = true;
  let sawHeaderContent = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"') {
      sawHeaderContent = true;
      if (inQuotes && text[i + 1] === '"') {
        i++;
      } else if (inQuotes || atFieldStart) {
        inQuotes = !inQuotes;
      }
      atFieldStart = false;
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (sawHeaderContent) break;
      if (char === '\r' && text[i + 1] === '\n') i++;
      atFieldStart = true;
    } else {
      if (!inQuotes) {
        if (char === ',') {
          commaCount++;
          atFieldStart = true;
        } else if (char === ';') {
          semiCount++;
          atFieldStart = true;
        } else if (char === '\t') {
          tabCount++;
          atFieldStart = true;
          sawHeaderContent = true;
        } else if (char !== ' ') {
          sawHeaderContent = true;
          atFieldStart = false;
        }
      } else if (char !== ' ') {
        sawHeaderContent = true;
      }
    }
  }

  if (semiCount > commaCount && semiCount > tabCount) return ';';
  if (tabCount > commaCount && tabCount > semiCount) return '\t';
  return ',';
}

function isClosingQuoteBoundary(text: string, quoteIndex: number, delimiter: string): boolean {
  for (let j = quoteIndex + 1; j < text.length; j++) {
    const next = text[j]!;
    if (next === delimiter || next === '\n' || next === '\r') return true;
    if (next !== ' ') return false;
  }
  return true;
}

/**
 * Single-pass RFC-compliant CSV/TSV parser returning ordered header descriptors, row records, and
 * 1-based physical starting line numbers. Supports delimiter auto-detection, UTF-8 BOM removal,
 * escaped quotes (`""`), multiline quoted cells, and skipping blank delimiter-only rows.
 */
export function parseCSVWithHeaders(csvText: string): ParsedCsvWithHeaders {
  if (!csvText || typeof csvText !== 'string') return { headers: [], rows: [], rowNumbers: [] };

  let text = csvText;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }
  if (!text.trim() && !text.includes('\t')) {
    return { headers: [], rows: [], rowNumbers: [] };
  }

  const delimiter = detectDelimiterFromText(text);
  const parsedRows: Array<{ values: string[]; lineNumber: number }> = [];
  let rowValues: string[] = [];
  let currentValue = '';
  let inQuotes = false;
  let atFieldStart = true;
  let physicalLine = 1;
  let rowStartLine = 1;

  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"') {
      if (inQuotes && text[i + 1] === '"') {
        currentValue += '"';
        i++;
      } else if (inQuotes && isClosingQuoteBoundary(text, i, delimiter)) {
        inQuotes = false;
      } else if (!inQuotes && atFieldStart) {
        inQuotes = true;
      } else {
        currentValue += char;
      }
      atFieldStart = false;
    } else if (char === delimiter && !inQuotes) {
      rowValues.push(currentValue.trim());
      currentValue = '';
      atFieldStart = true;
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && text[i + 1] === '\n') {
        i++;
      }
      rowValues.push(currentValue.trim());
      if (rowValues.some(val => val !== '')) {
        parsedRows.push({ values: rowValues, lineNumber: rowStartLine });
      }
      physicalLine++;
      rowValues = [];
      currentValue = '';
      atFieldStart = true;
      rowStartLine = physicalLine;
    } else {
      if (char === '\n' || (char === '\r' && text[i + 1] !== '\n')) {
        physicalLine++;
      }
      currentValue += char;
      if (atFieldStart && char !== ' ') {
        atFieldStart = false;
      }
    }
  }

  if (currentValue.length > 0 || rowValues.length > 0) {
    rowValues.push(currentValue.trim());
    if (rowValues.some(val => val !== '')) {
      parsedRows.push({ values: rowValues, lineNumber: rowStartLine });
    }
  }

  if (parsedRows.length === 0) {
    return { headers: [], rows: [], rowNumbers: [] };
  }

  const headerRow = parsedRows[0]!.values;
  const headers: CsvHeaderDescriptor[] = [];
  const colSlots: Array<{ index: number; descriptor: CsvHeaderDescriptor }> = [];
  const usedHeaderKeys = new Set<string>();

  headerRow.forEach((rawHeader, index) => {
    const cleanLabel = normalizeImportHeaderText(rawHeader);
    const baseKey = cleanLabel.toLowerCase();
    if (!baseKey) return;
    const unique = createUniqueImportHeaderKey(baseKey, cleanLabel, usedHeaderKeys);
    const descriptor: CsvHeaderDescriptor = { key: unique.key, label: unique.label };
    headers.push(descriptor);
    colSlots.push({ index, descriptor });
  });

  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];

  for (let i = 1; i < parsedRows.length; i++) {
    const parsedRow = parsedRows[i]!;
    const obj: Record<string, string> = {};
    for (const slot of colSlots) {
      const val = parsedRow.values[slot.index] !== undefined ? parsedRow.values[slot.index]! : '';
      obj[slot.descriptor.key] = val;
      if (!slot.descriptor.sampleValue && val.trim() !== '') {
        slot.descriptor.sampleValue = val.trim().slice(0, 32);
      }
    }
    rows.push(obj);
    rowNumbers.push(parsedRow.lineNumber);
  }

  return { headers, rows, rowNumbers };
}

/**
 * A robust CSV parser for the frontend returning normalized `{ [lowercaseHeader]: string }` records.
 */
export function parseCSV(csvText: string): Record<string, string>[] {
  return parseCSVWithHeaders(csvText).rows;
}
