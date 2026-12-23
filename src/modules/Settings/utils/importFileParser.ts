import * as XLSX from '@e965/xlsx';
import {
  createUniqueImportHeaderKey,
  normalizeImportHeaderText,
  parseCSVWithHeaders,
} from '../../../shared/utils/csvParser';
import {
  isFractionalImportUnit,
  isPlaceholderCustomerName,
  normalizeDebtFloatZeroDust,
  normalizeImportSalePriceDinars,
  normalizeImportUnitType,
  normalizeSupplierNameKey,
  parseAdditionalBarcodesList,
  parseImportBooleanFlag,
  sanitizeImportedPhone,
  stripImportControlChars,
} from './importPreviewHelpers';
import { toCents } from '../../../core/financial/money';

export type ImportEntityType = 'products' | 'customers' | 'suppliers';

export type ProductCanonicalField =
  | 'name'
  | 'barcode'
  | 'additionalBarcodes'
  | 'price'
  | 'cost'
  | 'stock'
  | 'warehouseStock'
  | 'category'
  | 'unitType'
  | 'isScale'
  | 'minStock';

export type CustomerCanonicalField = 'name' | 'phone' | 'address' | 'debt' | 'creditLimit';

export type SupplierCanonicalField =
  'name' | 'phone' | 'company' | 'address' | 'category' | 'debt' | 'creditLimit' | 'notes';

export type ImportCanonicalField =
  ProductCanonicalField | CustomerCanonicalField | SupplierCanonicalField;

export type ImportColumnMapping = Partial<Record<ImportCanonicalField, string>>;

export interface ImportDetectedHeader {
  key: string;
  label: string;
  sampleValue?: string;
}

export interface ImportFieldDescriptor {
  field: ImportCanonicalField;
  labelAr: string;
  required: boolean;
  aliases: readonly string[];
  isText: boolean;
}

export interface PreviewRow {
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
  status: string;
  error?: string;
}

export interface EvaluatedPreviewRow extends PreviewRow {
  sourceRowNumbers?: number[];
  originalStock?: number;
  originalWarehouseStock?: number;
  originalDebt?: number;
  negativeStockZeroed?: boolean;
  subDinarDebtZeroed?: boolean;
  fractionalUnitAutoDetected?: boolean;
  effectivePrice: number;
}

export interface PreviewTransformOptions {
  roundTo5: boolean;
  mergeMultiBarcode?: boolean;
  zeroNegativeStock?: boolean;
  autoKiloForFractional?: boolean;
  zeroSubDinarDebt?: boolean;
  excludePlaceholderCustomers?: boolean;
  existingBarcodeSet?: ReadonlySet<string>;
  existingPhoneSet?: ReadonlySet<string>;
  existingSupplierNameSet?: ReadonlySet<string>;
}

export interface PreviewDatasetStats {
  potentialMultiBarcodeGroups: number;
  mergedGroupCount: number;
  mergedExtraBarcodeCount: number;
  literalDuplicateRemovedCount: number;
  negativeStockRowCount: number;
  fractionalNonScaleRowCount: number;
  smallPriceRoundTo5Count: number;
  subDinarDebtRowCount: number;
  placeholderCustomerRowCount: number;
  negativeDebtRowCount: number;
}

export interface EvaluatedPreviewDataset {
  rows: EvaluatedPreviewRow[];
  stats: PreviewDatasetStats;
  negativeRowsRaw: PreviewRow[];
}

export interface ParseImportPayload {
  kind: 'csv' | 'excel';
  text?: string;
  buffer?: ArrayBuffer;
  activeTab: ImportEntityType;
  sheetName?: string;
  existingBarcodes: string[];
  existingPhones: string[];
  existingSupplierNames?: string[];
  columnMapping?: ImportColumnMapping;
}

export interface ParsedImportDataset {
  sheetNames: string[];
  selectedSheet: string;
  detectedHeaders: ImportDetectedHeader[];
  appliedMapping: ImportColumnMapping;
  rows: PreviewRow[];
}

export interface ImportWorkerRequest {
  id: number;
  payload: ParseImportPayload;
}

export interface ImportWorkerResponse {
  id: number;
  ok: boolean;
  result?: ParsedImportDataset;
  error?: string;
}

