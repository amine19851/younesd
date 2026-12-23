import * as XLSX from '@e965/xlsx';
import {
  createUniqueImportHeaderKey,
  normalizeImportHeaderText,
  parseCSVWithHeaders,
} from '../../../shared/utils/csvParser';
import { normalizeSupplierNameKey } from './importPreviewHelpers';
import {
  DEFAULT_TEXT_PRESERVED_KEYS,
  buildAutoColumnMapping,
  resolveTextPreservedKeys,
  parseRawImportRows,
  type ImportDetectedHeader,
  type ParseImportPayload,
  type ParsedImportDataset,
} from './importEvaluator';
export * from './importEvaluator';
function formatExcelCellForImport(
  keyLower: string,
  cell: XLSX.CellObject | undefined,
  textPreservedKeys: ReadonlySet<string>
): { value: string; hasContent: boolean } {
  if (!cell || cell.t === 'z') {
    return { value: '', hasContent: false };
  }

  // Formula error cells (#N/A, #DIV/0!, #REF!, etc.) carry numeric internal error codes in `cell.v`;
  // emit the displayed error string so numeric parsing rejects them instead of reading error codes.
  if (cell.t === 'e') {
    const errStr = String(
      cell.w !== undefined ? cell.w : XLSX.utils.format_cell(cell) || '#ERROR'
    ).trim();
    return { value: errStr || '#ERROR', hasContent: true };
  }

  const rawVal = cell.v;
  let cellStr: string;
  if (textPreservedKeys.has(keyLower)) {
    const fmtStr = String(cell.w !== undefined ? cell.w : XLSX.utils.format_cell(cell)).trim();
    // Guard against scientific notation fallback if Excel cell was formatted as General number >11 digits
    if (typeof rawVal === 'number' && Number.isSafeInteger(rawVal) && /e\+/i.test(fmtStr)) {
      cellStr = String(rawVal);
    } else {
      cellStr = fmtStr;
    }
  } else if (typeof rawVal === 'number' && Number.isFinite(rawVal)) {
    cellStr = String(rawVal);
  } else {
    const fmtVal = cell.w !== undefined ? cell.w : XLSX.utils.format_cell(cell);
    cellStr = String(fmtVal ?? rawVal ?? '').trim();
  }

  return { value: cellStr, hasContent: cellStr !== '' };
}

function readExcelHeaderDescriptor(
  headerCell: XLSX.CellObject | undefined
): ImportDetectedHeader | null {
  if (!headerCell || headerCell.t === 'z') return null;
  const rawHeader = headerCell.w !== undefined ? headerCell.w : XLSX.utils.format_cell(headerCell);
  const label = normalizeImportHeaderText(String(rawHeader ?? ''));
  const key = label.toLowerCase();
  if (!key) return null;
  return { key, label };
}

