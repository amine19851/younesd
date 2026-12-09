import React, { useMemo } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  ShieldCheck,
} from 'lucide-react';
import {
  DEFAULT_CUSTOMER_CREDIT_LIMIT,
  DEFAULT_PRODUCT_MIN_STOCK,
  formatImportUnitLabel,
  isFractionalImportUnit,
} from '../utils/importPreviewHelpers';
import type { EvaluatedPreviewRow, ImportEntityType } from '../utils/importFileParser';

export type PreviewStatusFilter = 'all' | 'errors' | 'valid';

export const PREVIEW_PAGE_SIZE_OPTIONS = [50, 100, 200] as const;

export interface ImportPreviewSectionProps {
  activeTab: ImportEntityType;
  evaluatedPreviewData: EvaluatedPreviewRow[];
  validEvaluatedRows: EvaluatedPreviewRow[];
  invalidEvaluatedRows: EvaluatedPreviewRow[];
  previewWarnings: {
    zeroCostPositiveStockCount: number;
    roundedPriceCount: number;
    defaultCreditCount: number;
  };
  roundTo5: boolean;
  onRoundTo5Change: (nextVal: boolean) => void;
  statusFilter: PreviewStatusFilter;
  onStatusFilterChange: (nextFilter: PreviewStatusFilter) => void;
  pageSize: number;
  onPageSizeChange: (nextSize: number) => void;
  currentPage: number;
  onPageChange: (nextPage: number) => void;
  onDownloadPreviewErrors: () => void;
  isAdmin: boolean;
  backupBeforeImport: boolean;
  onBackupBeforeImportChange: (checked: boolean) => void;
}