export const PRODUCT_IMPORT_FIELDS: readonly ImportFieldDescriptor[] = [
  {
    field: 'name',
    labelAr: 'اسم المنتج',
    required: true,
    aliases: [
      'name',
      'اسم',
      'الاسم',
      'اسم المنتج',
      'nom',
      'article',
      'designation',
      'désignation',
      'produit',
      'libelle',
      'libellé',
      'product',
      'product name',
      'الوصف',
    ],
    isText: true,
  },
  {
    field: 'barcode',
    labelAr: 'الباركود',
    required: true,
    aliases: [
      'barcode',
      'باركود',
      'الباركود',
      'كود',
      'الرمز',
      'code',
      'code barre',
      'code-barre',
      'code_barre',
      'ean',
      'ean13',
      'sku',
      'ref',
      'réf',
      'reference',
      'référence',
      'sansnom1',
    ],
    isText: true,
  },
  {
    field: 'additionalBarcodes',
    labelAr: 'باركودات إضافية',
    required: false,
    aliases: [
      'additionalbarcodes',
      'additional_barcodes',
      'الباركودات الإضافية',
      'باركودات إضافية',
      'الباركود الإضافي',
      'باركود بديل',
      'كود بديل',
      'codes barres additionnels',
      'autres codes',
      'alt barcodes',
      'aliases',
    ],
    isText: true,
  },
  {
    field: 'price',
    labelAr: 'سعر البيع',
    required: true,
    aliases: [
      'price',
      'سعر',
      'السعر',
      'سعر البيع',
      'ثمن البيع',
      'prix',
      'prix de vente',
      'prix vente',
      'pv',
      'pu',
      'tarif',
      'sale price',
    ],
    isText: false,
  },
  {
    field: 'cost',
    labelAr: 'التكلفة / الشراء',
    required: false,
    aliases: [
      'cost',
      'التكلفة',
      'تكلفة',
      'سعر الشراء',
      'الشراء',
      'prix achat',
      "prix d'achat",
      'cout',
      'coût',
      'pa',
      'buy price',
      'purchase price',
    ],
    isText: false,
  },
  {
    field: 'stock',
    labelAr: 'مخزون المحل',
    required: false,
    aliases: [
      'stock',
      'الكمية',
      'المخزون',
      'مخزون المحل',
      'المحل',
      'كمية المحل',
      'qte',
      'qté',
      'quantite',
      'quantité',
      'qty',
      'quantity',
      'shop stock',
    ],
    isText: false,
  },
  {
    field: 'warehouseStock',
    labelAr: 'مخزون المستودع',
    required: false,
    aliases: [
      'warehousestock',
      'مخزون المستودع',
      'المستودع',
      'المخزن',
      'الكمية بالمستودع',
      'warehouse',
      'depot',
      'dépôt',
      'reserve',
      'réserve',
    ],
    isText: false,
  },
  {
    field: 'category',
    labelAr: 'التصنيف',
    required: false,
    aliases: [
      'category',
      'التصنيف',
      'تصنيف',
      'الفئة',
      'الصنف',
      'العائلة',
      'categorie',
      'catégorie',
      'famille',
      'rayon',
    ],
    isText: true,
  },
  {
    field: 'unitType',
    labelAr: 'نوع الوحدة',
    required: false,
    aliases: ['unittype', 'unit', 'الوحدة', 'نوع الوحدة', 'وحدة القياس', 'unite', 'unité'],
    isText: true,
  },
  {
    field: 'isScale',
    labelAr: 'منتج ميزان',
    required: false,
    aliases: [
      'isscale',
      'scale',
      'ميزان',
      'بالوزن',
      'قابل للتجزئة',
      'منتج ميزان',
      'balance',
      'pesee',
      'pesée',
    ],
    isText: true,
  },
  {
    field: 'minStock',
    labelAr: 'الحد الأدنى للمخزون',
    required: false,
    aliases: [
      'minstock',
      'الحد الأدنى',
      'الحد الادنى',
      'حد التنبيه',
      'تنبيه المخزون',
      'stock min',
      'min stock',
      'seuil',
    ],
    isText: false,
  },
];

export const CUSTOMER_IMPORT_FIELDS: readonly ImportFieldDescriptor[] = [
  {
    field: 'name',
    labelAr: 'اسم الزبون',
    required: true,
    aliases: [
      'name',
      'اسم',
      'الاسم',
      'الإسم',
      'اللقب',
      'لقب',
      'الاسم واللقب',
      'اسم الزبون',
      'الزبون',
      'زبون',
      'اسم العميل',
      'العميل',
      'client',
      'nom',
      'nom client',
      'customer',
      'full name',
      'fullname',
      'raison sociale',
    ],
    isText: true,
  },
  {
    field: 'phone',
    labelAr: 'رقم الهاتف',
    required: false,
    aliases: [
      'phone',
      'هاتف',
      'رقم الهاتف',
      'الهاتف',
      'الجوال',
      'رقم الجوال',
      'الموبايل',
      'نقال',
      'النقال',
      'رقم النقال',
      'هاتف الزبون',
      'tel',
      'tél',
      'telephone',
      'téléphone',
      'gsm',
      'mobile',
    ],
    isText: true,
  },
  {
    field: 'address',
    labelAr: 'العنوان',
    required: false,
    aliases: [
      'address',
      'عنوان',
      'العنوان',
      'الولاية',
      'البلدية',
      'الحي',
      'المنطقة',
      'موقع',
      'adresse',
      'ville',
      'city',
      'wilaya',
    ],
    isText: true,
  },
  {
    field: 'debt',
    labelAr: 'الدين الافتتاحي',
    required: false,
    aliases: [
      'debt',
      'الدين الحالي',
      'الرصيد الحالي',
      'كريدي',
      'الكريدي',
      'الدين الافتتاحي',
      'الرصيد الافتتاحي',
      'الدين الاولي',
      'الدين الأولي',
      'دين',
      'الدين',
      'الرصيد',
      'رصيد',
      'الباقي',
      'باقي',
      'dette',
      'solde actuel',
      'solde',
      'creance',
      'créance',
      'crédit',
      'credit client',
      'balance',
      'opening balance',
    ],
    isText: false,
  },
  {
    field: 'creditLimit',
    labelAr: 'سقف الائتمان',
    required: false,
    aliases: [
      'creditlimit',
      'سقف الائتمان',
      'حد الائتمان',
      'الحد الائتماني',
      'سقف الكريدي',
      'سقف الدين',
      'plafond',
      'credit',
      'limite credit',
    ],
    isText: false,
  },
];