function extractWorksheetHeadersAndRows(
  worksheet: XLSX.WorkSheet,
  textPreservedKeys: ReadonlySet<string> = DEFAULT_TEXT_PRESERVED_KEYS
): { headers: ImportDetectedHeader[]; rows: Record<string, string>[]; rowNumbers: number[] } {
  const ref = worksheet['!ref'];
  const merges = worksheet['!merges'];
  const denseData = (worksheet as XLSX.WorkSheet & { '!data'?: (XLSX.CellObject | undefined)[][] })[
    '!data'
  ];

  if (Array.isArray(denseData)) {
    if (denseData.length === 0) return { headers: [], rows: [], rowNumbers: [] };
    const range = ref ? XLSX.utils.decode_range(ref) : null;
    let headerRowIndex = range ? range.s.r : 0;
    const endRowIndex = denseData.length - 1;

    // Skip single-cell horizontal report banner titles when row + 1 contains actual table headers
    if (
      Array.isArray(merges) &&
      merges.some(m => m.s.r === headerRowIndex && m.e.r === headerRowIndex && m.e.c > m.s.c) &&
      headerRowIndex + 1 < denseData.length
    ) {
      const currCount = (denseData[headerRowIndex] ?? []).filter(
        cell => readExcelHeaderDescriptor(cell) !== null
      ).length;
      const nextCount = (denseData[headerRowIndex + 1] ?? []).filter(
        cell => readExcelHeaderDescriptor(cell) !== null
      ).length;
      if (currCount <= 1 && nextCount >= 2) {
        headerRowIndex++;
      }
    }

    const headerRow = denseData[headerRowIndex];
    if (!headerRow) return { headers: [], rows: [], rowNumbers: [] };

    const columns: Array<{ col: number; baseKey: string; descriptor: ImportDetectedHeader }> = [];
    const headers: ImportDetectedHeader[] = [];
    const usedHeaderKeys = new Set<string>();
    for (let c = 0; c < headerRow.length; c++) {
      const parsedHeader = readExcelHeaderDescriptor(headerRow[c]);
      if (!parsedHeader) continue;
      const unique = createUniqueImportHeaderKey(
        parsedHeader.key,
        parsedHeader.label,
        usedHeaderKeys
      );
      const descriptor: ImportDetectedHeader = { key: unique.key, label: unique.label };
      columns.push({ col: c, baseKey: parsedHeader.key, descriptor });
      headers.push(descriptor);
    }
    if (columns.length === 0 || endRowIndex <= headerRowIndex) {
      return { headers, rows: [], rowNumbers: [] };
    }

    const rows: Record<string, string>[] = [];
    const rowNumbers: number[] = [];
    for (let r = headerRowIndex + 1; r <= endRowIndex; r++) {
      const denseRow = denseData[r];
      if (!denseRow) continue;
      const cleanObj: Record<string, string> = {};
      let hasValue = false;

      for (const colInfo of columns) {
        const formatKey = textPreservedKeys.has(colInfo.descriptor.key)
          ? colInfo.descriptor.key
          : colInfo.baseKey;
        const { value, hasContent } = formatExcelCellForImport(
          formatKey,
          denseRow[colInfo.col],
          textPreservedKeys
        );
        if (hasContent) {
          hasValue = true;
          if (!colInfo.descriptor.sampleValue) {
            colInfo.descriptor.sampleValue = value.slice(0, 32);
          }
        }
        cleanObj[colInfo.descriptor.key] = value;
      }

      if (hasValue) {
        rows.push(cleanObj);
        rowNumbers.push(r + 1);
      }
    }
    return { headers, rows, rowNumbers };
  }

  if (!ref) return { headers: [], rows: [], rowNumbers: [] };

  const range = XLSX.utils.decode_range(ref);
  let headerRowIdx = range.s.r;
  if (
    Array.isArray(merges) &&
    merges.some(m => m.s.r === headerRowIdx && m.e.r === headerRowIdx && m.e.c > m.s.c) &&
    headerRowIdx < range.e.r
  ) {
    let currCount = 0;
    let nextCount = 0;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const colLetter = XLSX.utils.encode_col(c);
      if (
        readExcelHeaderDescriptor(
          worksheet[`${colLetter}${headerRowIdx + 1}`] as XLSX.CellObject | undefined
        )
      ) {
        currCount++;
      }
      if (
        readExcelHeaderDescriptor(
          worksheet[`${colLetter}${headerRowIdx + 2}`] as XLSX.CellObject | undefined
        )
      ) {
        nextCount++;
      }
    }
    if (currCount <= 1 && nextCount >= 2) {
      headerRowIdx++;
    }
  }

  const columns: Array<{ colLetter: string; baseKey: string; descriptor: ImportDetectedHeader }> =
    [];
  const headers: ImportDetectedHeader[] = [];
  const usedHeaderKeys = new Set<string>();

  for (let c = range.s.c; c <= range.e.c; c++) {
    const colLetter = XLSX.utils.encode_col(c);
    const parsedHeader = readExcelHeaderDescriptor(
      worksheet[`${colLetter}${headerRowIdx + 1}`] as XLSX.CellObject | undefined
    );
    if (!parsedHeader) continue;
    const unique = createUniqueImportHeaderKey(
      parsedHeader.key,
      parsedHeader.label,
      usedHeaderKeys
    );
    const descriptor: ImportDetectedHeader = { key: unique.key, label: unique.label };
    columns.push({ colLetter, baseKey: parsedHeader.key, descriptor });
    headers.push(descriptor);
  }

  if (columns.length === 0 || range.e.r <= headerRowIdx) {
    return { headers, rows: [], rowNumbers: [] };
  }

  const rows: Record<string, string>[] = [];
  const rowNumbers: number[] = [];
  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    const cleanObj: Record<string, string> = {};
    let hasValue = false;
    const rowNumberLabel = String(r + 1);

    for (const colInfo of columns) {
      const cell = worksheet[`${colInfo.colLetter}${rowNumberLabel}`] as
        XLSX.CellObject | undefined;
      const formatKey = textPreservedKeys.has(colInfo.descriptor.key)
        ? colInfo.descriptor.key
        : colInfo.baseKey;
      const { value, hasContent } = formatExcelCellForImport(formatKey, cell, textPreservedKeys);
      if (hasContent) {
        hasValue = true;
        if (!colInfo.descriptor.sampleValue) {
          colInfo.descriptor.sampleValue = value.slice(0, 32);
        }
      }
      cleanObj[colInfo.descriptor.key] = value;
    }

    if (hasValue) {
      rows.push(cleanObj);
      rowNumbers.push(r + 1);
    }
  }

  return { headers, rows, rowNumbers };
}

