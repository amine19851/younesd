export interface StructuredImportErrorDetail {
  row: number;
  code: string;
  message: string;
  name?: string;
  barcode?: string;
  phone?: string;
}

export interface ImportReportErrorEntry {
  row: number;
  source: 'preview' | 'server';
  entityType: 'products' | 'customers' | 'suppliers';
  code?: string;
  message: string;
  name?: string;
  barcode?: string;
  additionalBarcodes?: string[];
  phone?: string;
  company?: string;
  category?: string;
  price?: number;
  cost?: number;
  stock?: number;
  warehouseStock?: number;
  unitType?: string;
  isScale?: boolean;
  minStock?: number;
  address?: string;
  debt?: number;
  creditLimit?: number;
  notes?: string;
}

export interface ImportReportSourceRow {
  row: number;
  name: string;
  barcode: string;
  additionalBarcodes?: string[];
  price: number;
  category?: string;
  cost?: number;
  stock?: number;
  warehouseStock?: number;
  unitType?: string;
  isScale?: boolean;
  minStock?: number;
  phone?: string;
  company?: string;
  address?: string;
  debt?: number;
  creditLimit?: number;
  notes?: string;
  error?: string;
}

/**
 * Maps an evaluated preview row into an `ImportReportErrorEntry` uniformly for both preview
 * error exports and server-error enrichment.
 */
export function toImportReportErrorEntry(
  r: ImportReportSourceRow,
  entityType: 'products' | 'customers' | 'suppliers',
  source: 'preview' | 'server',
  code = ''
): ImportReportErrorEntry {
  return {
    row: r.row,
    source,
    entityType,
    ...(code ? { code } : {}),
    message: source === 'preview' ? r.error || 'خطأ في التحقق' : '',
    name: r.name,
    ...(entityType === 'products'
      ? {
          barcode: r.barcode,
          ...(r.additionalBarcodes && r.additionalBarcodes.length > 0
            ? { additionalBarcodes: r.additionalBarcodes }
            : {}),
          price: r.price,
          cost: r.cost,
          stock: r.stock,
          warehouseStock: r.warehouseStock,
          category: r.category,
          unitType: r.unitType,
          isScale: r.isScale,
          minStock: r.minStock,
        }
      : entityType === 'suppliers'
        ? {
            phone: r.phone || '',
            company: r.company,
            address: r.address,
            category: r.category,
            debt: r.debt,
            creditLimit: r.creditLimit,
            notes: r.notes,
          }
        : {
            phone: r.phone || '',
            address: r.address,
            debt: r.debt,
            creditLimit: r.creditLimit,
          }),
  };
}

/**
 * Escapes a single CSV field and neutralizes formula-injection prefixes (=, +, -, @, tab, CR, LF, |)
 * for non-numeric strings, matching the repository CSV safety standard.
 */