export const SUPPLIER_IMPORT_FIELDS: readonly ImportFieldDescriptor[] = [
  {
    field: 'name',
    labelAr: 'اسم المورد',
    required: true,
    aliases: [
      'المورد',
      'اسم المورد',
      'مورد',
      'name',
      'اسم',
      'الاسم',
      'الإسم',
      'اللقب',
      'fournisseur',
      'nom fournisseur',
      'supplier',
      'supplier name',
      'vendor',
      'nom',
      'raison sociale',
    ],
    isText: true,
  },
  {
    field: 'phone',
    labelAr: 'رقم الهاتف',
    required: false,
    aliases: [
      'رقم الهاتف',
      'هاتف',
      'الهاتف',
      'هاتف المورد',
      'الجوال',
      'رقم الجوال',
      'الموبايل',
      'نقال',
      'النقال',
      'phone',
      'tel',
      'tél',
      'telephone',
      'téléphone',
      'gsm',
      'mobile',
    ],
    isText: true,
  },
  {
    field: 'debt',
    labelAr: 'الدين الحالي / الافتتاحي',
    required: false,
    aliases: [
      'الدين الحالي',
      'الرصيد الحالي',
      'debt',
      'الدين الافتتاحي',
      'الرصيد الافتتاحي',
      'كريدي',
      'الكريدي',
      'الدين',
      'دين',
      'الرصيد',
      'رصيد',
      'الدين الاولي',
      'الدين الأولي',
      'solde actuel',
      'dette',
      'solde',
      'balance',
      'opening balance',
    ],
    isText: false,
  },
  {
    field: 'company',
    labelAr: 'الشركة / المؤسسة',
    required: false,
    aliases: ['company', 'الشركة', 'شركة', 'المؤسسة', 'مؤسسة', 'societe', 'société', 'entreprise'],
    isText: true,
  },
  {
    field: 'address',
    labelAr: 'العنوان',
    required: false,
    aliases: [
      'address',
      'عنوان',
      'العنوان',
      'الولاية',
      'البلدية',
      'المنطقة',
      'adresse',
      'ville',
      'city',
      'wilaya',
    ],
    isText: true,
  },
  {
    field: 'category',
    labelAr: 'الفئة / النشاط',
    required: false,
    aliases: ['category', 'الفئة', 'النشاط', 'التصنيف', 'categorie', 'catégorie', 'activité'],
    isText: true,
  },
  {
    field: 'creditLimit',
    labelAr: 'سقف الائتمان',
    required: false,
    aliases: ['creditlimit', 'سقف الائتمان', 'حد الائتمان', 'الحد الائتماني', 'plafond'],
    isText: false,
  },
  {
    field: 'notes',
    labelAr: 'ملاحظات / كود المورد',
    required: false,
    aliases: ['كود المورد', 'الرمز', 'كود', 'ملاحظات', 'notes', 'code fournisseur', 'code'],
    isText: true,
  },
];

export function getImportFieldDescriptors(
  activeTab: ImportEntityType
): readonly ImportFieldDescriptor[] {
  if (activeTab === 'products') return PRODUCT_IMPORT_FIELDS;
  if (activeTab === 'suppliers') return SUPPLIER_IMPORT_FIELDS;
  return CUSTOMER_IMPORT_FIELDS;
}

const DEFAULT_TEXT_PRESERVED_KEYS = new Set<string>(
  [...PRODUCT_IMPORT_FIELDS, ...CUSTOMER_IMPORT_FIELDS, ...SUPPLIER_IMPORT_FIELDS]
    .filter(descriptor => descriptor.isText)
    .flatMap(descriptor => descriptor.aliases)
);

/**
 * Automatically maps detected spreadsheet headers to canonical SuperPOS fields using known
 * Arabic, French, and English aliases while keeping each source header mapped once by priority.
 */
export function buildAutoColumnMapping(
  detectedHeaders: readonly ImportDetectedHeader[],
  activeTab: ImportEntityType
): ImportColumnMapping {
  const descriptors = getImportFieldDescriptors(activeTab);
  const availableKeys = new Set(detectedHeaders.map(header => header.key));
  const usedKeys = new Set<string>();
  const mapping: ImportColumnMapping = {};

  for (const descriptor of descriptors) {
    let matchedKey = '';
    for (const alias of descriptor.aliases) {
      if (availableKeys.has(alias) && !usedKeys.has(alias)) {
        matchedKey = alias;
        usedKeys.add(alias);
        break;
      }
    }
    mapping[descriptor.field] = matchedKey;
  }

  return mapping;
}

function resolveTextPreservedKeys(
  activeTab: ImportEntityType,
  columnMapping?: ImportColumnMapping
): ReadonlySet<string> {
  if (!columnMapping) return DEFAULT_TEXT_PRESERVED_KEYS;
  const textKeys = new Set<string>(DEFAULT_TEXT_PRESERVED_KEYS);
  for (const descriptor of getImportFieldDescriptors(activeTab)) {
    if (!descriptor.isText) continue;
    const mappedKey = columnMapping[descriptor.field];
    if (mappedKey) {
      textKeys.add(mappedKey);
    }
  }
  return textKeys;
}

function resolveFieldValue(
  row: Record<string, string>,
  descriptorMap: ReadonlyMap<ImportCanonicalField, ImportFieldDescriptor>,
  field: ImportCanonicalField,
  columnMapping?: ImportColumnMapping
): string | undefined {
  if (columnMapping && Object.prototype.hasOwnProperty.call(columnMapping, field)) {
    const mappedKey = columnMapping[field] ?? '';
    return mappedKey ? row[mappedKey] : undefined;
  }

  const descriptor = descriptorMap.get(field);
  if (!descriptor) return undefined;
  for (const alias of descriptor.aliases) {
    const candidate = row[alias];
    if (candidate !== undefined && candidate !== '') {
      return candidate;
    }
  }
  return undefined;
}

const ARABIC_DIGIT_OFFSET = 0x0660 - 0x0030;
const EXTENDED_ARABIC_DIGIT_OFFSET = 0x06f0 - 0x0030;

function normalizeUnicodeNumberChars(input: string): string {
  return input
    .replace(/[\u0660-\u0669]/g, ch => String.fromCharCode(ch.charCodeAt(0) - ARABIC_DIGIT_OFFSET))
    .replace(/[\u06f0-\u06f9]/g, ch =>
      String.fromCharCode(ch.charCodeAt(0) - EXTENDED_ARABIC_DIGIT_OFFSET)
    )
    .replace(/\u066b/g, '.')
    .replace(/\u066c/g, '');
}