export default function ImportPreviewSection({
  activeTab,
  evaluatedPreviewData,
  validEvaluatedRows,
  invalidEvaluatedRows,
  previewWarnings,
  roundTo5,
  onRoundTo5Change,
  statusFilter,
  onStatusFilterChange,
  pageSize,
  onPageSizeChange,
  currentPage,
  onPageChange,
  onDownloadPreviewErrors,
  isAdmin,
  backupBeforeImport,
  onBackupBeforeImportChange,
}: ImportPreviewSectionProps) {
  const filteredRows = useMemo(() => {
    if (statusFilter === 'errors') return invalidEvaluatedRows;
    if (statusFilter === 'valid') return validEvaluatedRows;
    return evaluatedPreviewData;
  }, [evaluatedPreviewData, invalidEvaluatedRows, statusFilter, validEvaluatedRows]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const startIdx = (safePage - 1) * pageSize;
  const pagedRows = useMemo(
    () => filteredRows.slice(startIdx, startIdx + pageSize),
    [filteredRows, pageSize, startIdx]
  );

  const startRowDisplay = filteredRows.length === 0 ? 0 : startIdx + 1;
  const endRowDisplay = Math.min(startIdx + pagedRows.length, filteredRows.length);
  const tableColSpan = activeTab === 'products' ? 10 : 7;

  return (
    <div className="space-y-4">
      {activeTab === 'products' && (
        <div className="flex items-center gap-2.5 p-3.5 bg-indigo-50/70 dark:bg-indigo-950/40 border border-indigo-100 dark:border-indigo-800 rounded-xl">
          <input
            id="roundTo5Checkbox"
            type="checkbox"
            checked={roundTo5}
            onChange={e => onRoundTo5Change(e.target.checked)}
            className="w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 border-slate-300 dark:border-slate-600"
          />
          <label
            htmlFor="roundTo5Checkbox"
            className="text-xs font-bold text-indigo-900 dark:text-indigo-200 cursor-pointer select-none"
          >
            تقريب أسعار البيع تلقائياً إلى أقرب 5 د.ج (لتفادي الكسور النقدية وتسهيل الصرف في نقاط
            البيع)
          </label>
        </div>
      )}

      <div className="border border-slate-200 dark:border-slate-700 rounded-xl overflow-hidden">
        <div className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-b border-slate-200 dark:border-slate-700 flex justify-between items-center gap-2 flex-wrap">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="font-bold text-slate-800 dark:text-slate-100 text-sm">
              معاينة البيانات (Dry-Run)
            </h3>
            <div className="inline-flex items-center rounded-lg bg-slate-200/70 dark:bg-slate-900/70 p-0.5 text-xs">
              <button
                type="button"
                data-testid="preview-filter-all-btn"
                onClick={() => onStatusFilterChange('all')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'all'
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                الكل ({evaluatedPreviewData.length})
              </button>
              <button
                type="button"
                data-testid="preview-filter-errors-btn"
                onClick={() => onStatusFilterChange('errors')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'errors'
                    ? 'bg-rose-600 text-white shadow-sm'
                    : invalidEvaluatedRows.length > 0
                      ? 'text-rose-700 dark:text-rose-300 hover:bg-rose-100/70 dark:hover:bg-rose-950/40'
                      : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                أخطاء فقط ({invalidEvaluatedRows.length})
              </button>
              <button
                type="button"
                data-testid="preview-filter-valid-btn"
                onClick={() => onStatusFilterChange('valid')}
                className={`px-2.5 py-1 rounded-md font-bold transition-colors ${
                  statusFilter === 'valid'
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                صالح فقط ({validEvaluatedRows.length})
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {invalidEvaluatedRows.length > 0 && (
              <button
                type="button"
                data-testid="download-preview-errors-csv-btn"
                onClick={onDownloadPreviewErrors}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-100 hover:bg-rose-200 dark:bg-rose-950/60 dark:hover:bg-rose-900/60 text-rose-800 dark:text-rose-200 text-xs font-bold transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                تنزيل الصفوف المرفوضة ({invalidEvaluatedRows.length})
              </button>
            )}
            <span className="bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 text-xs font-bold px-2.5 py-1 rounded-full">
              {validEvaluatedRows.length} صف صالح
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm text-right">
            <thead className="bg-slate-50 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 font-bold border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="px-4 py-3">#</th>
                <th className="px-4 py-3">الاسم</th>
                <th className="px-4 py-3">
                  {activeTab === 'products' ? 'الباركود' : 'رقم الهاتف'}
                </th>
                {activeTab === 'products' ? (
                  <>
                    <th className="px-4 py-3">التصنيف</th>
                    <th className="px-4 py-3">التكلفة</th>
                    <th className="px-4 py-3">سعر البيع</th>
                    <th className="px-4 py-3">مخزون المحل</th>
                    <th className="px-4 py-3">المستودع</th>
                    <th className="px-4 py-3">الوحدة</th>
                  </>
                ) : (
                  <>
                    <th className="px-4 py-3">العنوان</th>
                    <th className="px-4 py-3">الدين الافتتاحي</th>
                    <th className="px-4 py-3">سقف الائتمان</th>
                  </>
                )}
                <th className="px-4 py-3">الحالة</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {pagedRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={tableColSpan}
                    className="px-4 py-8 text-center text-xs font-bold text-slate-500 dark:text-slate-400"
                  >
                    {evaluatedPreviewData.length === 0
                      ? 'الصفحة المحددة لا تحتوي على صفوف بيانات.'
                      : 'لا توجد صفوف مطابقة للتصفية الحالية.'}
                  </td>
                </tr>
              ) : (
                pagedRows.map((row, idx) => {
                  const effectiveCost = row.cost ?? 0;
                  const effectiveShopStock = row.stock ?? 0;
                  const effectiveWarehouseStock = row.warehouseStock ?? 0;
                  const isZeroCostWarning =
                    activeTab === 'products' &&
                    row.status === 'valid' &&
                    effectiveCost <= 0 &&
                    effectiveShopStock + effectiveWarehouseStock > 0;
                  const isRoundedUp =
                    activeTab === 'products' &&
                    roundTo5 &&
                    row.effectivePrice > 0 &&
                    row.effectivePrice !== row.price;

                  return (
                    <tr
                      key={`${row.row}-${startIdx + idx}`}
                      className={
                        row.status === 'error'
                          ? 'bg-red-50 dark:bg-red-950/30'
                          : 'bg-white dark:bg-slate-900'
                      }
                    >
                      <td className="px-4 py-3 text-slate-500 dark:text-slate-400">{row.row}</td>
                      <td className="px-4 py-3 font-medium text-slate-800 dark:text-slate-100">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span>{row.name || '-'}</span>
                          {activeTab === 'products' &&
                            isFractionalImportUnit(row.unitType, row.isScale) && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300">
                                ميزان
                              </span>
                            )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600 dark:text-slate-300" dir="ltr">
                        {activeTab === 'products' ? row.barcode || '-' : row.phone || '-'}
                      </td>
                      {activeTab === 'products' ? (
                        <>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>{row.category || 'عام'}</span>
                              {!row.category && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={
                                  isZeroCostWarning
                                    ? 'font-bold text-amber-700 dark:text-amber-300'
                                    : undefined
                                }
                              >
                                {effectiveCost} د.ج
                              </span>
                              {row.cost === undefined && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-700 dark:text-slate-200">
                            <div className="flex flex-col">
                              <span className="font-bold">
                                {row.effectivePrice > 0
                                  ? `${row.effectivePrice} د.ج`
                                  : `${row.price} د.ج`}
                              </span>
                              {isRoundedUp && (
                                <span className="text-[11px] text-indigo-600 dark:text-indigo-400">
                                  خام: <span className="line-through">{row.price} د.ج</span>
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-1.5">
                              <span>{effectiveShopStock}</span>
                              {row.stock === undefined && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-1.5">
                              <span>{effectiveWarehouseStock}</span>
                              {row.warehouseStock === undefined && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span>
                                {formatImportUnitLabel(
                                  row.unitType || (row.isScale ? 'kilo' : undefined)
                                )}
                              </span>
                              {!row.unitType && !row.isScale && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                              {row.minStock === undefined && (
                                <span
                                  className="text-[10px] text-slate-400"
                                  title={`الحد الأدنى الافتراضي: ${DEFAULT_PRODUCT_MIN_STOCK}`}
                                >
                                  (أدنى: {DEFAULT_PRODUCT_MIN_STOCK})
                                </span>
                              )}
                            </div>
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300">
                            {row.address || '-'}
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                            <div className="flex items-center gap-1.5">
                              <span>{row.debt !== undefined ? `${row.debt} د.ج` : '0 د.ج'}</span>
                              {row.debt === undefined && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-slate-600 dark:text-slate-300 font-mono">
                            <div className="flex items-center gap-1.5">
                              <span>
                                {row.creditLimit !== undefined
                                  ? `${row.creditLimit} د.ج`
                                  : `${DEFAULT_CUSTOMER_CREDIT_LIMIT} د.ج`}
                              </span>
                              {row.creditLimit === undefined && (
                                <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300">
                                  افتراضي
                                </span>
                              )}
                            </div>
                          </td>
                        </>
                      )}
                      <td className="px-4 py-3">
                        {row.status === 'error' ? (
                          <div className="flex items-center gap-1.5 text-red-600 dark:text-red-400 text-xs font-bold">
                            <AlertCircle className="w-4 h-4" />
                            {row.error}
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 text-xs font-bold">
                            <CheckCircle2 className="w-4 h-4" />
                            صالح
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {evaluatedPreviewData.length > 0 && (
          <div
            data-testid="preview-pagination"
            className="bg-slate-50 dark:bg-slate-800 px-4 py-3 border-t border-slate-200 dark:border-slate-700 flex items-center justify-between gap-3 flex-wrap text-xs"
          >
            <div className="flex items-center gap-3 text-slate-600 dark:text-slate-300 font-medium">
              <span>
                عرض {startRowDisplay} - {endRowDisplay} من أصل {filteredRows.length} صف
              </span>
              <label className="inline-flex items-center gap-1.5">
                <span>حجم الصفحة:</span>
                <select
                  data-testid="preview-page-size-select"
                  value={pageSize}
                  onChange={e => onPageSizeChange(Number(e.target.value))}
                  className="rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1 text-xs font-bold text-slate-800 dark:text-slate-100"
                >
                  {PREVIEW_PAGE_SIZE_OPTIONS.map(opt => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="preview-prev-page-btn"
                disabled={safePage <= 1}
                onClick={() => onPageChange(safePage - 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                <ChevronRight className="w-3.5 h-3.5" />
                السابق
              </button>
              <span className="font-bold text-slate-700 dark:text-slate-200 px-2">
                صفحة {safePage} من {totalPages}
              </span>
              <button
                type="button"
                data-testid="preview-next-page-btn"
                disabled={safePage >= totalPages}
                onClick={() => onPageChange(safePage + 1)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 font-bold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-40"
              >
                التالي
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {(previewWarnings.zeroCostPositiveStockCount > 0 ||
        previewWarnings.roundedPriceCount > 0 ||
        previewWarnings.defaultCreditCount > 0) && (
        <div
          role="alert"
          className="space-y-2 p-3.5 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200"
        >
          {previewWarnings.zeroCostPositiveStockCount > 0 && (
            <div
              data-testid="zero-cost-preconfirm-warning"
              className="flex items-center gap-2 font-bold text-amber-800 dark:text-amber-300"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span>
                تنبيه قبل التأكيد: {previewWarnings.zeroCostPositiveStockCount} منتجات بمخزون موجب
                وتكلفة 0 د.ج (افتراضي) — تأكد من إدخال التكلفة لتجنب تضخم هامش الربح.
              </span>
            </div>
          )}
          {previewWarnings.roundedPriceCount > 0 && (
            <p>
              • سيتم تقريب سعر البيع إلى أقرب 5 د.ج لعدد {previewWarnings.roundedPriceCount} منتجات
              كما هو معروض في عمود «سعر البيع».
            </p>
          )}
          {previewWarnings.defaultCreditCount > 0 && (
            <p>
              • سيتم اعتماد سقف الائتمان الافتراضي ({DEFAULT_CUSTOMER_CREDIT_LIMIT} د.ج) لعدد{' '}
              {previewWarnings.defaultCreditCount} زبائن لغيابه في الملف.
            </p>
          )}
        </div>
      )}

      {isAdmin && (
        <div className="flex items-center gap-2.5 p-3.5 bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 rounded-xl">
          <input
            id="backupBeforeImportCheckbox"
            type="checkbox"
            checked={backupBeforeImport}
            onChange={e => onBackupBeforeImportChange(e.target.checked)}
            className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 dark:border-slate-600"
          />
          <label
            htmlFor="backupBeforeImportCheckbox"
            className="flex items-center gap-1.5 text-xs font-bold text-emerald-900 dark:text-emerald-200 cursor-pointer select-none"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>
              إنشاء نسخة احتياطية ذرية لقاعدة البيانات قبل بدء الاستيراد (حماية استباقية للتراجع
              الآمن)
            </span>
          </label>
        </div>
      )}
    </div>
  );
}