/**
 * Extracts normalized `{ [lowercaseHeader]: string }` records from an Excel worksheet in a
 * single cell pass, using SheetJS dense array storage (`!data`) when available to avoid V8
 * dictionary object overhead on 5k-20k+ row sheets.
 */
export function extractWorksheetNormalizedRows(
  worksheet: XLSX.WorkSheet
): Record<string, string>[] {
  return extractWorksheetHeadersAndRows(worksheet).rows;
}

export function parseImportPayload(payload: ParseImportPayload): ParsedImportDataset {
  const existingBarcodeSet = new Set(payload.existingBarcodes);
  const existingPhoneSet = new Set(payload.existingPhones);
  const existingSupplierNameSet = new Set(
    (payload.existingSupplierNames ?? []).map(n => normalizeSupplierNameKey(n)).filter(Boolean)
  );

  if (payload.kind === 'csv') {
    const { headers, rows: parsed, rowNumbers } = parseCSVWithHeaders(payload.text ?? '');
    const autoMapping = buildAutoColumnMapping(headers, payload.activeTab);
    const appliedMapping = payload.columnMapping
      ? { ...autoMapping, ...payload.columnMapping }
      : autoMapping;
    return {
      sheetNames: [],
      selectedSheet: '',
      detectedHeaders: headers,
      appliedMapping,
      rows: parseRawImportRows(
        parsed,
        payload.activeTab,
        existingBarcodeSet,
        existingPhoneSet,
        appliedMapping,
        rowNumbers,
        existingSupplierNameSet
      ),
    };
  }

  if (!payload.buffer) {
    throw new Error('تعذر قراءة محتوى ملف Excel');
  }

  const workbook = XLSX.read(payload.buffer, { type: 'array', dense: true });
  const sheetNames = workbook.SheetNames || [];
  if (sheetNames.length === 0) {
    throw new Error('ملف Excel فارغ ولا يحتوي على أي صفحة بيانات');
  }

  const targetSheet =
    payload.sheetName && sheetNames.includes(payload.sheetName)
      ? payload.sheetName
      : sheetNames[0]!;
  const worksheet = workbook.Sheets[targetSheet];

  if (!worksheet) {
    if (sheetNames.length > 1) {
      return {
        sheetNames,
        selectedSheet: targetSheet,
        detectedHeaders: [],
        appliedMapping: buildAutoColumnMapping([], payload.activeTab),
        rows: [],
      };
    }
    throw new Error('صفحة البيانات في ملف Excel غير صالحة أو فارغة');
  }

  const textPreservedKeys = resolveTextPreservedKeys(payload.activeTab, payload.columnMapping);
  const {
    headers,
    rows: normalizedRows,
    rowNumbers,
  } = extractWorksheetHeadersAndRows(worksheet, textPreservedKeys);
  const autoMapping = buildAutoColumnMapping(headers, payload.activeTab);
  const appliedMapping = payload.columnMapping
    ? { ...autoMapping, ...payload.columnMapping }
    : autoMapping;

  return {
    sheetNames,
    selectedSheet: targetSheet,
    detectedHeaders: headers,
    appliedMapping,
    rows: parseRawImportRows(
      normalizedRows,
      payload.activeTab,
      existingBarcodeSet,
      existingPhoneSet,
      appliedMapping,
      rowNumbers,
      existingSupplierNameSet
    ),
  };
}
