import React, { useState, useMemo, useDeferredValue } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  X,
  Printer,
  Tag,
  Search,
  CheckSquare,
  Square,
  Plus,
  Minus,
  Settings2,
  Eye,
  Layers,
} from 'lucide-react';
import { useStore } from '../../../../store/useStore';
import type { Product } from '../../../../shared/types';
import { formatDZDPlain } from '../../../../shared/utils/format';
import { normalizeArabic } from '../../../../shared/utils/normalizeArabic';
import {
  getAdditionalBarcodes,
  getPackTiers,
  parseBarcodeOrScale,
} from '../../../../shared/utils/scaleBarcode';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { ShelfLabel, type LabelTemplate } from './ShelfLabel';
import { notify } from '../../../../shared/notify';

interface BarcodeLabelsModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialSelectedProducts?: Product[];
}

export const BarcodeLabelsModal: React.FC<BarcodeLabelsModalProps> = ({
  isOpen,
  onClose,
  initialSelectedProducts,
}) => {
  const products = useStore(state => state.products);
  const settings = useStore(state => state.settings);
  const storeName = settings?.storeName || 'SuperPOS';

  // Selection Map: productId -> copy count
  const [prevInitial, setPrevInitial] = useState(initialSelectedProducts);
  const [selectedMap, setSelectedMap] = useState<Record<string | number, number>>(() => {
    const init: Record<string | number, number> = {};
    if (initialSelectedProducts && initialSelectedProducts.length > 0) {
      initialSelectedProducts.forEach(p => {
        init[p.id] = 1;
      });
    }
    return init;
  });

  if (prevInitial !== initialSelectedProducts) {
    setPrevInitial(initialSelectedProducts);
    const init: Record<string | number, number> = {};
    if (initialSelectedProducts && initialSelectedProducts.length > 0) {
      initialSelectedProducts.forEach(p => {
        init[p.id] = 1;
      });
    }
    setSelectedMap(init);
  }

  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [template, setTemplate] = useState<LabelTemplate>('thermal_50x30');
  const [includeStoreName, setIncludeStoreName] = useState(false);
  const [includeWholesale, setIncludeWholesale] = useState(false);
  const [includeDate, setIncludeDate] = useState(true);

  // Available categories
  const categories = useMemo(() => {
    const set = new Set<string>();
    products.forEach(p => {
      if (p.category) set.add(p.category.trim());
    });
    return Array.from(set);
  }, [products]);

  const deferredSearch = useDeferredValue(search);

  // Filtered product candidates with Arabic normalization
  const filteredProducts = useMemo(() => {
    const q = normalizeArabic(deferredSearch);
    return products.filter(p => {
      if (categoryFilter !== 'all' && p.category !== categoryFilter) return false;
      if (!q) return true;
      const matchName = normalizeArabic(p.name).includes(q);
      const matchBarcode =
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.wholesaleBarcode || '').toLowerCase().includes(q) ||
        getAdditionalBarcodes(p).some(b => b.toLowerCase().includes(q)) ||
        getPackTiers(p).some(t => t.barcode.toLowerCase().includes(q));
      return matchName || matchBarcode;
    });
  }, [products, categoryFilter, deferredSearch]);

  useBarcodeScanner(scannedCode => {
    const resolved = parseBarcodeOrScale(scannedCode, products);
    if (!resolved) {
      posSounds.playError();
      notify.warning(`لم يتم العثور على منتج بالباركود: ${scannedCode}`);
      return;
    }
    setSelectedMap(prev => ({
      ...prev,
      [resolved.product.id]: Math.min(500, (prev[resolved.product.id] || 0) + 1),
    }));
    posSounds.playAdd();
  }, isOpen);

  // Selected products with their copy counts expanded
  const labelQueue = useMemo(() => {
    const list: Product[] = [];
    Object.entries(selectedMap).forEach(([id, count]) => {
      const p = products.find(prod => String(prod.id) === String(id));
      if (p && count > 0) {
        for (let i = 0; i < count; i++) {
          list.push(p);
        }
      }
    });
    return list;
  }, [products, selectedMap]);

  // Chunk label queue into separate pages for A4 templates (24 for a4_24, 40 for a4_40)
  const a4Pages = useMemo(() => {
    if (!template.startsWith('a4')) return [];
    const pageSize = template === 'a4_24' ? 24 : 40;
    const pages: Product[][] = [];
    for (let i = 0; i < labelQueue.length; i += pageSize) {
      pages.push(labelQueue.slice(i, i + pageSize));
    }
    return pages;
  }, [labelQueue, template]);

  const totalLabelsCount = labelQueue.length;
  const selectedDistinctCount = Object.values(selectedMap).filter(c => c > 0).length;

  const handleToggleSelect = (p: Product) => {
    setSelectedMap(prev => {
      const next = { ...prev };
      if (next[p.id]) {
        delete next[p.id];
      } else {
        next[p.id] = 1;
      }
      return next;
    });
  };

  const handleSetCopies = (id: string | number, qty: number) => {
    setSelectedMap(prev => {
      const next = { ...prev };
      if (qty <= 0) {
        delete next[id];
      } else {
        next[id] = Math.min(qty, 500); // safety cap
      }
      return next;
    });
  };

  const handleSelectAllFiltered = () => {
    setSelectedMap(prev => {
      const next = { ...prev };
      filteredProducts.forEach(p => {
        if (!next[p.id]) next[p.id] = 1;
      });
      return next;
    });
  };

  const handleClearSelection = () => {
    setSelectedMap({});
  };

  const handlePrint = () => {
    if (totalLabelsCount === 0) {
      notify.warning('يرجى تحديد منتج واحد على الأقل للطباعة');
      return;
    }
    window.print();
  };

  if (!isOpen) return null;

  return (
    <AnimatePresence>
      <div
        role="dialog"
        aria-modal="true"
        className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-2 sm:p-4"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.96, y: 15 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.96, y: 15 }}
          className="bg-slate-50 dark:bg-slate-900 rounded-2xl shadow-2xl w-full max-w-7xl h-[94vh] flex flex-col overflow-hidden border border-slate-200 dark:border-slate-700"
        >
          {/* ── 1. MODAL HEADER ── */}
          <div className="bg-white dark:bg-slate-900 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 border border-indigo-100 dark:border-indigo-800 flex items-center justify-center text-indigo-600 dark:text-indigo-400">
                <Tag size={20} />
              </div>
              <div>
                <h3 className="text-lg font-black text-slate-900 dark:text-slate-100 flex items-center gap-2">
                  <span>طباعة ملصقات الرفوف والباركود</span>
                  <span className="text-xs font-bold bg-indigo-100 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-300 px-2 py-0.5 rounded-full">
                    ملصقات الرفوف
                  </span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                  تصميم وتجهيز وطباعة ملصقات الأسعار لطابعات Xprinter الحرارية وأوراق A4
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                onClick={handlePrint}
                disabled={totalLabelsCount === 0}
                className="flex items-center gap-2 px-5 py-2.5 rounded-xl font-black text-sm bg-gradient-to-l from-emerald-600 to-teal-600 text-white hover:from-emerald-700 hover:to-teal-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-md shadow-emerald-500/20 active:scale-95 transition-all"
              >
                <Printer size={16} />
                <span>طباعة الملصقات ({totalLabelsCount})</span>
              </button>
              <button
                onClick={onClose}
                className="w-9 h-9 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 transition-colors"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          {/* ── 2. MAIN SPLIT BODY (Left: Selection & Settings | Right: Live Preview) ── */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row divide-y lg:divide-y-0 lg:divide-x lg:divide-x-reverse divide-slate-200 dark:divide-slate-700 overflow-hidden">
            {/* ── LEFT PANEL: Products Selection & Template Controls ── */}
            <div className="w-full lg:w-[480px] xl:w-[520px] flex flex-col bg-white dark:bg-slate-900 shrink-0 overflow-hidden">
              {/* Template & Options Toolbar */}
              <div className="p-3 bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-700 space-y-2.5 shrink-0">
                <div>
                  <label className="text-[11px] font-black text-slate-600 dark:text-slate-300 block mb-1 flex items-center gap-1">
                    <Settings2 size={13} className="text-indigo-600 dark:text-indigo-400" />
                    <span>نوع القالب ومقاس الورق:</span>
                  </label>
                  <select
                    value={template}
                    onChange={e => setTemplate(e.target.value as LabelTemplate)}
                    className="w-full h-9 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 px-2.5 focus:border-indigo-500 focus:outline-none shadow-xs"
                  >
                    <option value="thermal_50x30">
                      🏷️ طابعة باركود حرارية: 50 × 30 مم (رفوف قياسية - المفضل)
                    </option>
                    <option value="thermal_40x25">
                      🏷️ طابعة باركود حرارية: 40 × 25 مم (صغيرة / أكياس ومشروبات)
                    </option>
                    <option value="thermal_60x40">
                      🏷️ طابعة باركود حرارية: 60 × 40 مم (كبيرة / كراتين وتجزئة)
                    </option>
                    <option value="a4_24">
                      📄 ورق A4 عادي: 24 ملصق بالورقة (70 × 37 مم - شبكة 3×8)
                    </option>
                    <option value="a4_40">
                      📄 ورق A4 عادي: 40 ملصق بالورقة (52.5 × 29.7 مم - شبكة 4×10)
                    </option>
                  </select>
                </div>

                {/* Option Toggles */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-slate-700">
                    <input
                      type="checkbox"
                      checked={includeStoreName}
                      onChange={e => setIncludeStoreName(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-0"
                    />
                    <span>اسم المحل</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-slate-700">
                    <input
                      type="checkbox"
                      checked={includeWholesale}
                      onChange={e => setIncludeWholesale(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-0"
                    />
                    <span>سعر الجملة</span>
                  </label>
                  <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer select-none hover:bg-slate-50 dark:hover:bg-slate-700">
                    <input
                      type="checkbox"
                      checked={includeDate}
                      onChange={e => setIncludeDate(e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 focus:ring-0"
                    />
                    <span>تاريخ اليوم</span>
                  </label>
                </div>
              </div>

              {/* Search & Category Filter */}
              <div className="p-3 border-b border-slate-200 dark:border-slate-700 flex items-center gap-2 shrink-0 bg-white dark:bg-slate-900">
                <div className="relative flex-1">
                  <Search size={15} className="absolute right-3 top-2.5 text-slate-400" />
                  <input
                    type="text"
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    placeholder="ابحث بالاسم أو الباركود..."
                    className="w-full h-9 pr-9 pl-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-800 dark:text-slate-100 placeholder-slate-400 focus:bg-white dark:focus:bg-slate-800 focus:border-indigo-500 focus:outline-none"
                  />
                  {search && (
                    <button
                      onClick={() => setSearch('')}
                      className="absolute left-2.5 top-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs"
                    >
                      ×
                    </button>
                  )}
                </div>
                {categories.length > 0 && (
                  <select
                    value={categoryFilter}
                    onChange={e => setCategoryFilter(e.target.value)}
                    className="h-9 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200 px-2 max-w-[130px] truncate focus:outline-none"
                  >
                    <option value="all">كل التصنيفات</option>
                    {categories.map(cat => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {/* Selection Bar */}
              <div className="px-3 py-1.5 bg-slate-100/80 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between text-xs font-bold text-slate-600 dark:text-slate-300 shrink-0">
                <span>
                  المعروض: {filteredProducts.length} | محدد: {selectedDistinctCount} منتج (
                  {totalLabelsCount} ملصق)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleSelectAllFiltered}
                    className="text-indigo-600 dark:text-indigo-400 hover:text-indigo-700 hover:underline"
                  >
                    تحديد المعروض
                  </button>
                  <span>•</span>
                  <button
                    onClick={handleClearSelection}
                    className="text-rose-600 dark:text-rose-400 hover:text-rose-700 hover:underline"
                  >
                    إلغاء التحديد
                  </button>
                </div>
              </div>

              {/* Product Rows List */}
              <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 custom-scrollbar">
                {filteredProducts.map(p => {
                  const isSelected = Boolean(selectedMap[p.id]);
                  const copies = selectedMap[p.id] || 0;

                  return (
                    <div
                      key={p.id}
                      onClick={() => handleToggleSelect(p)}
                      className={`px-3 py-2 flex items-center justify-between gap-2 hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer transition-colors ${
                        isSelected ? 'bg-indigo-50/70 dark:bg-indigo-950/30' : ''
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          className={`w-5 h-5 rounded flex items-center justify-center shrink-0 transition-colors ${
                            isSelected
                              ? 'bg-indigo-600 text-white'
                              : 'border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-transparent'
                          }`}
                        >
                          {isSelected ? <CheckSquare size={14} /> : <Square size={14} />}
                        </button>
                        <div className="min-w-0">
                          <p className="font-black text-xs text-slate-900 dark:text-slate-100 truncate leading-tight">
                            {p.name}
                          </p>
                          <div className="flex items-center gap-2 text-[10px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                            <span className="bg-slate-100 dark:bg-slate-800 px-1 rounded">
                              {p.barcode || 'بدون باركود'}
                            </span>
                            <span className="font-bold text-emerald-700 dark:text-emerald-400">
                              {formatDZDPlain(p.sellPrice)} دج
                            </span>
                          </div>
                        </div>
                      </div>

                      {isSelected && (
                        <div
                          onClick={e => e.stopPropagation()}
                          className="flex items-center gap-1 shrink-0 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-lg p-0.5 shadow-xs"
                        >
                          <button
                            type="button"
                            aria-label="تقليل عدد النسخ"
                            onClick={() => handleSetCopies(p.id, copies - 1)}
                            className="w-6 h-6 flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 hover:text-rose-600"
                          >
                            <Minus size={12} />
                          </button>
                          <input
                            type="number"
                            min="1"
                            max="500"
                            aria-label="عدد النسخ"
                            value={copies}
                            onChange={e => handleSetCopies(p.id, parseInt(e.target.value) || 1)}
                            className="w-8 bg-transparent text-slate-800 dark:text-slate-100 text-center font-mono font-bold text-xs focus:outline-none"
                          />
                          <button
                            type="button"
                            aria-label="زيادة عدد النسخ"
                            onClick={() => handleSetCopies(p.id, copies + 1)}
                            className="w-6 h-6 flex items-center justify-center rounded text-slate-500 dark:text-slate-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 hover:text-emerald-600 dark:hover:text-emerald-400"
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}

                {filteredProducts.length === 0 && (
                  <div className="py-12 text-center text-slate-400 dark:text-slate-500">
                    <Layers size={32} className="mx-auto mb-2 opacity-30" />
                    <p className="font-bold text-xs">لا توجد منتجات مطابقة للبحث</p>
                  </div>
                )}
              </div>
            </div>

            {/* ── RIGHT PANEL: LIVE VISUAL PREVIEW & PRINT CANVAS ── */}
            <div className="flex-1 flex flex-col min-w-0 bg-slate-200/70 dark:bg-slate-950/70 overflow-hidden">
              <div className="bg-white/80 dark:bg-slate-900/85 backdrop-blur-xs px-4 py-2 border-b border-slate-300 dark:border-slate-700 flex items-center justify-between shrink-0">
                <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <Eye size={14} className="text-indigo-600 dark:text-indigo-400" />
                  <span>معاينة حية للملصقات (المظهر الفعلي للطباعة)</span>
                </span>
                <span className="text-[11px] font-mono font-black text-slate-500 dark:text-slate-400">
                  {totalLabelsCount} ملصق جاهز
                </span>
              </div>

              {/* Scrollable Preview Board */}
              <div className="flex-1 overflow-y-auto p-4 sm:p-6 custom-scrollbar flex items-start justify-center">
                {labelQueue.length === 0 ? (
                  <div className="my-auto text-center text-slate-400 dark:text-slate-500 max-w-sm">
                    <Tag size={48} className="mx-auto mb-3 opacity-25 stroke-[1.5]" />
                    <h4 className="font-black text-sm text-slate-600 dark:text-slate-300 mb-1">
                      لم يتم تحديد أي ملصق بعد
                    </h4>
                    <p className="text-xs leading-relaxed">
                      اختر المنتجات من القائمة الجانبية وحدد عدد النسخ المطلوبة لكل سلعة لعرض
                      المعاينة الحية هنا.
                    </p>
                  </div>
                ) : template === 'a4_24' || template === 'a4_40' ? (
                  /* A4 Realistic Sheet Preview */
                  <div
                    className="bg-white shadow-2xl p-4 box-border border border-slate-300 rounded print-sheet mx-auto"
                    style={{
                      width: '210mm',
                      minHeight: '297mm',
                      display: 'grid',
                      gridTemplateColumns:
                        template === 'a4_24' ? 'repeat(3, 1fr)' : 'repeat(4, 1fr)',
                      gap: template === 'a4_24' ? '2mm' : '1.5mm',
                      alignContent: 'start',
                    }}
                  >
                    {labelQueue.map((product, idx) => (
                      <ShelfLabel
                        key={`${product.id}-${idx}`}
                        product={product}
                        template={template}
                        storeName={storeName}
                        includeStoreName={includeStoreName}
                        includeWholesalePrice={includeWholesale}
                        includeDate={includeDate}
                      />
                    ))}
                  </div>
                ) : (
                  /* Thermal Continuous Roll Preview */
                  <div className="flex flex-wrap gap-3 justify-center items-start max-w-4xl">
                    {labelQueue.map((product, idx) => (
                      <div
                        key={`${product.id}-${idx}`}
                        className="bg-white shadow-md rounded p-0.5 border border-slate-300"
                      >
                        <ShelfLabel
                          product={product}
                          template={template}
                          storeName={storeName}
                          includeStoreName={includeStoreName}
                          includeWholesalePrice={includeWholesale}
                          includeDate={includeDate}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </motion.div>

        {/* ── HIDDEN PURE PRINT SECTION FOR BROWSER / ELECTRON ── */}
        <div
          id="superpos-barcode-print-area"
          className="hidden print:block fixed inset-0 z-[9999] bg-white"
        >
          <style>{`
            @media print {
              body * {
                visibility: hidden !important;
              }
              #superpos-barcode-print-area, #superpos-barcode-print-area * {
                visibility: visible !important;
              }
              #superpos-barcode-print-area {
                position: absolute !important;
                left: 0 !important;
                top: 0 !important;
                width: 100% !important;
                margin: 0 !important;
                padding: 0 !important;
              }
              @page {
                size: ${
                  template === 'thermal_40x25'
                    ? '40mm 25mm'
                    : template === 'thermal_50x30'
                      ? '50mm 30mm'
                      : template === 'thermal_60x40'
                        ? '60mm 40mm'
                        : 'A4 portrait'
                };
                margin: 0 !important;
              }
              .shelf-label {
                page-break-inside: avoid !important;
                break-inside: avoid !important;
              }
              .a4-print-page {
                page-break-after: always !important;
                break-after: page !important;
              }
              .a4-print-page:last-child {
                page-break-after: auto !important;
                break-after: auto !important;
              }
            }
          `}</style>

          {template === 'a4_24' || template === 'a4_40' ? (
            <div className="a4-print-pages-container">
              {a4Pages.map((pageGroup, pageIdx) => (
                <div
                  key={`a4-page-${pageIdx}`}
                  className="a4-print-page"
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      template === 'a4_24' ? 'repeat(3, 70mm)' : 'repeat(4, 52.5mm)',
                    gridAutoRows: template === 'a4_24' ? '37.125mm' : '29.7mm',
                    gap: '0mm',
                    width: '210mm',
                    minHeight: '297mm',
                    maxHeight: '297mm',
                    margin: '0 auto',
                    boxSizing: 'border-box',
                    pageBreakAfter: pageIdx < a4Pages.length - 1 ? 'always' : 'auto',
                    breakAfter: pageIdx < a4Pages.length - 1 ? 'page' : 'auto',
                    overflow: 'hidden',
                  }}
                >
                  {pageGroup.map((product, idx) => (
                    <div
                      key={`print-${product.id}-${pageIdx}-${idx}`}
                      style={{
                        pageBreakInside: 'avoid',
                        breakInside: 'avoid',
                      }}
                    >
                      <ShelfLabel
                        product={product}
                        template={template}
                        storeName={storeName}
                        includeStoreName={includeStoreName}
                        includeWholesalePrice={includeWholesale}
                        includeDate={includeDate}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          ) : (
            <div
              style={{
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                margin: 0,
                padding: 0,
              }}
            >
              {labelQueue.map((product, idx) => (
                <div
                  key={`print-${product.id}-${idx}`}
                  style={{
                    pageBreakAfter: idx < labelQueue.length - 1 ? 'always' : 'auto',
                    breakAfter: idx < labelQueue.length - 1 ? 'page' : 'auto',
                  }}
                >
                  <ShelfLabel
                    product={product}
                    template={template}
                    storeName={storeName}
                    includeStoreName={includeStoreName}
                    includeWholesalePrice={includeWholesale}
                    includeDate={includeDate}
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </AnimatePresence>
  );
};