export function parseLocalizedNumber(raw: unknown): number {
  if (typeof raw === 'number') {
    return Object.is(raw, -0) ? 0 : raw;
  }
  const s = normalizeUnicodeNumberChars(String(raw ?? ''))
    .replace(/[\uFEFF\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/دينار\s*جزائري|دينار|د\.?\s*ج/g, '')
    .replace(/(^|[^a-zA-Z])(dzd|da)(?=[^a-zA-Z]|$)/gi, '$1')
    .trim()
    .replace(/\u00a0/g, '')
    .replace(/\s+/g, '');
  if (!s) return NaN;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  let parsed: number;
  if (lastComma !== -1 && lastDot !== -1) {
    // Whichever separator appears last is decimal; the other is thousands separator
    if (lastComma > lastDot) {
      parsed = Number(s.replace(/\./g, '').replace(',', '.'));
    } else {
      parsed = Number(s.replace(/,/g, ''));
    }
  } else if (lastComma !== -1) {
    parsed = Number(s.replace(',', '.'));
  } else {
    parsed = Number(s);
  }
  return Object.is(parsed, -0) ? 0 : parsed;
}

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

function validateProductRow(
  row: PreviewRow,
  seenBarcodes: Set<string>,
  existingBarcodeSet: ReadonlySet<string> | undefined,
  options: { roundTo5: boolean; checkCostVsPrice: boolean }
): { isValid: boolean; error: string | undefined; effectivePrice: number } {
  const { name, barcode, price, cost, stock, warehouseStock, unitType, isScale, minStock } = row;
  const additionalBarcodes = row.additionalBarcodes ?? [];
  const allBarcodes = [barcode, ...additionalBarcodes].filter(Boolean);

  const hasValidCost = cost === undefined || (Number.isFinite(cost) && cost >= 0);
  const hasValidStock = stock === undefined || (Number.isFinite(stock) && stock >= 0);
  const hasValidWarehouseStock =
    warehouseStock === undefined || (Number.isFinite(warehouseStock) && warehouseStock >= 0);
  const hasValidMinStock =
    minStock === undefined ||
    (Number.isFinite(minStock) && minStock >= 0 && Number.isInteger(minStock));
  const allowsFraction = isFractionalImportUnit(unitType, isScale);
  const effectiveShopStock = stock ?? 0;
  const effectiveWarehouseStock = warehouseStock ?? 0;
  const fractionalViolation =
    !allowsFraction &&
    hasValidStock &&
    hasValidWarehouseStock &&
    (!Number.isInteger(effectiveShopStock) || !Number.isInteger(effectiveWarehouseStock));

  const effectivePrice =
    Number.isFinite(price) && price > 0
      ? options.roundTo5
        ? normalizeImportSalePriceDinars(price)
        : price
      : 0;

  let error: string | undefined = undefined;
  let isValid =
    name.length > 0 &&
    barcode.length > 0 &&
    Number.isFinite(price) &&
    price > 0 &&
    hasValidCost &&
    hasValidStock &&
    hasValidWarehouseStock &&
    hasValidMinStock &&
    !fractionalViolation;

  if (!name.length) {
    error = 'اسم المنتج مفقود';
  } else if (!barcode.length) {
    error = 'الباركود مفقود';
  } else if (allBarcodes.some(code => seenBarcodes.has(code))) {
    isValid = false;
    error = 'الباركود مكرر داخل نفس الملف';
  } else if (
    existingBarcodeSet
      ? allBarcodes.some(code => existingBarcodeSet.has(code))
      : row.error === 'الباركود موجود مسبقاً في المتجر'
  ) {
    isValid = false;
    error = 'الباركود موجود مسبقاً في المتجر';
  } else if (!Number.isFinite(price) || price <= 0) {
    error = 'السعر غير صالح';
  } else if (!hasValidCost || !hasValidStock || !hasValidWarehouseStock || !hasValidMinStock) {
    error = 'التكلفة أو المخزون غير صالحين';
  } else if (fractionalViolation) {
    error = 'كمية المخزون للمنتجات بالوحدة يجب أن تكون عدداً صحيحاً';
  } else if (options.checkCostVsPrice && cost !== undefined && effectivePrice < cost) {
    isValid = false;
    error = 'سعر البيع أقل من سعر التكلفة';
  }

  if (isValid && allBarcodes.length > 0) {
    for (const code of allBarcodes) {
      seenBarcodes.add(code);
    }
  }

  return { isValid, error, effectivePrice };
}

function validateCustomerRow(
  row: PreviewRow,
  seenPhones: Set<string>,
  existingPhoneSet: ReadonlySet<string> | undefined
): { isValid: boolean; error: string | undefined } {
  const { name, phone = '', debt, creditLimit } = row;
  const hasValidDebt = debt === undefined || (Number.isFinite(debt) && debt >= 0);
  const hasValidCredit =
    creditLimit === undefined || (Number.isFinite(creditLimit) && creditLimit >= 0);

  let isValid = name.length > 0 && hasValidDebt && hasValidCredit;
  let error: string | undefined = undefined;

  if (!name.length) {
    error = 'الاسم مفقود';
  } else if (!hasValidDebt || !hasValidCredit) {
    error = 'قيمة الدين أو سقف الائتمان غير صالحة';
  } else if (phone && seenPhones.has(phone)) {
    isValid = false;
    error = 'رقم الهاتف مكرر داخل نفس الملف';
  } else if (
    phone &&
    (existingPhoneSet
      ? existingPhoneSet.has(phone)
      : row.error === 'رقم الهاتف مسجل مسبقاً لدى زبون حالي')
  ) {
    isValid = false;
    error = 'رقم الهاتف مسجل مسبقاً لدى زبون حالي';
  }

  if (isValid && phone) {
    seenPhones.add(phone);
  }

  return { isValid, error };
}

function validateSupplierRow(
  row: PreviewRow,
  seenNames: Set<string>,
  seenPhones: Set<string>,
  existingSupplierNameSet: ReadonlySet<string> | undefined,
  existingPhoneSet: ReadonlySet<string> | undefined
): { isValid: boolean; error: string | undefined } {
  const { name, phone = '', debt, creditLimit } = row;
  const nameKey = normalizeSupplierNameKey(name);
  const hasFiniteDebt = debt === undefined || Number.isFinite(debt);
  const isNegativeDebt = debt !== undefined && Number.isFinite(debt) && debt < 0;
  const hasValidCredit =
    creditLimit === undefined || (Number.isFinite(creditLimit) && creditLimit >= 0);

  let isValid = name.length > 0 && hasFiniteDebt && !isNegativeDebt && hasValidCredit;
  let error: string | undefined = undefined;

  if (!name.length) {
    error = 'اسم المورد مفقود';
  } else if (isNegativeDebt) {
    isValid = false;
    error = 'الرصيد السالب غير مقبول — يجب أن يكون الدين 0 أو موجباً';
  } else if (!hasFiniteDebt || !hasValidCredit) {
    isValid = false;
    error = 'قيمة الدين أو سقف الائتمان غير صالحة';
  } else if (seenNames.has(nameKey)) {
    isValid = false;
    error = 'اسم المورد مكرر داخل نفس الملف';
  } else if (
    existingSupplierNameSet
      ? existingSupplierNameSet.has(nameKey)
      : row.error === 'المورد مسجل مسبقاً في المتجر'
  ) {
    isValid = false;
    error = 'المورد مسجل مسبقاً في المتجر';
  } else if (phone && seenPhones.has(phone)) {
    isValid = false;
    error = 'رقم الهاتف مكرر داخل نفس الملف';
  } else if (
    phone &&
    (existingPhoneSet
      ? existingPhoneSet.has(phone)
      : row.error === 'رقم الهاتف مسجل مسبقاً لدى مورد حالي')
  ) {
    isValid = false;
    error = 'رقم الهاتف مسجل مسبقاً لدى مورد حالي';
  }

  if (isValid) {
    seenNames.add(nameKey);
    if (phone) {
      seenPhones.add(phone);
    }
  }

  return { isValid, error };
}

/**
 * Normalizes and validates parsed spreadsheet records against active import rules and store duplicates.
 */
export function parseRawImportRows(
  parsed: Record<string, string>[],
  activeTab: ImportEntityType,
  existingBarcodeSet: ReadonlySet<string>,
  existingPhoneSet: ReadonlySet<string>,
  columnMapping?: ImportColumnMapping,
  rowNumbers?: number[],
  existingSupplierNameSet?: ReadonlySet<string>
): PreviewRow[] {
  const seenBarcodes = new Set<string>();
  const seenPhones = new Set<string>();
  const seenSupplierNames = new Set<string>();
  const descriptorMap = new Map(
    getImportFieldDescriptors(activeTab).map(descriptor => [descriptor.field, descriptor])
  );

  return parsed.map((row, idx) => {
    const rowNumber = rowNumbers?.[idx] ?? idx + 2;

    if (activeTab === 'products') {
      const name = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'name', columnMapping) ?? ''
      ).trim();
      const barcode = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'barcode', columnMapping) ?? ''
      ).trim();
      const rawAdditional = resolveFieldValue(
        row,
        descriptorMap,
        'additionalBarcodes',
        columnMapping
      );
      const additionalBarcodes = parseAdditionalBarcodesList(rawAdditional, barcode);
      const price = parseLocalizedNumber(
        resolveFieldValue(row, descriptorMap, 'price', columnMapping) || '0'
      );
      const category = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'category', columnMapping) ?? ''
      ).trim();
      const rawCost = resolveFieldValue(row, descriptorMap, 'cost', columnMapping);
      const cost =
        rawCost !== undefined && String(rawCost).trim() !== ''
          ? parseLocalizedNumber(rawCost)
          : undefined;
      const rawStock = resolveFieldValue(row, descriptorMap, 'stock', columnMapping);
      const stock =
        rawStock !== undefined && String(rawStock).trim() !== ''
          ? parseLocalizedNumber(rawStock)
          : undefined;
      const rawWarehouseStock = resolveFieldValue(
        row,
        descriptorMap,
        'warehouseStock',
        columnMapping
      );
      const warehouseStock =
        rawWarehouseStock !== undefined && String(rawWarehouseStock).trim() !== ''
          ? parseLocalizedNumber(rawWarehouseStock)
          : undefined;
      const unitType = normalizeImportUnitType(
        stripImportControlChars(
          resolveFieldValue(row, descriptorMap, 'unitType', columnMapping) ?? ''
        )
      );
      const isScale = parseImportBooleanFlag(
        resolveFieldValue(row, descriptorMap, 'isScale', columnMapping)
      );
      const rawMinStock = resolveFieldValue(row, descriptorMap, 'minStock', columnMapping);
      const minStock =
        rawMinStock !== undefined && String(rawMinStock).trim() !== ''
          ? parseLocalizedNumber(rawMinStock)
          : undefined;

      const draftRow: PreviewRow = {
        row: rowNumber,
        name,
        barcode,
        ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
        price: Number.isFinite(price) ? price : 0,
        ...(category ? { category } : {}),
        ...(cost !== undefined && Number.isFinite(cost) ? { cost } : {}),
        ...(stock !== undefined && Number.isFinite(stock) ? { stock } : {}),
        ...(warehouseStock !== undefined && Number.isFinite(warehouseStock)
          ? { warehouseStock }
          : {}),
        ...(unitType ? { unitType } : {}),
        ...(isScale !== undefined ? { isScale } : {}),
        ...(minStock !== undefined && Number.isFinite(minStock) ? { minStock } : {}),
        status: 'valid',
      };

      const validation = validateProductRow(draftRow, seenBarcodes, existingBarcodeSet, {
        roundTo5: false,
        checkCostVsPrice: false,
      });

      return {
        ...draftRow,
        status: validation.isValid ? 'valid' : 'error',
        error: validation.error,
      };
    }

    if (activeTab === 'suppliers') {
      const name = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'name', columnMapping) ?? ''
      ).trim();
      const phone = sanitizeImportedPhone(
        resolveFieldValue(row, descriptorMap, 'phone', columnMapping) ?? ''
      );
      const company = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'company', columnMapping) ?? ''
      ).trim();
      const address = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'address', columnMapping) ?? ''
      ).trim();
      const category = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'category', columnMapping) ?? ''
      ).trim();
      const notes = stripImportControlChars(
        resolveFieldValue(row, descriptorMap, 'notes', columnMapping) ?? ''
      ).trim();
      const rawDebt = resolveFieldValue(row, descriptorMap, 'debt', columnMapping);
      const parsedDebt =
        rawDebt !== undefined && String(rawDebt).trim() !== ''
          ? parseLocalizedNumber(rawDebt)
          : undefined;
      const debt = parsedDebt !== undefined ? normalizeDebtFloatZeroDust(parsedDebt) : undefined;
      const rawCredit = resolveFieldValue(row, descriptorMap, 'creditLimit', columnMapping);
      const creditLimit =
        rawCredit !== undefined && String(rawCredit).trim() !== ''
          ? parseLocalizedNumber(rawCredit)
          : undefined;

      const draftSupplier: PreviewRow = {
        row: rowNumber,
        name,
        barcode: phone,
        price: 0,
        phone,
        ...(company ? { company } : {}),
        address,
        ...(category ? { category } : {}),
        ...(notes ? { notes } : {}),
        ...(debt !== undefined ? { debt } : {}),
        ...(creditLimit !== undefined ? { creditLimit } : {}),
        status: 'valid',
      };

      const validation = validateSupplierRow(
        draftSupplier,
        seenSupplierNames,
        seenPhones,
        existingSupplierNameSet,
        existingPhoneSet
      );
      return {
        ...draftSupplier,
        status: validation.isValid ? 'valid' : 'error',
        error: validation.error,
      };
    }

    const name = stripImportControlChars(
      resolveFieldValue(row, descriptorMap, 'name', columnMapping) ?? ''
    ).trim();
    const phone = sanitizeImportedPhone(
      resolveFieldValue(row, descriptorMap, 'phone', columnMapping) ?? ''
    );
    const address = stripImportControlChars(
      resolveFieldValue(row, descriptorMap, 'address', columnMapping) ?? ''
    ).trim();
    const rawDebt = resolveFieldValue(row, descriptorMap, 'debt', columnMapping);
    const parsedDebt =
      rawDebt !== undefined && String(rawDebt).trim() !== ''
        ? parseLocalizedNumber(rawDebt)
        : undefined;
    const debt = parsedDebt !== undefined ? normalizeDebtFloatZeroDust(parsedDebt) : undefined;
    const rawCredit = resolveFieldValue(row, descriptorMap, 'creditLimit', columnMapping);
    const creditLimit =
      rawCredit !== undefined && String(rawCredit).trim() !== ''
        ? parseLocalizedNumber(rawCredit)
        : undefined;

    const draftCustomer: PreviewRow = {
      row: rowNumber,
      name,
      barcode: phone,
      price: 0,
      phone,
      address,
      ...(debt !== undefined ? { debt } : {}),
      ...(creditLimit !== undefined ? { creditLimit } : {}),
      status: 'valid',
    };

    const validation = validateCustomerRow(draftCustomer, seenPhones, existingPhoneSet);
    return {
      ...draftCustomer,
      status: validation.isValid ? 'valid' : 'error',
      error: validation.error,
    };
  });
}

