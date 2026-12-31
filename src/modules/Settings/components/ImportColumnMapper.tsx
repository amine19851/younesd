import React, { useMemo } from 'react';
import { AlertTriangle, ArrowLeftRight, ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import {
  getImportFieldDescriptors,
  type ImportCanonicalField,
  type ImportColumnMapping,
  type ImportDetectedHeader,
  type ImportEntityType,
  type ProductImportMode,
} from '../utils/importEvaluator';

export interface ImportColumnMapperProps {
  activeTab: ImportEntityType;
  productImportMode?: ProductImportMode;
  detectedHeaders: ImportDetectedHeader[];
  columnMapping: ImportColumnMapping;
  autoColumnMapping: ImportColumnMapping;
  expandedOverride: boolean | null;
  onToggleExpanded: (nextExpanded: boolean) => void;
  isProcessing: boolean;
  onMappingChange: (field: ImportCanonicalField, nextHeaderKey: string) => void;
  onResetMapping: () => void;
}

export default function ImportColumnMapper({
  activeTab,
  productImportMode = 'insert_only',
  detectedHeaders,
  columnMapping,
  autoColumnMapping,
  expandedOverride,
  onToggleExpanded,
  isProcessing,
  onMappingChange,
  onResetMapping,
}: ImportColumnMapperProps) {
  const descriptors = useMemo(
    () => getImportFieldDescriptors(activeTab, productImportMode),
    [activeTab, productImportMode]
  );
  const hasInitialMissingRequired = useMemo(
    () =>
      descriptors.some(descriptor => descriptor.required && !autoColumnMapping[descriptor.field]),
    [autoColumnMapping, descriptors]
  );
  const isExpanded = expandedOverride ?? (activeTab !== 'products' || hasInitialMissingRequired);
  const headerLabelByKey = useMemo(
    () => new Map(detectedHeaders.map(header => [header.key, header.label])),
    [detectedHeaders]
  );

  const { mappedCount, missingRequiredLabels, duplicateHeaderLabels, duplicateKeys, isDirty } =
    useMemo(() => {
      let mapped = 0;
      const missingLabels: string[] = [];
      const usageCount = new Map<string, number>();
      let dirty = false;

      for (const descriptor of descriptors) {
        const currentKey = columnMapping[descriptor.field] ?? '';
        const autoKey = autoColumnMapping[descriptor.field] ?? '';
        if (currentKey !== autoKey) {
          dirty = true;
        }
        if (currentKey) {
          mapped++;
          usageCount.set(currentKey, (usageCount.get(currentKey) ?? 0) + 1);
        } else if (descriptor.required) {
          missingLabels.push(descriptor.labelAr);
        }
      }

      const dupKeys = new Set<string>();
      const dupLabels: string[] = [];
      for (const [key, count] of usageCount.entries()) {
        if (count > 1) {
          dupKeys.add(key);
          dupLabels.push(headerLabelByKey.get(key) ?? key);
        }
      }

      return {
        mappedCount: mapped,
        missingRequiredLabels: missingLabels,
        duplicateHeaderLabels: dupLabels,
        duplicateKeys: dupKeys,
        isDirty: dirty,
      };
    }, [autoColumnMapping, columnMapping, descriptors, headerLabelByKey]);

  if (detectedHeaders.length === 0) {
    return null;
  }

  return (
    <div
      data-testid="import-column-mapper"
      className="border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/40 rounded-xl p-4"
    >
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="w-7 h-7 rounded-lg bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <ArrowLeftRight className="w-4 h-4" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100">
                ربط أعمدة الملف بحقول النظام
              </h3>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300">
                مربوط {mappedCount} / {descriptors.length}
              </span>
              {missingRequiredLabels.length > 0 && (
                <span
                  data-testid="column-mapping-missing-required"
                  className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300"
                >
                  حقول إلزامية ناقصة: {missingRequiredLabels.join('، ')}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {activeTab === 'products'
                ? 'طابق أعمدة ملف المنتجات مع حقول SuperPOS لإعادة قراءة المعاينة دون تعديل الملف الأصلي.'
                : 'اختر من القوائم المنسدلة أدناه العمود المقابل لكل حقل لإعادة قراءة المعاينة فوراً دون تعديل الملف الأصلي.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="reset-column-mapping-btn"
            onClick={onResetMapping}
            disabled={isProcessing || !isDirty}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors disabled:opacity-40"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            إعادة الضبط التلقائي
          </button>
          <button
            type="button"
            data-testid="toggle-column-mapper-btn"
            onClick={() => onToggleExpanded(!isExpanded)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            {isExpanded ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                إخفاء الربط
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                إظهار قوائم ربط الأعمدة
              </>
            )}
          </button>
        </div>
      </div>

      {duplicateHeaderLabels.length > 0 && (
        <div
          data-testid="column-mapping-duplicate-warning"
          className="mt-3 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2"
        >
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          <span>
            تنبيه: الأعمدة ({duplicateHeaderLabels.join('، ')}) مربوطة بأكثر من حقل في نفس الوقت.
          </span>
        </div>
      )}

      {isExpanded && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 mt-3 pt-3 border-t border-slate-200 dark:border-slate-700/70">
          {descriptors.map(descriptor => {
            const selectedKey = columnMapping[descriptor.field] ?? '';
            const missingRequired = descriptor.required && !selectedKey;
            const isDuplicateTarget = Boolean(selectedKey && duplicateKeys.has(selectedKey));
            const selectId = `column-map-${descriptor.field}`;

            return (
              <div key={descriptor.field} className="flex flex-col gap-1">
                <label
                  htmlFor={selectId}
                  className="flex items-center justify-between gap-1 text-xs font-bold text-slate-700 dark:text-slate-200"
                >
                  <span>حقل: {descriptor.labelAr}</span>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      descriptor.required
                        ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-700 dark:text-indigo-300'
                        : 'bg-slate-200/70 dark:bg-slate-700 text-slate-500 dark:text-slate-300'
                    }`}
                  >
                    {descriptor.required ? 'إلزامي' : 'اختياري'}
                  </span>
                </label>
                <select
                  id={selectId}
                  data-testid={`column-map-select-${descriptor.field}`}
                  value={selectedKey}
                  disabled={isProcessing}
                  onChange={e => onMappingChange(descriptor.field, e.target.value)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-50 ${
                    missingRequired
                      ? 'border-rose-400 dark:border-rose-600'
                      : isDuplicateTarget
                        ? 'border-amber-400 dark:border-amber-600'
                        : selectedKey
                          ? 'border-emerald-400 dark:border-emerald-600'
                          : 'border-slate-300 dark:border-slate-600'
                  }`}
                >
                  <option value="">-- غير مربوط --</option>
                  {detectedHeaders.map(header => (
                    <option key={header.key} value={header.key}>
                      {header.sampleValue
                        ? `${header.label} (مثال: ${header.sampleValue})`
                        : header.label}
                    </option>
                  ))}
                </select>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
