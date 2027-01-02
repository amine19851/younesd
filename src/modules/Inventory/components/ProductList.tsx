import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import {
  Search,
  Filter,
  Edit,
  Trash2,
  LayoutGrid,
  List as ListIcon,
  Box,
  Layers,
  X,
  ClipboardList,
  MoreVertical,
  Download,
  ArrowUpDown,
  Camera,
  Tag,
  Loader2,
  CheckSquare,
  Columns2,
} from 'lucide-react';
import { ProductsAPI } from '../../../api/client';
import { notify } from '../../../shared/notify';
import { useStore } from '../../../store/useStore';
import { resolveVirtualTableSlice } from '../../../shared/utils/virtualTableSlice';
import { useInventory } from '../hooks/useInventory';
import { getAssetUrl } from '../../../api/client';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { StockAdjustmentModal } from './StockAdjustmentModal';
import { BarcodeScannerModal } from '../../../shared/components/BarcodeScannerModal';
import { posSounds } from '../../../shared/utils/audioUtils';
import type { Product } from '../../../shared/types';
import { PRODUCT_CATEGORY_NAMES } from '../../../shared/constants/productCategories';
import { normalizeArabic } from '../../../shared/utils/normalizeArabic';
import { exportProductsToCSV } from '../utils/exportProductsCsv';
import { isLowStock, getProductThreshold } from '../sessions/logic/lowStock';
import { toProductMetadata } from '../../../shared/utils/scaleBarcode';
import {
  hasNegativeStock,
  openPurchaseInvoiceForNegativeStock,
} from '../utils/negativeStockPurchaseDraft';

import { useConfirmDialog } from '../../../shared/components/modals/ConfirmDialogProvider';

interface ProductListProps {
  onEditProduct: (id: string | number) => void;
  onDeleteProduct: (id: string | number) => void;
  onAddBatch: (id: string | number) => void;
  statusFilter?: 'all' | 'low' | 'out' | 'negative' | null;
  onClearStatusFilter?: () => void;
  onPrintLabel?: (product: Product) => void;
  onPrintLabels?: (products: Product[]) => void;
}

type QuickFilterKey = 'all' | 'in_stock' | 'bad_margin' | 'uncategorized' | 'bad_barcode';

function isCorruptOrShortBarcode(code?: string | null): 'url' | 'short' | null {
  const clean = String(code || '').trim();
  if (!clean) return 'short';
  if (/https?:\/\//i.test(clean) || clean.includes('\\000026') || clean.includes('\u0016')) {
    return 'url';
  }
  if (/^\d{1,4}$/.test(clean)) return 'short';
  return null;
}

function getProfitMarginInfo(p: Product): { profitDzd: number; marginPct: number | null } {
  const buy = Number(p.buyPrice) || 0;
  const sell = Number(p.sellPrice) || 0;
  const profitDzd = sell - buy;
  if (buy <= 0 || sell <= 0) return { profitDzd, marginPct: null };
  return { profitDzd, marginPct: (profitDzd / buy) * 100 };
}

const NAME_COLLATOR = new Intl.Collator('ar');
const BARCODE_COLLATOR = new Intl.Collator('en');
const TABLE_ROW_HEIGHT = 68;
const GRID_ROW_HEIGHT = 340;

function resolveGridColumnsFromWidth(width: number): number {
  if (!Number.isFinite(width) || width <= 0) return 4;
  if (width < 640) return 1;
  if (width < 768) return 2;
  if (width < 1024) return 3;
  if (width < 1280) return 4;
  return 5;
}