/**
 * Pure entry point executed both inside the import Web Worker and synchronously in fallback mode.
 */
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

function buildProductMergeKey(row: PreviewRow): string | null {
  const cleanName = stripImportControlChars(row.name).trim().replace(/\s+/g, ' ').toLowerCase();
  const cleanBarcode = stripImportControlChars(row.barcode).trim();
  if (!cleanName || !cleanBarcode || !Number.isFinite(row.price) || row.price <= 0) {
    return null;
  }
  const costKey =
    row.cost !== undefined && Number.isFinite(row.cost) && row.cost >= 0 ? toCents(row.cost) : 0;
  const priceKey = toCents(row.price);
  const stockKey = row.stock !== undefined && Number.isFinite(row.stock) ? row.stock : 0;
  const warehouseKey =
    row.warehouseStock !== undefined && Number.isFinite(row.warehouseStock)
      ? row.warehouseStock
      : 0;
  const categoryKey = stripImportControlChars(row.category || 'عام')
    .trim()
    .toLowerCase();
  const unitKey = (
    normalizeImportUnitType(row.unitType) || (row.isScale ? 'kilo' : 'piece')
  ).toLowerCase();

  return [cleanName, costKey, priceKey, stockKey, warehouseKey, categoryKey, unitKey].join('||');
}