export function escapeImportCsvCell(val: unknown): string {
  if (val === null || val === undefined) return '""';
  if (typeof val === 'number' && Number.isFinite(val)) {
    return `"${val}"`;
  }
  let str = String(val);
  if (/^[=+\-@\t\r\n|]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
}

/**
 * Builds a UTF-8 BOM CSV error report containing original row attributes + failure reason
 * so operators can fix rejected rows in Excel and re-upload cleanly.
 */
export function buildImportErrorsCsv(
  entityType: 'products' | 'customers' | 'suppliers',
  entries: ImportReportErrorEntry[]
): string {
  const headers =
    entityType === 'products'
      ? [
          'رقم الصف',
          'المصدر',
          'الاسم',
          'الباركود',
          'الباركودات الإضافية',
          'السعر',
          'التكلفة',
          'المخزون',
          'مخزون المستودع',
          'التصنيف',
          'نوع الوحدة',
          'ميزان',
          'الحد الأدنى',
          'رمز الخطأ',
          'سبب الخطأ',
        ]
      : entityType === 'suppliers'
        ? [
            'رقم الصف',
            'المصدر',
            'اسم المورد',
            'رقم الهاتف',
            'الشركة',
            'العنوان',
            'الفئة',
            'الدين الافتتاحي',
            'سقف الائتمان',
            'ملاحظات / كود المورد',
            'رمز الخطأ',
            'سبب الخطأ',
          ]
        : [
            'رقم الصف',
            'المصدر',
            'الاسم',
            'رقم الهاتف',
            'العنوان',
            'الدين الافتتاحي',
            'سقف الائتمان',
            'رمز الخطأ',
            'سبب الخطأ',
          ];

  const rows: string[] = [headers.map(escapeImportCsvCell).join(',')];

  for (const item of entries) {
    const sourceLabel = item.source === 'preview' ? 'معاينة' : 'خادم';
    const cells =
      entityType === 'products'
        ? [
            item.row,
            sourceLabel,
            item.name ?? '',
            item.barcode ?? '',
            item.additionalBarcodes?.join(', ') ?? '',
            item.price ?? '',
            item.cost ?? '',
            item.stock ?? '',
            item.warehouseStock ?? '',
            item.category ?? '',
            item.unitType ?? '',
            item.isScale === true ? 'نعم' : item.isScale === false ? 'لا' : '',
            item.minStock ?? '',
            item.code ?? '',
            item.message,
          ]
        : entityType === 'suppliers'
          ? [
              item.row,
              sourceLabel,
              item.name ?? '',
              item.phone ?? '',
              item.company ?? '',
              item.address ?? '',
              item.category ?? '',
              item.debt ?? '',
              item.creditLimit ?? '',
              item.notes ?? '',
              item.code ?? '',
              item.message,
            ]
          : [
              item.row,
              sourceLabel,
              item.name ?? '',
              item.phone ?? '',
              item.address ?? '',
              item.debt ?? '',
              item.creditLimit ?? '',
              item.code ?? '',
              item.message,
            ];
    rows.push(cells.map(escapeImportCsvCell).join(','));
  }

  return `\uFEFF${rows.join('\r\n')}\r\n`;
}

/**
 * Exports a UTF-8 BOM CSV audit report of rows whose raw quantities were negative in the uploaded
 * spreadsheet so store staff can verify shelf inventory before/after zeroing.
 */
export function buildNegativeStockCsv(rows: ImportReportSourceRow[]): string {
  const headers = [
    'رقم الصف',
    'الاسم',
    'الباركود',
    'مخزون المحل الأصلي',
    'مخزون المستودع الأصلي',
    'سعر البيع',
    'التكلفة',
    'التصنيف',
  ];
  const lines = [headers.map(escapeImportCsvCell).join(',')];
  for (const item of rows) {
    const cells = [
      item.row,
      item.name ?? '',
      item.barcode ?? '',
      item.stock ?? 0,
      item.warehouseStock ?? 0,
      item.price ?? '',
      item.cost ?? '',
      item.category ?? '',
    ];
    lines.push(cells.map(escapeImportCsvCell).join(','));
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function parseFallbackErrorLine(rawLine: unknown, index: number): StructuredImportErrorDetail {
  const text = String(rawLine ?? '').trim();
  const match = text.match(/^السطر\s+(\d+)\s*:\s*(.+)$/);
  if (match) {
    return {
      row: Number(match[1]) || index + 1,
      code: 'SERVER_VALIDATION_ERROR',
      message: (match[2] || text).trim(),
    };
  }
  return {
    row: index + 1,
    code: 'SERVER_VALIDATION_ERROR',
    message: text,
  };
}

/**
 * Merges structured `errorDetails` (or parses legacy `errors[]` strings) with original submitted
 * row attributes keyed by row number so the exported error report preserves full user data.
 */
export function normalizeServerImportErrors(
  entityType: 'products' | 'customers' | 'suppliers',
  errorDetails: unknown,
  fallbackErrors: unknown,
  submittedRowsByNumber: Map<number, ImportReportErrorEntry>
): ImportReportErrorEntry[] {
  const rawDetails: StructuredImportErrorDetail[] = [];

  if (Array.isArray(errorDetails) && errorDetails.length > 0) {
    for (let i = 0; i < errorDetails.length; i++) {
      const item = errorDetails[i];
      if (item && typeof item === 'object') {
        const rec = item as Record<string, unknown>;
        rawDetails.push({
          row: Number(rec.row) || i + 1,
          code: typeof rec.code === 'string' && rec.code ? rec.code : 'SERVER_VALIDATION_ERROR',
          message: typeof rec.message === 'string' ? rec.message : String(rec.message ?? ''),
          ...(typeof rec.name === 'string' && rec.name ? { name: rec.name } : {}),
          ...(typeof rec.barcode === 'string' && rec.barcode ? { barcode: rec.barcode } : {}),
          ...(typeof rec.phone === 'string' && rec.phone ? { phone: rec.phone } : {}),
        });
      }
    }
  } else if (Array.isArray(fallbackErrors)) {
    for (let i = 0; i < fallbackErrors.length; i++) {
      rawDetails.push(parseFallbackErrorLine(fallbackErrors[i], i));
    }
  }

  return rawDetails.map(detail => {
    const submitted = submittedRowsByNumber.get(detail.row);
    return {
      ...(submitted ?? {}),
      row: detail.row,
      source: 'server',
      entityType,
      code: detail.code,
      message: detail.message,
      name: detail.name ?? submitted?.name,
      barcode: detail.barcode ?? submitted?.barcode,
      phone: detail.phone ?? submitted?.phone,
    };
  });
}

/**
 * Computes lowercase SHA-256 hex digest when WebCrypto `subtle.digest` is available (localhost/HTTPS).
 * Returns null cleanly on insecure HTTP LAN origins or restricted environments without blocking import.
 */
export async function computeFileSha256Hex(file: Blob): Promise<string | null> {
  try {
    if (
      typeof crypto === 'undefined' ||
      !crypto.subtle ||
      typeof crypto.subtle.digest !== 'function' ||
      typeof file.arrayBuffer !== 'function'
    ) {
      return null;
    }
    const buffer = await file.arrayBuffer();
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(digest))
      .map(b => b.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

/**
 * Triggers a client-side file download from an in-memory Blob and revokes the temporary object URL.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
