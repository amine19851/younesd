import * as XLSX from '@e965/xlsx';
import { triggerBlobDownload } from './importErrorReport';
import {
  getImportFieldDescriptors,
  type ImportCanonicalField,
  type ImportEntityType,
} from './importFileParser';

export const XLSX_MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

interface TemplateDefinition {
  sheetName: string;
  filename: string;
  headers: string[];
  rows: (string | number)[][];
  textColIndices: number[];
  columnWidths: number[];
}

const FIELD_GUIDANCE_NOTES: Record<ImportCanonicalField, string> = {
  name: 'الاسم الكامل للمنتج كما سيظهر في نقطة البيع',
  barcode: 'الباركود الفريد للمنتج (يُحفظ كنص لتفادي الصيغة العلمية)',
  additionalBarcodes:
    'باركودات إضافية لنفس المنتج مفصولة بفاصلة أو | (يُحفظ كنص لتفادي الصيغة العلمية)',
  price: 'سعر البيع بالدينار الجزائري (أكبر من 0)',
  cost: 'سعر التكلفة أو الشراء بالدينار الجزائري',
  wholesalePrice: 'سعر الجملة بالدينار الجزائري (اختياري)',
  semiWholesalePrice: 'سعر نصف الجملة بالدينار الجزائري (اختياري)',
  creditPrice: 'سعر البيع بالآجل / الكريدي بالدينار الجزائري (اختياري)',
  stock: 'الكمية المتوفرة حالياً في واجهة المحل',
  warehouseStock: 'الكمية الاحتياطية في المستودع',
  category: 'اسم التصنيف أو الفئة',
  unitType: 'قطعة | كرتون | كيلو | غرام | لتر | متر',
  isScale: 'نعم للمنتجات الموزونة أو القابلة للتجزئة، لا للوحدة الصحيحة',
  minStock: 'الحد الأدنى للتنبيه بنقص المخزون (عدد صحيح)',
  phone: 'رقم الهاتف (يُحفظ كنص للاحتفاظ بالصفر البادئ)',
  company: 'اسم الشركة أو المؤسسة المورّدة',
  address: 'العنوان أو المدينة',
  debt: 'الدين الافتتاحي / الحالي بالدينار الجزائري (0 أو موجب فقط)',
  creditLimit: 'سقف الائتمان المسموح به بالدينار الجزائري',
  notes: 'ملاحظات إضافية أو كود المورد القديم للمرجعية',
};

function getTemplateDefinition(entityType: ImportEntityType): TemplateDefinition {
  if (entityType === 'products') {
    return {
      sheetName: 'المنتجات',
      filename: 'superpos_products_template.xlsx',
      headers: [
        'اسم',
        'باركود',
        'سعر',
        'التكلفة',
        'المخزون',
        'مخزون المستودع',
        'التصنيف',
        'نوع الوحدة',
        'ميزان',
        'الحد الأدنى',
        'باركودات إضافية',
      ],
      rows: [
        [
          'حليب كانديا 1 لتر',
          '6130001001',
          150,
          130,
          50,
          20,
          'ألبان وأجبان',
          'قطعة',
          'لا',
          10,
          '6130001001-ALT',
        ],
        ['زيت إيليو 5 لتر', '6130001002', 650, 600, 30, 10, 'مواد غذائية', 'قطعة', 'لا', 5, ''],
        ['لحم غنم طازج', '6130001003', 1850, 1650, 12.5, 0, 'لحوم', 'كيلو', 'نعم', 3, ''],
      ],
      textColIndices: [1, 10],
      columnWidths: [24, 18, 12, 12, 12, 16, 18, 14, 10, 14, 24],
    };
  }

  if (entityType === 'suppliers') {
    return {
      sheetName: 'الموردون',
      filename: 'superpos_suppliers_template.xlsx',
      headers: [
        'المورد',
        'رقم الهاتف',
        'الشركة',
        'العنوان',
        'الفئة',
        'الدين الحالي',
        'سقف الائتمان',
        'كود المورد',
      ],
      rows: [
        [
          'مؤسسة البركة للتوزيع',
          '0661234567',
          'شركة البركة',
          'الجزائر العاصمة',
          'مواد غذائية عامة',
          120000,
          500000,
          'SUP-01',
        ],
        [
          'موزع المشروبات حمود',
          '0550987654',
          'حمود بوعلام',
          'بلوزداد',
          'مشروبات',
          0,
          300000,
          'SUP-02',
        ],
      ],
      textColIndices: [1, 7],
      columnWidths: [26, 16, 22, 22, 18, 16, 16, 16],
    };
  }

  return {
    sheetName: 'الزبائن',
    filename: 'superpos_customers_template.xlsx',
    headers: ['الاسم', 'رقم الهاتف', 'العنوان', 'الدين الافتتاحي', 'سقف الائتمان'],
    rows: [
      ['محمد بن علي', '0550123456', 'حي 5 جويلية باب الزوار', 0, 20000],
      ['أحمد قاسمي', '0661987654', 'شارع ديدوش مراد الجزائر', 15000, 30000],
      ['مؤسسة النور', '0770334455', 'المنطقة الصناعية الرويبة', 0, 50000],
    ],
    textColIndices: [1],
    columnWidths: [24, 16, 28, 16, 16],
  };
}