/**
 * Applies non-destructive Wave C4 opt-in transformations (multi-barcode grouping, negative stock
 * zeroing, fractional->kilo inference) and re-evaluates validation reactively without re-parsing.
 */
export function evaluatePreviewDataset(
  previewData: PreviewRow[],
  activeTab: ImportEntityType,
  options: PreviewTransformOptions
): EvaluatedPreviewDataset {
  const emptyStats: PreviewDatasetStats = {
    potentialMultiBarcodeGroups: 0,
    mergedGroupCount: 0,
    mergedExtraBarcodeCount: 0,
    literalDuplicateRemovedCount: 0,
    negativeStockRowCount: 0,
    fractionalNonScaleRowCount: 0,
    smallPriceRoundTo5Count: 0,
    subDinarDebtRowCount: 0,
    placeholderCustomerRowCount: 0,
    negativeDebtRowCount: 0,
  };

  if (activeTab === 'suppliers') {
    const zeroSubDinarDebt = Boolean(options.zeroSubDinarDebt);
    let subDinarDebtRowCount = 0;
    let negativeDebtRowCount = 0;
    const seenNames = new Set<string>();
    const seenPhones = new Set<string>();
    const supplierRows: EvaluatedPreviewRow[] = [];

    for (const raw of previewData) {
      const cleanName = stripImportControlChars(raw.name).trim();
      const cleanPhone = sanitizeImportedPhone(raw.phone ?? '');
      const cleanCompany = stripImportControlChars(raw.company ?? '').trim();
      const cleanAddress = stripImportControlChars(raw.address ?? '').trim();
      const cleanCategory = stripImportControlChars(raw.category ?? '').trim();
      const cleanNotes = stripImportControlChars(raw.notes ?? '').trim();
      const normalizedDebt =
        raw.debt !== undefined ? normalizeDebtFloatZeroDust(raw.debt) : undefined;

      if (normalizedDebt !== undefined && Number.isFinite(normalizedDebt) && normalizedDebt < 0) {
        negativeDebtRowCount++;
      }

      const hasSubDinarDebt =
        normalizedDebt !== undefined &&
        Number.isFinite(normalizedDebt) &&
        normalizedDebt > 0 &&
        normalizedDebt < 1;
      if (hasSubDinarDebt) {
        subDinarDebtRowCount++;
      }

      const nextDebt = zeroSubDinarDebt && hasSubDinarDebt ? 0 : normalizedDebt;
      const subDinarDebtZeroed = Boolean(zeroSubDinarDebt && hasSubDinarDebt);

      const candidateRow: EvaluatedPreviewRow = {
        ...raw,
        name: cleanName,
        barcode: cleanPhone,
        phone: cleanPhone,
        ...(cleanCompany ? { company: cleanCompany } : {}),
        address: cleanAddress,
        ...(cleanCategory ? { category: cleanCategory } : {}),
        ...(cleanNotes ? { notes: cleanNotes } : {}),
        ...(nextDebt !== undefined ? { debt: nextDebt } : {}),
        ...(hasSubDinarDebt ? { originalDebt: normalizedDebt } : {}),
        ...(subDinarDebtZeroed ? { subDinarDebtZeroed: true } : {}),
        effectivePrice: raw.price,
      };

      const validation = validateSupplierRow(
        candidateRow,
        seenNames,
        seenPhones,
        options.existingSupplierNameSet,
        options.existingPhoneSet
      );
      supplierRows.push({
        ...candidateRow,
        status: validation.isValid ? 'valid' : 'error',
        error: validation.error,
      });
    }

    return {
      rows: supplierRows,
      stats: {
        ...emptyStats,
        subDinarDebtRowCount,
        negativeDebtRowCount,
      },
      negativeRowsRaw: [],
    };
  }

  if (activeTab !== 'products') {
    const zeroSubDinarDebt = Boolean(options.zeroSubDinarDebt);
    const excludePlaceholderCustomers = Boolean(options.excludePlaceholderCustomers);
    let placeholderCustomerRowCount = 0;
    let subDinarDebtRowCount = 0;
    const seenPhones = new Set<string>();
    const customerRows: EvaluatedPreviewRow[] = [];

    for (const raw of previewData) {
      const cleanName = stripImportControlChars(raw.name).trim();
      const cleanPhone = sanitizeImportedPhone(raw.phone ?? '');
      const cleanAddress = stripImportControlChars(raw.address ?? '').trim();
      const normalizedDebt =
        raw.debt !== undefined ? normalizeDebtFloatZeroDust(raw.debt) : undefined;

      const isPlaceholder = isPlaceholderCustomerName(cleanName);
      if (isPlaceholder) {
        placeholderCustomerRowCount++;
        if (excludePlaceholderCustomers) {
          continue;
        }
      }

      const hasSubDinarDebt =
        normalizedDebt !== undefined &&
        Number.isFinite(normalizedDebt) &&
        normalizedDebt > 0 &&
        normalizedDebt < 1;
      if (hasSubDinarDebt) {
        subDinarDebtRowCount++;
      }

      const nextDebt = zeroSubDinarDebt && hasSubDinarDebt ? 0 : normalizedDebt;
      const subDinarDebtZeroed = Boolean(zeroSubDinarDebt && hasSubDinarDebt);

      const candidateRow: EvaluatedPreviewRow = {
        ...raw,
        name: cleanName,
        barcode: cleanPhone,
        phone: cleanPhone,
        address: cleanAddress,
        ...(nextDebt !== undefined ? { debt: nextDebt } : {}),
        ...(hasSubDinarDebt ? { originalDebt: normalizedDebt } : {}),
        ...(subDinarDebtZeroed ? { subDinarDebtZeroed: true } : {}),
        effectivePrice: raw.price,
      };

      const validation = validateCustomerRow(candidateRow, seenPhones, options.existingPhoneSet);
      customerRows.push({
        ...candidateRow,
        status: validation.isValid ? 'valid' : 'error',
        error: validation.error,
      });
    }

    return {
      rows: customerRows,
      stats: {
        ...emptyStats,
        subDinarDebtRowCount,
        placeholderCustomerRowCount,
      },
      negativeRowsRaw: [],
    };
  }

  const mergeMultiBarcode = Boolean(options.mergeMultiBarcode);
  const zeroNegativeStock = Boolean(options.zeroNegativeStock);
  const autoKiloForFractional = Boolean(options.autoKiloForFractional);

  const negativeRowsRaw: PreviewRow[] = [];
  let negativeStockRowCount = 0;
  let fractionalNonScaleRowCount = 0;

  const transformedRows: EvaluatedPreviewRow[] = previewData.map(raw => {
    const cleanName = stripImportControlChars(raw.name).trim();
    const cleanBarcode = stripImportControlChars(raw.barcode).trim();
    const additionalBarcodes = parseAdditionalBarcodesList(raw.additionalBarcodes, cleanBarcode);

    const hasNegShop = raw.stock !== undefined && Number.isFinite(raw.stock) && raw.stock < 0;
    const hasNegWh =
      raw.warehouseStock !== undefined &&
      Number.isFinite(raw.warehouseStock) &&
      raw.warehouseStock < 0;
    if (hasNegShop || hasNegWh) {
      negativeStockRowCount++;
      negativeRowsRaw.push(raw);
    }

    const nextStock = zeroNegativeStock && hasNegShop ? 0 : raw.stock;
    const nextWarehouseStock = zeroNegativeStock && hasNegWh ? 0 : raw.warehouseStock;
    const negativeStockZeroed = Boolean(zeroNegativeStock && (hasNegShop || hasNegWh));

    const hasFractionalShop =
      nextStock !== undefined &&
      Number.isFinite(nextStock) &&
      nextStock >= 0 &&
      !Number.isInteger(nextStock);
    const hasFractionalWh =
      nextWarehouseStock !== undefined &&
      Number.isFinite(nextWarehouseStock) &&
      nextWarehouseStock >= 0 &&
      !Number.isInteger(nextWarehouseStock);
    const isAlreadyFractionalUnit = isFractionalImportUnit(raw.unitType, raw.isScale);
    const needsFractionalUnit = !isAlreadyFractionalUnit && (hasFractionalShop || hasFractionalWh);
    if (needsFractionalUnit) {
      fractionalNonScaleRowCount++;
    }

    const nextUnitType = autoKiloForFractional && needsFractionalUnit ? 'kilo' : raw.unitType;
    const nextIsScale = autoKiloForFractional && needsFractionalUnit ? true : raw.isScale;
    const fractionalUnitAutoDetected = Boolean(autoKiloForFractional && needsFractionalUnit);

    return {
      ...raw,
      name: cleanName,
      barcode: cleanBarcode,
      ...(additionalBarcodes.length > 0 ? { additionalBarcodes } : {}),
      stock: nextStock,
      warehouseStock: nextWarehouseStock,
      unitType: nextUnitType,
      isScale: nextIsScale,
      ...(hasNegShop ? { originalStock: raw.stock } : {}),
      ...(hasNegWh ? { originalWarehouseStock: raw.warehouseStock } : {}),
      ...(negativeStockZeroed ? { negativeStockZeroed: true } : {}),
      ...(fractionalUnitAutoDetected ? { fractionalUnitAutoDetected: true } : {}),
      sourceRowNumbers: [raw.row],
      effectivePrice: raw.price,
    };
  });

  // Measure mergeable duplicate groups even before the user turns on the toggle
  const mergeGroupSizes = new Map<string, number>();
  for (const r of transformedRows) {
    const key = buildProductMergeKey(r);
    if (key) {
      mergeGroupSizes.set(key, (mergeGroupSizes.get(key) ?? 0) + 1);
    }
  }
  let potentialMultiBarcodeGroups = 0;
  for (const count of mergeGroupSizes.values()) {
    if (count > 1) potentialMultiBarcodeGroups++;
  }

  let workingRows: EvaluatedPreviewRow[] = transformedRows;
  let mergedGroupCount = 0;
  let mergedExtraBarcodeCount = 0;
  let literalDuplicateRemovedCount = 0;

  if (mergeMultiBarcode && potentialMultiBarcodeGroups > 0) {
    const groupedByKey = new Map<
      string,
      { primary: EvaluatedPreviewRow; codeSet: Set<string>; collapsedCount: number }
    >();
    const collapsedList: EvaluatedPreviewRow[] = [];

    for (const item of transformedRows) {
      const key = buildProductMergeKey(item);
      if (!key) {
        collapsedList.push(item);
        continue;
      }
      const existingGroup = groupedByKey.get(key);
      if (!existingGroup) {
        const codeSet = new Set<string>([item.barcode, ...(item.additionalBarcodes ?? [])]);
        groupedByKey.set(key, { primary: item, codeSet, collapsedCount: 1 });
        collapsedList.push(item);
        continue;
      }

      existingGroup.collapsedCount++;
      existingGroup.primary.sourceRowNumbers = [
        ...(existingGroup.primary.sourceRowNumbers ?? [existingGroup.primary.row]),
        item.row,
      ];
      const candidates = [item.barcode, ...(item.additionalBarcodes ?? [])].filter(Boolean);
      let addedNewCode = false;
      for (const cand of candidates) {
        if (!existingGroup.codeSet.has(cand)) {
          existingGroup.codeSet.add(cand);
          existingGroup.primary.additionalBarcodes = [
            ...(existingGroup.primary.additionalBarcodes ?? []),
            cand,
          ];
          mergedExtraBarcodeCount++;
          addedNewCode = true;
        }
      }
      if (!addedNewCode) {
        literalDuplicateRemovedCount++;
      }
    }

    for (const entry of groupedByKey.values()) {
      if (entry.collapsedCount > 1) {
        mergedGroupCount++;
      }
    }
    workingRows = collapsedList;
  }

  const seenBarcodes = new Set<string>();
  let smallPriceRoundTo5Count = 0;
  const finalRows: EvaluatedPreviewRow[] = workingRows.map(row => {
    const validation = validateProductRow(row, seenBarcodes, options.existingBarcodeSet, {
      roundTo5: options.roundTo5,
      checkCostVsPrice: true,
    });
    const status = validation.isValid ? 'valid' : 'error';
    if (status === 'valid' && options.roundTo5 && row.price > 0 && row.price < 5) {
      smallPriceRoundTo5Count++;
    }
    return {
      ...row,
      status,
      error: validation.error,
      effectivePrice: validation.effectivePrice,
    };
  });

  return {
    rows: finalRows,
    stats: {
      potentialMultiBarcodeGroups,
      mergedGroupCount,
      mergedExtraBarcodeCount,
      literalDuplicateRemovedCount,
      negativeStockRowCount,
      fractionalNonScaleRowCount,
      smallPriceRoundTo5Count,
      subDinarDebtRowCount: 0,
      placeholderCustomerRowCount: 0,
      negativeDebtRowCount: 0,
    },
    negativeRowsRaw,
  };
}

/**
 * Recomputes effective rounded price and cost>=price validation reactively without re-parsing the file.
 */
export function evaluatePreviewRows(
  previewData: PreviewRow[],
  activeTab: ImportEntityType,
  roundTo5: boolean
): EvaluatedPreviewRow[] {
  return evaluatePreviewDataset(previewData, activeTab, { roundTo5 }).rows;
}