export function ProductList({
  onEditProduct,
  onDeleteProduct,
  onAddBatch,
  statusFilter,
  onClearStatusFilter,
  onPrintLabel,
  onPrintLabels,
}: ProductListProps) {
  const { products, saveCellEdit, handleUnpack } = useInventory();

  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('الكل');
  const [quickFilter, setQuickFilter] = useState<QuickFilterKey>('all');
  const [showWarehouseCols, setShowWarehouseCols] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('superpos:inventory-show-wh-cols');
      return saved === null ? true : saved === '1';
    } catch {
      return true;
    }
  });
  const [selectedIds, setSelectedIds] = useState<Set<string | number>>(new Set());
  const [bulkCategory, setBulkCategory] = useState<string>(
    PRODUCT_CATEGORY_NAMES[0] || 'مواد أساسية'
  );
  const [bulkMinStock, setBulkMinStock] = useState<string>('3');
  const [isBulkBusy, setIsBulkBusy] = useState(false);

  // Inline Spreadsheet Editing State
  const [editingCell, setEditingCell] = useState<{ id: string | number; field: string } | null>(
    null
  );
  const [savingCell, setSavingCell] = useState<{ id: string | number; field: string } | null>(null);
  const [editValue, setEditValue] = useState<string>('');

  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);

  const scannerEnabled = !adjustingProduct && !isCameraScannerOpen;

  // Use global barcode scanner to auto-fill the search box in inventory (only when no modal is open)
  useBarcodeScanner((barcode: string) => {
    if (
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
    ) {
      return;
    }
    setSearch(barcode);
  }, scannerEnabled);

  React.useEffect(() => {
    if (!scannerEnabled) return;
    const handlePhoneScan = (event: Event) => {
      if (
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
      ) {
        return;
      }
      const detail = (event as CustomEvent<{ barcode?: string; name?: string } | undefined>).detail;
      const query = detail?.barcode || detail?.name;
      if (query) {
        setSearch(query);
      }
    };
    window.addEventListener('phone_scan_barcode', handlePhoneScan);
    return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
  }, [scannerEnabled]);

  const [deletingIds, setDeletingIds] = useState<Set<string | number>>(new Set());
  const [failedImages, setFailedImages] = useState<Record<string, string>>({});
  const [openMenuId, setOpenMenuId] = useState<string | number | null>(null);

  React.useEffect(() => {
    const handleGlobalClick = () => setOpenMenuId(null);
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuId(null);
    };
    if (openMenuId !== null) {
      document.addEventListener('click', handleGlobalClick);
      document.addEventListener('keydown', handleGlobalKeyDown);
    }
    return () => {
      document.removeEventListener('click', handleGlobalClick);
      document.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [openMenuId]);

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(50);

  useEffect(() => {
    setCurrentPage(1);
  }, [statusFilter]);

  type ProductSortField =
    | 'name'
    | 'barcode'
    | 'sellPrice'
    | 'buyPrice'
    | 'wholesalePrice'
    | 'margin'
    | 'shopStock'
    | 'warehouseStock'
    | 'totalStock'
    | 'category';
  type ProductSortOrder = 'asc' | 'desc';

  const [sortField, setSortField] = useState<ProductSortField | null>(null);
  const [sortOrder, setSortOrder] = useState<ProductSortOrder>('asc');

  const categories = useMemo(() => {
    const seen = new Set<string>(PRODUCT_CATEGORY_NAMES);
    for (const p of products) {
      const c = typeof p.category === 'string' ? p.category.trim() : '';
      if (c && !seen.has(c)) seen.add(c);
    }
    return ['الكل', ...Array.from(seen)];
  }, [products]);

  const toggleWarehouseCols = () => {
    setShowWarehouseCols(prev => {
      const next = !prev;
      try {
        window.localStorage.setItem('superpos:inventory-show-wh-cols', next ? '1' : '0');
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const handleSort = (field: ProductSortField) => {
    if (sortField === field) {
      if (sortOrder === 'asc') {
        setSortOrder('desc');
      } else {
        setSortField(null);
        setSortOrder('asc');
      }
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  // Pre-index normalized search strings for products when products array updates
  const searchIndexedProducts = useMemo(() => {
    return products.map(item => {
      const normName = normalizeArabic(item.name);
      const normBarcode = normalizeArabic(item.barcode);
      const normWholesale = normalizeArabic(item.wholesaleBarcode);
      const normCat = normalizeArabic(item.category);
      const meta = toProductMetadata(item.metadata);
      const addBarcodes = Array.isArray(meta.additionalBarcodes)
        ? meta.additionalBarcodes.map(normalizeArabic).join(' ')
        : '';
      const packBarcodes = Array.isArray(meta.packTiers)
        ? meta.packTiers
            .map(t => (t && typeof t.barcode === 'string' ? normalizeArabic(t.barcode) : ''))
            .filter(Boolean)
            .join(' ')
        : '';

      return {
        item,
        normName,
        normBarcode,
        searchKey: `${normName} ${normBarcode} ${normWholesale} ${normCat} ${addBarcodes} ${packBarcodes}`,
      };
    });
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = normalizeArabic(search);

    const matched: Array<{ item: Product; score: number }> = [];
    for (const { item, normName, normBarcode, searchKey } of searchIndexedProducts) {
      const isInactiveOrComposite =
        item.status === 'deleted' ||
        item.status === 'archived' ||
        toProductMetadata(item.metadata).isComposite === true;
      if (statusFilter === 'low') {
        if (!isLowStock(item)) continue;
      }
      if (statusFilter === 'out') {
        const shop = Number(item.shopStock) || 0;
        const wh = Number(item.warehouseStock) || 0;
        if (isInactiveOrComposite || shop < 0 || wh < 0 || shop + wh !== 0) continue;
      }
      if (statusFilter === 'negative') {
        if (isInactiveOrComposite || !hasNegativeStock(item)) continue;
      }
      const matchesCategory = filterCategory === 'الكل' || item.category === filterCategory;
      if (!matchesCategory) continue;
      if (quickFilter === 'in_stock') {
        const shop = Number(item.shopStock) || 0;
        const wh = Number(item.warehouseStock) || 0;
        if (isInactiveOrComposite || shop + wh <= 0) continue;
      } else if (quickFilter === 'bad_margin') {
        const buy = Number(item.buyPrice) || 0;
        const sell = Number(item.sellPrice) || 0;
        if (isInactiveOrComposite || !(buy > 0 && sell <= buy)) continue;
      } else if (quickFilter === 'uncategorized') {
        const cleanCat = typeof item.category === 'string' ? item.category.trim() : '';
        if (isInactiveOrComposite || (cleanCat && !['أخرى', 'عام', 'غير مصنف'].includes(cleanCat)))
          continue;
      } else if (quickFilter === 'bad_barcode') {
        if (isInactiveOrComposite || !isCorruptOrShortBarcode(item.barcode)) continue;
      }
      if (q && !searchKey.includes(q)) continue;

      const score = q
        ? normBarcode === q
          ? 100
          : normName.startsWith(q)
            ? 50
            : normName.includes(q)
              ? 10
              : 0
        : 0;
      matched.push({ item, score });
    }

    if (sortField) {
      return matched
        .map(m => m.item)
        .sort((a, b) => {
          let valA: string | number = 0;
          let valB: string | number = 0;
          if (sortField === 'name') {
            return sortOrder === 'asc'
              ? NAME_COLLATOR.compare(a.name || '', b.name || '')
              : NAME_COLLATOR.compare(b.name || '', a.name || '');
          }
          if (sortField === 'barcode') {
            return sortOrder === 'asc'
              ? BARCODE_COLLATOR.compare(a.barcode || '', b.barcode || '')
              : BARCODE_COLLATOR.compare(b.barcode || '', a.barcode || '');
          }
          if (sortField === 'category') {
            return sortOrder === 'asc'
              ? NAME_COLLATOR.compare(a.category || '', b.category || '')
              : NAME_COLLATOR.compare(b.category || '', a.category || '');
          }
          if (sortField === 'sellPrice') {
            valA = Number(a.sellPrice) || 0;
            valB = Number(b.sellPrice) || 0;
          } else if (sortField === 'buyPrice') {
            valA = Number(a.buyPrice) || 0;
            valB = Number(b.buyPrice) || 0;
          } else if (sortField === 'wholesalePrice') {
            valA = Number(a.wholesalePrice) || 0;
            valB = Number(b.wholesalePrice) || 0;
          } else if (sortField === 'margin') {
            valA = getProfitMarginInfo(a).marginPct ?? -999999;
            valB = getProfitMarginInfo(b).marginPct ?? -999999;
          } else if (sortField === 'shopStock') {
            valA = Number(a.shopStock) || 0;
            valB = Number(b.shopStock) || 0;
          } else if (sortField === 'warehouseStock') {
            valA = Number(a.warehouseStock) || 0;
            valB = Number(b.warehouseStock) || 0;
          } else if (sortField === 'totalStock') {
            valA = (Number(a.shopStock) || 0) + (Number(a.warehouseStock) || 0);
            valB = (Number(b.shopStock) || 0) + (Number(b.warehouseStock) || 0);
          }
          return sortOrder === 'asc'
            ? (valA as number) - (valB as number)
            : (valB as number) - (valA as number);
        });
    }

    if (q) {
      matched.sort((a, b) => b.score - a.score);
    }

    return matched.map(m => m.item);
  }, [
    searchIndexedProducts,
    search,
    filterCategory,
    quickFilter,
    sortField,
    sortOrder,
    statusFilter,
  ]);

  const quickCounts = useMemo(() => {
    let inStock = 0;
    let badMargin = 0;
    let uncategorized = 0;
    let badBarcode = 0;
    for (const p of products) {
      if (
        p.status === 'deleted' ||
        p.status === 'archived' ||
        toProductMetadata(p.metadata).isComposite === true
      ) {
        continue;
      }
      if ((Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0) > 0) inStock += 1;
      const buy = Number(p.buyPrice) || 0;
      const sell = Number(p.sellPrice) || 0;
      if (buy > 0 && sell <= buy) badMargin += 1;
      const cleanCat = typeof p.category === 'string' ? p.category.trim() : '';
      if (!cleanCat || ['أخرى', 'عام', 'غير مصنف'].includes(cleanCat)) uncategorized += 1;
      if (isCorruptOrShortBarcode(p.barcode)) badBarcode += 1;
    }
    return { inStock, badMargin, uncategorized, badBarcode };
  }, [products]);

  const selectedProducts = useMemo(
    () => products.filter(p => selectedIds.has(p.id)),
    [products, selectedIds]
  );

  const toggleSelectRow = (id: string | number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllFiltered = () => {
    if (filteredProducts.length > 0 && filteredProducts.every(p => selectedIds.has(p.id))) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredProducts.map(p => p.id)));
    }
  };

  const refreshProductsAfterBulk = async () => {
    const all = await ProductsAPI.getAll();
    if (Array.isArray(all)) {
      const { reconcileProducts } = await import('../../../db/reconcile');
      const { parseProduct } = await import('../../../shared/utils/parseProduct');
      const reconciled = await reconcileProducts(all);
      const items =
        reconciled.success && reconciled.items ? reconciled.items : all.map(parseProduct);
      await useStore.getState().setProducts(items);
    }
  };

  const applyBulkUpdate = async (updates: { category?: string; minStock?: number }) => {
    if (selectedIds.size === 0 || isBulkBusy) return;
    setIsBulkBusy(true);
    try {
      const res = await ProductsAPI.bulkUpdateFields({
        productIds: Array.from(selectedIds),
        updates,
      });
      if (res && res.success) {
        notify.success(`تم تحديث ${res.updatedCount} منتجاً بنجاح`);
        await refreshProductsAfterBulk();
        setSelectedIds(new Set());
      } else {
        notify.error('تعذر تنفيذ التحديث الجماعي');
      }
    } catch (err) {
      notify.error(err instanceof Error ? err.message : 'فشل التحديث الجماعي');
    } finally {
      setIsBulkBusy(false);
    }
  };

  const confirm = useConfirmDialog();

  const handleDelete = async (e: React.MouseEvent, id: string | number) => {
    e.stopPropagation();
    const confirmed = await confirm({
      title: 'تأكيد الحذف',
      message: 'هل أنت متأكد من حذف هذا المنتج؟',
      confirmLabel: 'حذف',
      cancelLabel: 'إلغاء',
      variant: 'danger',
    });
    if (!confirmed) return;

    if (deletingIds.has(id)) return;
    setDeletingIds(prev => new Set(prev).add(id));
    try {
      await Promise.resolve(onDeleteProduct(id));
    } finally {
      setDeletingIds(prev => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const totalPages = itemsPerPage === 0 ? 1 : Math.ceil(filteredProducts.length / itemsPerPage);
  const paginatedProducts = useMemo(() => {
    if (itemsPerPage === 0) return filteredProducts;
    return filteredProducts.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);
  }, [filteredProducts, currentPage, itemsPerPage]);

  const tableScrollRef = useRef<HTMLDivElement>(null);
  const gridScrollRef = useRef<HTMLDivElement>(null);
  const [gridColumnCount, setGridColumnCount] = useState<number>(4);

  useEffect(() => {
    if (viewMode !== 'grid') return;
    const el = gridScrollRef.current;
    if (!el) return;
    const syncCols = () => {
      setGridColumnCount(resolveGridColumnsFromWidth(el.clientWidth));
    };
    syncCols();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(syncCols);
    ro.observe(el);
    return () => ro.disconnect();
  }, [viewMode]);

  // eslint-disable-next-line react-hooks/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: viewMode === 'table' ? paginatedProducts.length : 0,
    getScrollElement: () => tableScrollRef.current,
    estimateSize: () => TABLE_ROW_HEIGHT,
    overscan: 8,
  });
  const virtualTableRows = rowVirtualizer.getVirtualItems();
  const {
    indices: renderedTableIndices,
    paddingTop: tablePaddingTop,
    paddingBottom: tablePaddingBottom,
  } = resolveVirtualTableSlice(
    paginatedProducts.length,
    virtualTableRows,
    rowVirtualizer.getTotalSize(),
    TABLE_ROW_HEIGHT
  );

  const gridRowCount = Math.ceil(paginatedProducts.length / gridColumnCount);
  const gridVirtualizer = useVirtualizer({
    count: viewMode === 'grid' ? gridRowCount : 0,
    getScrollElement: () => gridScrollRef.current,
    estimateSize: () => GRID_ROW_HEIGHT,
    overscan: 3,
  });
  const {
    indices: renderedGridRowIndices,
    paddingTop: gridPaddingTop,
    paddingBottom: gridPaddingBottom,
  } = resolveVirtualTableSlice(
    gridRowCount,
    gridVirtualizer.getVirtualItems(),
    gridVirtualizer.getTotalSize(),
    GRID_ROW_HEIGHT,
    12
  );

  const isMountedRef = useRef(true);
  const isCommittingCellRef = useRef(false);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const commitCellEdit = (id: string | number, field: string, val: string) => {
    if (isCommittingCellRef.current) return;
    isCommittingCellRef.current = true;
    setEditingCell(null);
    const result = saveCellEdit(id, field, val);
    if (result && typeof (result as Promise<unknown>)?.then === 'function') {
      setSavingCell({ id, field });
      (result as Promise<unknown>).finally(() => {
        isCommittingCellRef.current = false;
        if (isMountedRef.current) {
          setSavingCell(null);
        }
      });
    } else {
      isCommittingCellRef.current = false;
    }
  };

  const handleSpreadsheetKeyDown = (e: React.KeyboardEvent, id: string | number, field: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      commitCellEdit(id, field, editValue);
    } else if (e.key === 'Escape') {
      isCommittingCellRef.current = true;
      setEditingCell(null);
      setTimeout(() => {
        isCommittingCellRef.current = false;
      }, 0);
    }
  };

  const renderStockCell = (p: Product, field: 'shopStock' | 'warehouseStock') => {
    const threshold = getProductThreshold(p);
    const val = Number(p[field]) || 0;
    return (
      <div
        onClick={() => setAdjustingProduct(p)}
        className={`cursor-pointer px-2 py-1 rounded font-bold hover:bg-slate-100 dark:hover:bg-slate-800 ${
          val < 0
            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
            : threshold > 0 && val <= threshold
              ? 'text-rose-600 dark:text-rose-400'
              : 'text-slate-800 dark:text-slate-200'
        }`}
        title={val < 0 ? 'مخزون سالب — بانتظار تغطية بفاتورة شراء' : 'تسوية الجرد'}
      >
        {val}
      </div>
    );
  };

  const renderPriceCell = (p: Product, field: 'buyPrice' | 'sellPrice' | 'wholesalePrice') => {
    const isPriceField = ['buyPrice', 'sellPrice', 'wholesalePrice'].includes(field);
    const isEditing = editingCell?.id === p.id && editingCell?.field === field;
    const isSaving = savingCell?.id === p.id && savingCell?.field === field;

    if (isSaving) {
      return (
        <div
          data-testid="cell-saving-indicator"
          className="inline-flex items-center justify-center gap-1.5 px-2 py-1 text-xs font-bold text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950/60 rounded border border-indigo-200 dark:border-indigo-800"
        >
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>جاري الحفظ...</span>
        </div>
      );
    }

    if (isEditing) {
      return (
        <input
          type="number"
          value={editValue}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setEditValue(e.target.value)}
          onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) =>
            handleSpreadsheetKeyDown(e, p.id, field)
          }
          onBlur={() => {
            commitCellEdit(p.id, field, editValue);
          }}
          autoFocus
          className="w-24 px-2 py-1 border-2 border-emerald-500 rounded text-center outline-none bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100"
        />
      );
    }

    const displayValue = Number(p[field]) || 0;

    return (
      <div
        onClick={() => {
          isCommittingCellRef.current = false;
          setEditingCell({ id: p.id, field });
          setEditValue(String(displayValue ?? ''));
        }}
        className="cursor-text px-2 py-1 rounded font-bold hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200"
      >
        {displayValue.toLocaleString('en-US')}
        {isPriceField ? 'دج' : ''}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-white dark:bg-slate-900 p-4 rounded-xl shadow-sm border border-slate-100 dark:border-slate-800">
        <div className="flex flex-1 items-center gap-4 w-full">
          <div className="flex items-center gap-2 flex-1 max-w-md">
            <div className="relative flex-1">
              <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
              <input
                type="text"
                placeholder="البحث بالاسم، الباركود، التصنيف..."
                className="w-full pl-10 pr-10 py-2.5 bg-slate-50 dark:bg-slate-800 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-800 dark:text-slate-100 placeholder-slate-400 dark:placeholder-slate-500 transition-all"
                value={search}
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  setSearch(e.target.value);
                  setCurrentPage(1);
                }}
              />
              {search && (
                <button
                  onClick={() => {
                    setSearch('');
                    setCurrentPage(1);
                  }}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 p-1 rounded-md hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors"
                  title="مسح البحث"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIsCameraScannerOpen(true)}
              title="مسح الباركود عبر كاميرا الجهاز"
              className="p-2.5 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400 rounded-xl border border-slate-200/60 dark:border-slate-700 transition-colors shrink-0"
            >
              <Camera className="w-5 h-5" />
            </button>
          </div>

          <div className="relative">
            <Filter className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <select
              className="pl-4 pr-10 py-2.5 bg-slate-50 dark:bg-slate-800 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-700 dark:text-slate-200 font-medium appearance-none cursor-pointer"
              value={filterCategory}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setFilterCategory(e.target.value);
                setCurrentPage(1);
              }}
            >
              {categories.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          {search && (
            <div className="text-sm font-medium text-slate-600 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 px-3 py-2 rounded-xl border border-indigo-100 dark:border-indigo-900/60 whitespace-nowrap">
              {filteredProducts.length} نتيجة
            </div>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={toggleWarehouseCols}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 rounded-xl text-xs font-bold transition-colors"
            title={
              showWarehouseCols ? 'إخفاء أعمدة المستودع لتوسيع الجدول' : 'إظهار أعمدة المستودع'
            }
          >
            <Columns2 className="w-4 h-4" />
            <span>{showWarehouseCols ? 'عرض مدمج' : 'إظهار المستودع'}</span>
          </button>

          <button
            onClick={() => exportProductsToCSV(filteredProducts, 'superpos_products.csv')}
            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 dark:bg-emerald-950/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200/80 dark:border-emerald-800/60 rounded-xl text-xs font-bold transition-colors shadow-xs"
            title="تصدير القائمة الحالية إلى ملف Excel / CSV"
          >
            <Download className="w-4 h-4" />
            <span>تصدير CSV</span>
          </button>

          <div className="flex items-center gap-1 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl">
            <button
              onClick={() => setViewMode('table')}
              className={`p-2 rounded-lg flex items-center gap-2 transition-colors ${viewMode === 'table' ? 'bg-white dark:bg-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}
              title="عرض الجدول"
            >
              <ListIcon className="w-4 h-4" />
            </button>
            <button
              onClick={() => setViewMode('grid')}
              className={`p-2 rounded-lg flex items-center gap-2 transition-colors ${viewMode === 'grid' ? 'bg-white dark:bg-slate-700 shadow-sm text-indigo-600 dark:text-indigo-400' : 'text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'}`}
              title="عرض الشبكة"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Quick Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: 'الكل', count: products.length },
            { id: 'in_stock', label: 'متوفر (> 0)', count: quickCounts.inStock },
            { id: 'bad_margin', label: 'هامش صفري/خاسر', count: quickCounts.badMargin },
            { id: 'uncategorized', label: 'غير مصنّف', count: quickCounts.uncategorized },
            { id: 'bad_barcode', label: 'باركود قصير/تالف', count: quickCounts.badBarcode },
          ] as const
        ).map(chip => {
          const active = quickFilter === chip.id;
          const isAlert = (chip.id === 'bad_margin' || chip.id === 'bad_barcode') && chip.count > 0;
          return (
            <button
              key={chip.id}
              type="button"
              onClick={() => {
                setQuickFilter(chip.id);
                setCurrentPage(1);
              }}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                active
                  ? chip.id === 'bad_margin'
                    ? 'bg-rose-600 text-white border-rose-600'
                    : chip.id === 'bad_barcode'
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-indigo-600 text-white border-indigo-600'
                  : isAlert
                    ? 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800 hover:bg-rose-100'
                    : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
              }`}
            >
              <span>{chip.label}</span>
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-mono ${
                  active ? 'bg-white/20 text-white' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                {chip.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Floating Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div
          data-testid="bulk-action-bar"
          className="bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 shadow-sm"
        >
          <div className="flex items-center gap-2 text-sm font-black text-indigo-800 dark:text-indigo-200">
            <CheckSquare className="w-4 h-4" />
            <span>تم تحديد {selectedIds.size} منتجاً</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="text-xs font-bold text-slate-500 hover:text-slate-700 underline mr-2"
            >
              إلغاء التحديد
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={bulkCategory}
              onChange={e => setBulkCategory(e.target.value)}
              aria-label="تصنيف جماعي"
              className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200"
            >
              {PRODUCT_CATEGORY_NAMES.map(c => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={isBulkBusy}
              onClick={() => void applyBulkUpdate({ category: bulkCategory })}
              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              تطبيق التصنيف
            </button>
            <select
              value={bulkMinStock}
              onChange={e => setBulkMinStock(e.target.value)}
              aria-label="حد النواقص الجماعي"
              className="px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-indigo-200 dark:border-indigo-700 rounded-lg text-xs font-bold text-slate-700 dark:text-slate-200"
            >
              <option value="0">minStock: 0</option>
              <option value="3">minStock: 3</option>
              <option value="5">minStock: 5</option>
              <option value="10">minStock: 10</option>
            </select>
            <button
              type="button"
              disabled={isBulkBusy}
              onClick={() => void applyBulkUpdate({ minStock: Number(bulkMinStock) })}
              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
            >
              ضبط حد النواقص
            </button>
            {onPrintLabels && (
              <button
                type="button"
                onClick={() => onPrintLabels(selectedProducts)}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold flex items-center gap-1"
              >
                <Tag className="w-3.5 h-3.5" /> طباعة ملصقات ({selectedProducts.length})
              </button>
            )}
            <button
              type="button"
              onClick={() => exportProductsToCSV(selectedProducts, 'superpos_selected.csv')}
              className="px-3 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded-lg text-xs font-bold flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>
        </div>
      )}

      {statusFilter === 'low' && (
        <div className="bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200 px-4 py-3 rounded-xl flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold">تصفية نشطة:</span>
            <span>عرض المنتجات ذات المخزون المنخفض فقط ({filteredProducts.length} منتج)</span>
          </div>
          {onClearStatusFilter && (
            <button
              onClick={onClearStatusFilter}
              className="text-xs bg-rose-600 hover:bg-rose-700 text-white font-bold px-3 py-1.5 rounded-lg transition-colors"
            >
              عرض كافة المنتجات
            </button>
          )}
        </div>
      )}

      {statusFilter === 'out' && (
        <div className="bg-slate-100 dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 px-4 py-3 rounded-xl flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold">تصفية نشطة:</span>
            <span>عرض المنتجات منعدمة الرصيد تماماً (رصيد 0) ({filteredProducts.length} منتج)</span>
          </div>
          {onClearStatusFilter && (
            <button
              onClick={onClearStatusFilter}
              className="text-xs bg-slate-700 hover:bg-slate-600 text-white font-bold px-3 py-1.5 rounded-lg transition-colors"
            >
              عرض كافة المنتجات
            </button>
          )}
        </div>
      )}

      {statusFilter === 'negative' && (
        <div className="bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 px-4 py-3 rounded-xl flex flex-wrap items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold">مخزون سالب (بانتظار الفاتورة):</span>
            <span>عرض الأصناف ذات الرصيد السالب فقط ({filteredProducts.length} منتج)</span>
          </div>
          <div className="flex items-center gap-2">
            {filteredProducts.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  openPurchaseInvoiceForNegativeStock(filteredProducts, 'product-list-bulk')
                }
                className="text-xs bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-1.5 rounded-lg transition-colors"
              >
                تغطية جميع الأصناف السالبة بفاتورة شراء
              </button>
            )}
            {onClearStatusFilter && (
              <button
                onClick={onClearStatusFilter}
                className="text-xs bg-slate-700 hover:bg-slate-600 text-white font-bold px-3 py-1.5 rounded-lg transition-colors"
              >
                عرض كافة المنتجات
              </button>
            )}
          </div>
        </div>
      )}

      {/* Content */}
      <div className="bg-white dark:bg-slate-900 rounded-xl shadow-sm border border-slate-100 dark:border-slate-800 overflow-hidden">
        {viewMode === 'table' ? (
          <div ref={tableScrollRef} className="overflow-auto max-h-[65vh]">
            <table className="w-full text-right whitespace-nowrap">
              <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-800/95 border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="p-3 text-center w-10">
                    <input
                      type="checkbox"
                      aria-label="تحديد كل المنتجات المعروضة"
                      checked={
                        filteredProducts.length > 0 &&
                        filteredProducts.every(p => selectedIds.has(p.id))
                      }
                      onChange={toggleSelectAllFiltered}
                      className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                    />
                  </th>
                  <th
                    onClick={() => handleSort('name')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب الاسم"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>المنتج</span>
                      {sortField === 'name' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('barcode')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب الباركود"
                  >
                    <div className="flex items-center gap-1.5">
                      <span>الباركود</span>
                      {sortField === 'barcode' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('shopStock')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب مخزون المحل"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>المحل</span>
                      {sortField === 'shopStock' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  {showWarehouseCols && (
                    <th
                      onClick={() => handleSort('warehouseStock')}
                      className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                      title="ترتيب حسب مخزون المستودع"
                    >
                      <div className="flex items-center justify-center gap-1.5">
                        <span>المستودع</span>
                        {sortField === 'warehouseStock' ? (
                          <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                            {sortOrder === 'asc' ? '↑' : '↓'}
                          </span>
                        ) : (
                          <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                        )}
                      </div>
                    </th>
                  )}
                  <th
                    onClick={() => handleSort('totalStock')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب المخزون الإجمالي"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>الإجمالي</span>
                      {sortField === 'totalStock' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('buyPrice')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب سعر التكلفة"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>الشراء (دج)</span>
                      {sortField === 'buyPrice' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('wholesalePrice')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب سعر الجملة"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>الجملة (دج)</span>
                      {sortField === 'wholesalePrice' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('sellPrice')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب سعر البيع"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>البيع (دج)</span>
                      {sortField === 'sellPrice' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th
                    onClick={() => handleSort('margin')}
                    className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors select-none"
                    title="ترتيب حسب هامش الربح"
                  >
                    <div className="flex items-center justify-center gap-1.5">
                      <span>الهامش</span>
                      {sortField === 'margin' ? (
                        <span className="text-indigo-600 dark:text-indigo-400 font-bold">
                          {sortOrder === 'asc' ? '↑' : '↓'}
                        </span>
                      ) : (
                        <ArrowUpDown className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 opacity-60" />
                      )}
                    </div>
                  </th>
                  <th className="p-4 text-slate-500 dark:text-slate-400 font-semibold text-sm text-center">
                    إجراءات
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {tablePaddingTop > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={showWarehouseCols ? 11 : 10}
                      style={{ height: `${tablePaddingTop}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
                {renderedTableIndices.map(rowIdx => {
                  const p = paginatedProducts[rowIdx];
                  if (!p) return null;
                  const meta = toProductMetadata(p.metadata);
                  const extraBarcodesCount = Array.isArray(meta.additionalBarcodes)
                    ? meta.additionalBarcodes.length
                    : 0;
                  const barcodeIssue = isCorruptOrShortBarcode(p.barcode);
                  const marginInfo = getProfitMarginInfo(p);
                  return (
                    <tr
                      key={p.id}
                      data-index={rowIdx}
                      className={`hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors group ${
                        selectedIds.has(p.id) ? 'bg-indigo-50/40 dark:bg-indigo-950/20' : ''
                      }`}
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          aria-label={`تحديد ${p.name}`}
                          checked={selectedIds.has(p.id)}
                          onChange={() => toggleSelectRow(p.id)}
                          className="w-4 h-4 accent-indigo-600 rounded cursor-pointer"
                        />
                      </td>
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          {p.imageUrl && failedImages[String(p.id)] !== p.imageUrl ? (
                            <img
                              src={getAssetUrl(p.imageUrl)}
                              alt={p.name}
                              loading="lazy"
                              decoding="async"
                              onError={() =>
                                setFailedImages(prev => ({
                                  ...prev,
                                  [String(p.id)]: p.imageUrl || '',
                                }))
                              }
                              className="w-10 h-10 rounded-lg object-contain p-0.5 bg-white dark:bg-slate-800 shadow-sm border border-slate-200 dark:border-slate-700"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 flex items-center justify-center text-indigo-500 dark:text-indigo-400 font-bold border border-indigo-100 dark:border-indigo-900/60">
                              {p.name.substring(0, 2)}
                            </div>
                          )}
                          <div>
                            <p className="font-bold text-slate-800 dark:text-slate-100">{p.name}</p>
                            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                              <span>{p.category}</span>
                              <span className="w-1 h-1 rounded-full bg-slate-300 dark:bg-slate-600"></span>
                              <span>
                                الكرتون: {p.unitsPerPack || 1}{' '}
                                {p.unitType === 'weight' ||
                                p.unitType === 'kilo' ||
                                p.unitType === 'kg'
                                  ? 'كغ'
                                  : p.unitType === 'liter' || p.unitType === 'l'
                                    ? 'لتر'
                                    : 'حبة'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4 text-slate-600 dark:text-slate-300 font-mono text-sm">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={
                              barcodeIssue
                                ? 'text-amber-700 dark:text-amber-400 font-bold'
                                : undefined
                            }
                            title={
                              barcodeIssue === 'url'
                                ? 'باركود رابط URL تالف'
                                : barcodeIssue === 'short'
                                  ? 'كود داخلي قصير (ليس EAN-13)'
                                  : undefined
                            }
                          >
                            {p.barcode || '—'}
                          </span>
                          {extraBarcodesCount > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded-md bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800 text-[10px] font-bold"
                              title={`يحتوي على ${extraBarcodesCount} باركود إضافي مدمج`}
                            >
                              +{extraBarcodesCount}
                            </span>
                          )}
                          {barcodeIssue === 'url' && (
                            <span className="px-1.5 py-0.5 rounded-md bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                              تالف
                            </span>
                          )}
                          {barcodeIssue === 'short' && (
                            <span className="px-1.5 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 text-[10px] font-bold">
                              قصير
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="p-4 text-center">{renderStockCell(p, 'shopStock')}</td>
                      {showWarehouseCols && (
                        <td className="p-4 text-center">{renderStockCell(p, 'warehouseStock')}</td>
                      )}
                      <td className="p-4 text-center font-bold">
                        {(() => {
                          const total =
                            (Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0);
                          if (total < 0 || hasNegativeStock(p)) {
                            return (
                              <span
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-black border border-amber-300 dark:border-amber-700"
                                dir="ltr"
                              >
                                {total} (سالب)
                              </span>
                            );
                          }
                          if (total <= 0) {
                            return (
                              <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-black border border-slate-200 dark:border-slate-700">
                                0 (منعدم)
                              </span>
                            );
                          }
                          return (
                            <span className="text-slate-700 dark:text-slate-200">{total}</span>
                          );
                        })()}
                      </td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'buyPrice')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'wholesalePrice')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'sellPrice')}</td>
                      <td className="p-4 text-center">
                        {marginInfo.marginPct === null ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : (
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-bold font-mono ${
                              marginInfo.marginPct <= 0
                                ? 'bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 border border-rose-300 dark:border-rose-700'
                                : marginInfo.marginPct < 5
                                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700'
                                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                            }`}
                            dir="ltr"
                            title={`صافي الربح للوحدة: ${Math.round(marginInfo.profitDzd)} دج`}
                          >
                            {marginInfo.marginPct.toFixed(0)}%
                          </span>
                        )}
                      </td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-1 opacity-80 hover:opacity-100 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => onEditProduct(p.id)}
                            className="p-1.5 text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg flex items-center gap-1"
                            title="تعديل"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          {hasNegativeStock(p) && (
                            <button
                              type="button"
                              onClick={() =>
                                openPurchaseInvoiceForNegativeStock([p], 'product-list')
                              }
                              className="px-2 py-1 text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 hover:bg-amber-200 dark:hover:bg-amber-900/60 border border-amber-300 dark:border-amber-700 rounded-lg whitespace-nowrap"
                              title="تغطية العجز بفاتورة شراء"
                            >
                              تغطية بفاتورة شراء
                            </button>
                          )}
                          {onPrintLabel && (
                            <button
                              onClick={() => onPrintLabel(p)}
                              className="p-1.5 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg flex items-center gap-1"
                              title="طباعة ملصق الرف (Étiquette)"
                              aria-label={`طباعة ملصق ${p.name}`}
                            >
                              <Tag className="w-4 h-4" />
                            </button>
                          )}
                          <div className="relative">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(openMenuId === p.id ? null : p.id);
                              }}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                              title="المزيد من الإجراءات"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            {openMenuId === p.id && (
                              <div
                                className={`absolute w-40 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-100 dark:border-slate-700 py-1 z-[9999] ${
                                  rowIdx >= paginatedProducts.length - 2
                                    ? 'bottom-full mb-1 left-1/2 -translate-x-1/2'
                                    : 'top-full mt-1 left-1/2 -translate-x-1/2'
                                }`}
                              >
                                {onPrintLabel && (
                                  <button
                                    onClick={e => {
                                      e.stopPropagation();
                                      onPrintLabel(p);
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                  >
                                    <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />{' '}
                                    طباعة ملصق الرف
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setAdjustingProduct(p);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <ClipboardList className="w-4 h-4 text-orange-500" /> تسوية
                                  المخزون
                                </button>
                                {(p.unitsPerPack || 0) > 1 && (
                                  <button
                                    onClick={e => {
                                      e.stopPropagation();
                                      handleUnpack(p.id);
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                  >
                                    <Box className="w-4 h-4 text-blue-500" /> تفكيك كرتون
                                  </button>
                                )}
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    onAddBatch(p.id);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <Layers className="w-4 h-4 text-emerald-500" /> إضافة دفعة
                                </button>
                                <div className="my-1 border-t border-slate-100 dark:border-slate-800"></div>
                                <button
                                  type="button"
                                  disabled={deletingIds.has(p.id)}
                                  onClick={e => {
                                    handleDelete(e, p.id);
                                    setOpenMenuId(null);
                                  }}
                                  className={`w-full text-right px-4 py-2 text-sm flex items-center gap-2 ${deletingIds.has(p.id) ? 'text-slate-400' : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'}`}
                                >
                                  <Trash2 className="w-4 h-4" /> حذف المنتج
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {tablePaddingBottom > 0 && (
                  <tr aria-hidden="true">
                    <td
                      colSpan={showWarehouseCols ? 11 : 10}
                      style={{ height: `${tablePaddingBottom}px`, padding: 0, border: 0 }}
                    />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div ref={gridScrollRef} className="p-4 max-h-[72vh] overflow-y-auto custom-scrollbar">
            {gridPaddingTop > 0 && (
              <div aria-hidden="true" style={{ height: `${gridPaddingTop}px` }} />
            )}
            <div className="space-y-4">
              {renderedGridRowIndices.map(gridRowIdx => {
                const startIdx = gridRowIdx * gridColumnCount;
                const rowCards = paginatedProducts.slice(startIdx, startIdx + gridColumnCount);
                return (
                  <div
                    key={gridRowIdx}
                    data-grid-row={gridRowIdx}
                    className="grid gap-4"
                    style={{ gridTemplateColumns: `repeat(${gridColumnCount}, minmax(0, 1fr))` }}
                  >
                    {rowCards.map((p: Product) => (
                      <div
                        key={p.id}
                        data-testid={`product-grid-card-${p.id}`}
                        className="bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded-2xl p-4 hover:shadow-xl transition-all hover:-translate-y-1 group"
                      >
                        <div className="aspect-square rounded-xl bg-white dark:bg-slate-900 mb-4 overflow-hidden relative border border-slate-100 dark:border-slate-700">
                          {p.imageUrl && failedImages[String(p.id)] !== p.imageUrl ? (
                            <img
                              src={getAssetUrl(p.imageUrl)}
                              alt={p.name}
                              loading="lazy"
                              decoding="async"
                              onError={() =>
                                setFailedImages(prev => ({
                                  ...prev,
                                  [String(p.id)]: p.imageUrl || '',
                                }))
                              }
                              className="w-full h-full object-contain p-2"
                            />
                          ) : (
                            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 dark:text-slate-500">
                              <Box className="w-10 h-10 mb-2 opacity-20" />
                              <span className="text-sm font-medium">بدون صورة</span>
                            </div>
                          )}
                          <div className="absolute top-2 right-2 flex flex-col gap-1">
                            <span className="px-2 py-1 bg-white/90 dark:bg-slate-900/90 backdrop-blur text-indigo-700 dark:text-indigo-300 text-xs font-bold rounded-lg shadow-sm border border-indigo-100 dark:border-indigo-900/60">
                              {Number(p.sellPrice || 0).toLocaleString('en-US')}دج
                            </span>
                          </div>
                          {hasNegativeStock(p) ? (
                            <div className="absolute top-2 left-2 px-2 py-1 bg-amber-600/95 backdrop-blur text-white text-[10px] font-bold rounded-lg shadow-sm">
                              مخزون بالسالب (
                              {(Number(p.shopStock) || 0) + (Number(p.warehouseStock) || 0)})
                            </div>
                          ) : p.status === 'out' ||
                            (p.shopStock || 0) + (p.warehouseStock || 0) <= 0 ? (
                            <div className="absolute top-2 left-2 px-2 py-1 bg-slate-900/90 backdrop-blur text-white text-[10px] font-bold rounded-lg shadow-sm">
                              منعدم الرصيد
                            </div>
                          ) : p.status === 'low' || isLowStock(p) ? (
                            <div className="absolute top-2 left-2 px-2 py-1 bg-rose-500/90 backdrop-blur text-white text-[10px] font-bold rounded-lg shadow-sm">
                              مخزون منخفض
                            </div>
                          ) : null}
                        </div>

                        <h3
                          className="font-bold text-slate-800 dark:text-slate-100 text-sm mb-1 line-clamp-1"
                          title={p.name}
                        >
                          {p.name}
                        </h3>
                        <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">
                          {p.category}
                        </p>

                        <div className="grid grid-cols-3 gap-1 text-xs mb-4 p-2 bg-slate-50 dark:bg-slate-900/70 rounded-lg text-center">
                          <div>
                            <p className="text-slate-500 dark:text-slate-400 mb-0.5">المحل</p>
                            <p
                              className={`font-bold ${p.shopStock <= getProductThreshold(p) ? 'text-rose-600 dark:text-rose-400' : 'text-slate-800 dark:text-slate-100'}`}
                            >
                              {p.shopStock}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500 dark:text-slate-400 mb-0.5">المستودع</p>
                            <p className="font-bold text-slate-800 dark:text-slate-100">
                              {p.warehouseStock ?? 0}
                            </p>
                          </div>
                          <div>
                            <p className="text-slate-500 dark:text-slate-400 mb-0.5">الإجمالي</p>
                            <p className="font-bold text-indigo-700 dark:text-indigo-400">
                              {(p.shopStock || 0) + (p.warehouseStock || 0)}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100 dark:border-slate-700">
                          <button
                            onClick={() => onEditProduct(p.id)}
                            className="flex-1 py-1.5 flex items-center justify-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 rounded-lg transition-colors"
                          >
                            <Edit className="w-3 h-3" /> تعديل
                          </button>
                          {hasNegativeStock(p) && (
                            <button
                              type="button"
                              onClick={() =>
                                openPurchaseInvoiceForNegativeStock([p], 'product-list-grid')
                              }
                              className="px-2 py-1.5 text-[11px] font-bold bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 hover:bg-amber-200 border border-amber-300 dark:border-amber-700 rounded-lg whitespace-nowrap"
                            >
                              تغطية بفاتورة شراء
                            </button>
                          )}
                          {onPrintLabel && (
                            <button
                              onClick={() => onPrintLabel(p)}
                              className="px-2 py-1.5 flex items-center justify-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 rounded-lg transition-colors"
                              title="طباعة ملصق الرف"
                              aria-label={`طباعة ملصق ${p.name}`}
                            >
                              <Tag className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <div className="relative">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(openMenuId === p.id ? null : p.id);
                              }}
                              className="p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-lg transition-colors"
                              title="المزيد من الإجراءات"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            {openMenuId === p.id && (
                              <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 w-40 bg-white dark:bg-slate-900 rounded-xl shadow-lg border border-slate-100 dark:border-slate-700 py-1 z-[9999]">
                                {onPrintLabel && (
                                  <button
                                    onClick={e => {
                                      e.stopPropagation();
                                      onPrintLabel(p);
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                  >
                                    <Tag className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />{' '}
                                    طباعة ملصق الرف
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setAdjustingProduct(p);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <ClipboardList className="w-4 h-4 text-orange-500" /> تسوية
                                  المخزون
                                </button>
                                {(p.unitsPerPack || 0) > 1 && (
                                  <button
                                    onClick={e => {
                                      e.stopPropagation();
                                      handleUnpack(p.id);
                                      setOpenMenuId(null);
                                    }}
                                    className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                  >
                                    <Box className="w-4 h-4 text-blue-500" /> تفكيك كرتون
                                  </button>
                                )}
                                <button
                                  onClick={e => {
                                    e.stopPropagation();
                                    onAddBatch(p.id);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center gap-2"
                                >
                                  <Layers className="w-4 h-4 text-emerald-500" /> إضافة دفعة
                                </button>
                                <div className="my-1 border-t border-slate-100 dark:border-slate-800"></div>
                                <button
                                  type="button"
                                  disabled={deletingIds.has(p.id)}
                                  onClick={e => {
                                    handleDelete(e, p.id);
                                    setOpenMenuId(null);
                                  }}
                                  className={`w-full text-right px-4 py-2 text-sm flex items-center gap-2 ${deletingIds.has(p.id) ? 'text-slate-400' : 'text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40'}`}
                                >
                                  <Trash2 className="w-4 h-4" /> حذف المنتج
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
            {gridPaddingBottom > 0 && (
              <div aria-hidden="true" style={{ height: `${gridPaddingBottom}px` }} />
            )}
          </div>
        )}

        {/* Empty State */}
        {filteredProducts.length === 0 && (
          <div className="p-12 text-center flex flex-col items-center justify-center bg-white dark:bg-slate-900 border-b border-slate-100 dark:border-slate-800">
            <div className="w-16 h-16 bg-slate-50 dark:bg-slate-800 rounded-full flex items-center justify-center mb-4">
              <Search className="w-8 h-8 text-slate-300 dark:text-slate-600" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 dark:text-slate-100 mb-2">
              لا توجد نتائج
            </h3>
            <p className="text-slate-500 dark:text-slate-400 max-w-sm mx-auto mb-6">
              لم نتمكن من العثور على أي منتجات مطابقة لبحثك &quot;{search}&quot;. جرب استخدام كلمات
              مختلفة أو التحقق من التصنيف.
            </p>
            {search && (
              <button
                onClick={() => setSearch('')}
                className="px-4 py-2 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-600 dark:text-indigo-400 font-medium rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition-colors"
              >
                مسح البحث
              </button>
            )}
          </div>
        )}

        {/* Pagination */}
        <div className="p-4 border-t border-slate-100 dark:border-slate-800 flex flex-col sm:flex-row items-center justify-between gap-4 bg-slate-50 dark:bg-slate-800/50">
          <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            <span>عرض:</span>
            <select
              value={itemsPerPage}
              onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                setItemsPerPage(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg text-sm text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              aria-label="عدد المنتجات في الصفحة"
            >
              <option value={50}>50</option>
              <option value={100}>100</option>
              <option value={200}>200</option>
              <option value={500}>500</option>
              <option value={0}>الكل (تمرير سريع)</option>
            </select>
            <span className="text-xs text-slate-400 dark:text-slate-500">
              (إجمالي الأصناف: {filteredProducts.length})
            </span>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <button
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((prev: number) => prev - 1)}
                className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                السابق
              </button>
              <span className="text-sm text-slate-600 dark:text-slate-300 font-medium">
                صفحة {currentPage} من {totalPages}
              </span>
              <button
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((prev: number) => prev + 1)}
                className="px-3 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                التالي
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      {adjustingProduct && (
        <StockAdjustmentModal
          key={adjustingProduct.id}
          isOpen={true}
          product={adjustingProduct}
          onClose={() => setAdjustingProduct(null)}
          onSuccess={() => setAdjustingProduct(null)}
        />
      )}

      <BarcodeScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScan={barcode => {
          posSounds.playAdd();
          setSearch(barcode);
          setCurrentPage(1);
        }}
      />
    </div>
  );
}