/**
 * Builds an official formatted SuperPOS Excel workbook template with preserved text columns
 * for barcodes / phone numbers plus a field-guide worksheet.
 */
export function buildImportXlsxTemplateWorkbook(entityType: ImportEntityType): XLSX.WorkBook {
  const def = getTemplateDefinition(entityType);
  const aoa: (string | number)[][] = [def.headers, ...def.rows];
  const dataSheet = XLSX.utils.aoa_to_sheet(aoa);

  // Force explicit text format on barcode / phone cells so Excel preserves leading zeros & full digits
  for (let r = 1; r <= def.rows.length; r++) {
    for (const colIdx of def.textColIndices) {
      const cellAddress = XLSX.utils.encode_cell({ r, c: colIdx });
      const cell = dataSheet[cellAddress] as XLSX.CellObject | undefined;
      if (cell) {
        cell.t = 's';
        cell.v = String(cell.v ?? '');
        cell.z = '@';
      }
    }
  }

  dataSheet['!cols'] = def.columnWidths.map(wch => ({ wch }));
  (dataSheet as XLSX.WorkSheet & { '!views'?: Array<{ rightToLeft?: boolean }> })['!views'] = [
    { rightToLeft: true },
  ];

  const guideRows: string[][] = [['العمود الرسمي', 'الأهمية', 'الوصف والملاحظات']];
  for (const descriptor of getImportFieldDescriptors(entityType)) {
    guideRows.push([
      descriptor.labelAr,
      descriptor.required ? 'إلزامي' : 'اختياري',
      FIELD_GUIDANCE_NOTES[descriptor.field],
    ]);
  }

  const guideSheet = XLSX.utils.aoa_to_sheet(guideRows);
  guideSheet['!cols'] = [{ wch: 22 }, { wch: 12 }, { wch: 52 }];
  (guideSheet as XLSX.WorkSheet & { '!views'?: Array<{ rightToLeft?: boolean }> })['!views'] = [
    { rightToLeft: true },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, dataSheet, def.sheetName);
  XLSX.utils.book_append_sheet(workbook, guideSheet, 'تعليمات الاستيراد');
  return workbook;
}

/**
 * Serializes the official Excel template workbook into an `.xlsx` byte buffer backed by ArrayBuffer.
 */
export function serializeImportXlsxTemplateBytes(
  entityType: ImportEntityType
): Uint8Array<ArrayBuffer> {
  const workbook = buildImportXlsxTemplateWorkbook(entityType);
  const raw = XLSX.write(workbook, { bookType: 'xlsx', type: 'array' }) as
    ArrayBuffer | ArrayLike<number>;
  const source = raw instanceof ArrayBuffer ? new Uint8Array(raw) : Uint8Array.from(raw);
  const copy = new Uint8Array(new ArrayBuffer(source.byteLength));
  copy.set(source);
  return copy;
}

/**
 * Generates and downloads the official `.xlsx` import template for products or customers.
 */
export function downloadImportXlsxTemplate(entityType: ImportEntityType): void {
  const def = getTemplateDefinition(entityType);
  const bytes = serializeImportXlsxTemplateBytes(entityType);
  const blob = new Blob([bytes.buffer], { type: XLSX_MIME_TYPE });
  triggerBlobDownload(blob, def.filename);
}
