export interface CsvHeaderDescriptor {
  key: string;
  label: string;
}

export interface ParsedCsvWithHeaders {
  headers: CsvHeaderDescriptor[];
  rows: Record<string, string>[];
}

/**
 * A robust CSV parser for the frontend returning both ordered header descriptors and row records.
 * Supports auto-detection of delimiters (comma, semicolon, tab),
 * UTF-8 BOM removal, and quoted fields with escaped quotes.
 */
export function parseCSVWithHeaders(csvText: string): ParsedCsvWithHeaders {
  if (!csvText || typeof csvText !== 'string') return { headers: [], rows: [] };

  // Remove UTF-8 BOM if present
  let text = csvText;
  if (text.charCodeAt(0) === 0xfeff) {
    text = text.slice(1);
  }

  const lines: string[] = [];
  let currentLine = '';
  let inQuotes = false;
  let atFieldStart = true;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === '"') {
      if (inQuotes) {
        if (text[i + 1] === '"') {
          currentLine += '"';
          i++;
        } else {
          const nextChar = text[i + 1];
          if (
            nextChar === undefined ||
            nextChar === ',' ||
            nextChar === ';' ||
            nextChar === '\t' ||
            nextChar === '\n' ||
            nextChar === '\r'
          ) {
            inQuotes = false;
          }
        }
      } else if (atFieldStart) {
        inQuotes = true;
      }
      atFieldStart = false;
    } else if ((char === '\n' || char === '\r') && !inQuotes) {
      if (char === '\r' && text[i + 1] === '\n') {
        i++; // skip \r\n
      }
      // Preserve leading/trailing tabs for empty columns in TSV files while skipping blank lines
      const hasData = currentLine.includes('\t')
        ? currentLine.length > 0
        : currentLine.trim().length > 0;
      if (hasData) {
        lines.push(currentLine);
      }
      currentLine = '';
      atFieldStart = true;
      continue;
    } else {
      if (!inQuotes && (char === ',' || char === ';' || char === '\t')) {
        atFieldStart = true;
      } else if (atFieldStart && char !== ' ') {
        atFieldStart = false;
      }
    }
    currentLine += char;
  }
  const hasTrailingData = currentLine.includes('\t')
    ? currentLine.length > 0
    : currentLine.trim().length > 0;
  if (hasTrailingData) {
    lines.push(currentLine);
  }

  if (lines.length === 0) return { headers: [], rows: [] };

  const firstLine = lines[0] || '';
  const delimiter = detectDelimiter(firstLine);

  const rawHeaders = parseCSVRow(firstLine, delimiter);
  const headers: CsvHeaderDescriptor[] = [];
  const seenHeaderKeys = new Set<string>();
  rawHeaders.forEach(header => {
    const label = header.trim();
    const key = label.toLowerCase();
    if (key && !seenHeaderKeys.has(key)) {
      seenHeaderKeys.add(key);
      headers.push({ key, label });
    }
  });

  const rows: Record<string, string>[] = [];

  for (let i = 1; i < lines.length; i++) {
    if (!lines[i]) continue;
    const values = parseCSVRow(lines[i] || '', delimiter);
    const obj: Record<string, string> = {};

    rawHeaders.forEach((header, index) => {
      const cleanHeader = header.trim().toLowerCase();
      if (cleanHeader) {
        obj[cleanHeader] = values[index] !== undefined ? values[index] : '';
      }
    });

    rows.push(obj);
  }

  return { headers, rows };
}

/**
 * A robust CSV parser for the frontend returning normalized `{ [lowercaseHeader]: string }` records.
 */
export function parseCSV(csvText: string): Record<string, string>[] {
  return parseCSVWithHeaders(csvText).rows;
}

function detectDelimiter(headerLine: string): string {
  let commaCount = 0;
  let semiCount = 0;
  let tabCount = 0;
  let inQuotes = false;

  for (let i = 0; i < headerLine.length; i++) {
    const char = headerLine[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (!inQuotes) {
      if (char === ',') commaCount++;
      else if (char === ';') semiCount++;
      else if (char === '\t') tabCount++;
    }
  }

  if (semiCount > commaCount && semiCount > tabCount) return ';';
  if (tabCount > commaCount && tabCount > semiCount) return '\t';
  return ',';
}

function parseCSVRow(row: string, delimiter: string = ','): string[] {
  const values: string[] = [];
  let currentValue = '';
  let inQuotes = false;
  let atFieldStart = true;

  for (let i = 0; i < row.length; i++) {
    const char = row[i];
    if (char === '"') {
      if (inQuotes && row[i + 1] === '"') {
        currentValue += '"'; // Escaped quote
        i++;
      } else if (inQuotes) {
        const nextChar = row[i + 1];
        if (nextChar === undefined || nextChar === delimiter || nextChar === ' ') {
          inQuotes = false;
        } else {
          currentValue += char;
        }
      } else if (atFieldStart) {
        inQuotes = true;
      } else {
        currentValue += char;
      }
      atFieldStart = false;
    } else if (char === delimiter && !inQuotes) {
      values.push(currentValue.trim());
      currentValue = '';
      atFieldStart = true;
    } else {
      currentValue += char;
      if (atFieldStart && char !== ' ') {
        atFieldStart = false;
      }
    }
  }
  values.push(currentValue.trim());
  return values;
}
