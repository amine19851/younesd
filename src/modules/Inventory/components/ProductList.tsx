import React, { useState, useMemo } from 'react';
import {
  Search,
  Filter,
  Edit,
  Trash2,
  LayoutGrid,
  List as ListIcon,
  Box,
  Layers,
  Plus,
  X,
  ClipboardList,
  MoreVertical,
  Package,
  AlertTriangle,
  Barcode,
  CircleDollarSign,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';
import { getAssetUrl } from '../../../api/client';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { StockAdjustmentModal } from './StockAdjustmentModal';
import { warehouseEnabled } from '../../../shared/config/features';
import type { Product } from '../../../shared/types';
import { useConfirmDialog } from '../../../shared/components/modals/ConfirmDialogProvider';

interface ProductListProps {
  onEditProduct: (id: string | number) => void;
  onDeleteProduct: (id: string | number) => void;
  onAddBatch: (id: string | number) => void;
  onAddProduct: () => void;
}

export function ProductList({
  onEditProduct,
  onDeleteProduct,
  onAddBatch,
  onAddProduct,
}: ProductListProps) {
  const { products, lang, saveCellEdit, handleUnpack } = useInventory();

  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('الكل');

  // Use global barcode scanner to auto-fill the search box in inventory
  useBarcodeScanner((barcode: string) => {
    setSearch(barcode);
  });

  // Inline Spreadsheet Editing State
  const [editingCell, setEditingCell] = useState<{ id: string | number; field: string } | null>(
    null
  );
  const [editValue, setEditValue] = useState<string>('');

  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);

  const [deletingIds, setDeletingIds] = useState<Set<string | number>>(new Set());
  const [openMenuId, setOpenMenuId] = useState<string | number | null>(null);

  const stats = useMemo(() => {
    let total = 0;
    let lowStock = 0;
    let noBarcode = 0;
    let valueCents = 0;

    const stockBasis = (p: Product) => {
      const shop = p.shopStock || 0;
      const warehouse = p.warehouseStock || 0;
      return warehouseEnabled ? shop + warehouse : shop;
    };

    products.forEach((p: Product) => {
      total++;

      const stock = stockBasis(p);

      // Use explicit minStock, fallback to 5 as seen in UI conditionally
      const minStockThreshold = p.minStock ?? 5;
      if (stock <= minStockThreshold) {
        lowStock++;
      }

      if (!p.barcode || p.barcode.trim() === '') {
        noBarcode++;
      }

      const cost = p.buyPrice || 0;
      // Integer math for money
      valueCents += Math.round(cost * 100) * stock;
    });

    return { total, lowStock, noBarcode, valueCents };
  }, [products]);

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
  const itemsPerPage = 50;

  const categories = ['الكل', 'مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات'];

  const normalize = (str?: unknown): string => {
    if (!str) return '';
    return String(str)
      .toLowerCase()
      .trim()
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[\u064B-\u0652]/g, '');
  };

  const filteredProducts = useMemo(() => {
    const q = normalize(search);

    const results = products.filter((item: Product) => {
      const matchesCategory = filterCategory === 'الكل' || item.category === filterCategory;
      if (!matchesCategory) return false;
      if (!q) return true;

      const normName = normalize(item.name);
      const normBarcode = normalize(item.barcode);
      const normWholesale = normalize(item.wholesaleBarcode);
      const normCat = normalize(item.category);

      const meta =
        item.metadata && typeof item.metadata === 'object' && !Array.isArray(item.metadata)
          ? (item.metadata as Record<string, unknown>)
          : {};

      const addBarcodes = Array.isArray(meta.additionalBarcodes)
        ? meta.additionalBarcodes.map(normalize)
        : [];

      return (
        normName.includes(q) ||
        normBarcode.includes(q) ||
        normWholesale.includes(q) ||
        addBarcodes.some(b => b.includes(q)) ||
        normCat.includes(q)
      );
    });

    if (q) {
      results.sort((a, b) => {
        const normNameA = normalize(a.name);
        const normBarcodeA = normalize(a.barcode);
        const normNameB = normalize(b.name);
        const normBarcodeB = normalize(b.barcode);

        const scoreA =
          normBarcodeA === q ? 100 : normNameA.startsWith(q) ? 50 : normNameA.includes(q) ? 10 : 0;
        const scoreB =
          normBarcodeB === q ? 100 : normNameB.startsWith(q) ? 50 : normNameB.includes(q) ? 10 : 0;

        return scoreB - scoreA;
      });
    }

    return results;
  }, [products, search, filterCategory]);

  const confirm = useConfirmDialog();

  const handleDelete = async (e: React.MouseEvent, id: string | number) => {
    e.stopPropagation();
    const confirmed = await confirm({
      title: lang === 'ar' ? 'تأكيد الحذف' : 'Confirmer la suppression',
      message:
        lang === 'ar'
          ? 'هل أنت متأكد من حذف هذا المنتج؟'
          : 'Êtes-vous sûr de vouloir supprimer ce produit ?',
      confirmLabel: lang === 'ar' ? 'حذف' : 'Supprimer',
      cancelLabel: lang === 'ar' ? 'إلغاء' : 'Annuler',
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

  const totalPages = Math.ceil(filteredProducts.length / itemsPerPage);
  const paginatedProducts = filteredProducts.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  const handleSpreadsheetKeyDown = (e: React.KeyboardEvent, id: string | number, field: string) => {
    if (e.key === 'Enter') {
      saveCellEdit(id, field, editValue);
      setEditingCell(null);
    } else if (e.key === 'Escape') {
      setEditingCell(null);
    }
  };

  const renderStockCell = (p: Product, field: 'shopStock' | 'warehouseStock') => {
    return (
      <div
        onClick={() => setAdjustingProduct(p)}
        className={`cursor-pointer px-2 py-1 rounded font-bold hover:bg-slate-100 ${p[field] <= (field === 'shopStock' ? 5 : p.minStock) ? 'text-rose-600' : 'text-slate-800'}`}
        title="تسوية الجرد"
      >
        {p[field]}
      </div>
    );
  };

  const renderPriceCell = (p: Product, field: 'buyPrice' | 'sellPrice' | 'wholesalePrice') => {
    const isEditing = editingCell?.id === p.id && editingCell?.field === field;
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
            saveCellEdit(p.id, field, editValue);
            setEditingCell(null);
          }}
          autoFocus
          className="w-24 px-2 py-1 border-2 border-emerald-500 rounded text-center outline-none"
        />
      );
    }
    return (
      <div
        onClick={() => {
          setEditingCell({ id: p.id, field });
          setEditValue(String(p[field] ?? ''));
        }}
        className="cursor-text px-2 py-1 rounded font-bold hover:bg-slate-100 text-slate-700"
      >
        {(p[field] ?? 0).toLocaleString('en-US')}
      </div>
    );
  };

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-white p-4 rounded-xl shadow-sm border border-slate-100">
        <div className="flex flex-1 items-center gap-4 w-full">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
            <input
              type="text"
              placeholder={
                lang === 'ar'
                  ? 'البحث بالاسم، الباركود، التصنيف...'
                  : 'Rechercher par nom, code-barres...'
              }
              className="w-full pl-10 pr-10 py-2.5 bg-slate-50 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-800 placeholder-slate-400 transition-all"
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
                className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1 rounded-md hover:bg-slate-200 transition-colors"
                title="مسح البحث"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="relative">
            <Filter className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <select
              className="pl-4 pr-10 py-2.5 bg-slate-50 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-700 font-medium appearance-none cursor-pointer"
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
            <div className="text-sm font-medium text-slate-600 bg-indigo-50 px-3 py-2 rounded-xl border border-indigo-100 whitespace-nowrap">
              {filteredProducts.length} نتيجة
            </div>
          )}
        </div>

        <div className="flex items-center gap-3 w-full lg:w-auto">
          <button
            onClick={onAddProduct}
            className="flex-1 lg:flex-none flex items-center justify-center gap-2 px-6 py-2 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-all active:scale-95"
          >
            <Plus className="w-5 h-5" />
            <span className="font-bold">إضافة منتج</span>
          </button>
        </div>

        <div className="flex items-center gap-2 bg-slate-100 p-1 rounded-lg">
          <button
            onClick={() => setViewMode('table')}
            className={`p-2 rounded-md flex items-center gap-2 transition-colors ${viewMode === 'table' ? 'bg-white shadow-sm text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
          >
            <ListIcon className="w-5 h-5" />
          </button>
          <button
            onClick={() => setViewMode('grid')}
            className={`p-2 rounded-md flex items-center gap-2 transition-colors ${viewMode === 'grid' ? 'bg-white shadow-sm text-indigo-600' : 'text-slate-500 hover:text-slate-700'}`}
          >
            <LayoutGrid className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 flex items-center gap-4">
          <div className="w-12 h-12 bg-indigo-50 text-indigo-600 rounded-xl flex items-center justify-center shrink-0">
            <Package className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-slate-500 font-medium truncate">إجمالي المنتجات</p>
            <p className="text-xl font-bold text-slate-800 truncate">
              {stats.total.toLocaleString('en-US')}
            </p>
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 flex items-center gap-4">
          <div className="w-12 h-12 bg-amber-50 text-amber-600 rounded-xl flex items-center justify-center shrink-0">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-slate-500 font-medium truncate">ناقص المخزون</p>
            <p className="text-xl font-bold text-slate-800 truncate">
              {stats.lowStock.toLocaleString('en-US')}
            </p>
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 flex items-center gap-4">
          <div className="w-12 h-12 bg-slate-50 text-slate-600 rounded-xl flex items-center justify-center shrink-0">
            <Barcode className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-slate-500 font-medium truncate">بدون باركود</p>
            <p className="text-xl font-bold text-slate-800 truncate">
              {stats.noBarcode.toLocaleString('en-US')}
            </p>
          </div>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-100 flex items-center gap-4">
          <div className="w-12 h-12 bg-emerald-50 text-emerald-600 rounded-xl flex items-center justify-center shrink-0">
            <CircleDollarSign className="w-6 h-6" />
          </div>
          <div className="min-w-0">
            <p className="text-sm text-slate-500 font-medium truncate">قيمة المخزون</p>
            <p className="text-xl font-bold text-slate-800 truncate">
              {(stats.valueCents / 100).toLocaleString('en-US', {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}{' '}
              دج
            </p>
          </div>
        </div>
      </div>

      {/* Content */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-100 overflow-hidden">
        {viewMode === 'table' ? (
          <div className="overflow-x-auto">
            <table className="w-full text-right whitespace-nowrap">
              <thead className="bg-slate-50 border-b border-slate-200">
                <tr>
                  <th className="p-4 text-slate-500 font-semibold text-sm">المنتج</th>
                  <th className="p-4 text-slate-500 font-semibold text-sm">الباركود</th>
                  <th className="p-4 text-slate-500 font-semibold text-sm text-center">المحل</th>
                  <th className="p-4 text-slate-500 font-semibold text-sm text-center">
                    الشراء (دج)
                  </th>
                  <th className="p-4 text-slate-500 font-semibold text-sm text-center">
                    البيع (دج)
                  </th>
                  <th className="p-4 text-slate-500 font-semibold text-sm text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                <AnimatePresence>
                  {paginatedProducts.map((p: Product) => (
                    <motion.tr
                      key={p.id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className="hover:bg-slate-50/80 transition-colors group"
                    >
                      <td className="p-4">
                        <div className="flex items-center gap-3">
                          {p.imageUrl ? (
                            <img
                              src={getAssetUrl(p.imageUrl)}
                              alt={p.name}
                              className="w-10 h-10 rounded-lg object-contain p-0.5 bg-white shadow-sm border border-slate-200"
                            />
                          ) : (
                            <div className="w-10 h-10 rounded-lg bg-indigo-50 flex items-center justify-center text-indigo-500 font-bold border border-indigo-100">
                              {p.name.substring(0, 2)}
                            </div>
                          )}
                          <div>
                            <p className="font-bold text-slate-800">{p.name}</p>
                            <div className="flex items-center gap-2 text-xs text-slate-500">
                              <span>{p.category}</span>
                              <span className="w-1 h-1 rounded-full bg-slate-300"></span>
                              <span>
                                الكرتون: {p.unitsPerPack || 1}{' '}
                                {p.unitType === 'weight' ? 'كغ' : 'حبة'}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-4 text-slate-600 font-mono text-sm">{p.barcode}</td>
                      <td className="p-4 text-center">{renderStockCell(p, 'shopStock')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'buyPrice')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'sellPrice')}</td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            onClick={() => onEditProduct(p.id)}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg flex items-center gap-1"
                            title="تعديل"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <div className="relative">
                            <button
                              onClick={e => {
                                e.stopPropagation();
                                setOpenMenuId(openMenuId === p.id ? null : p.id);
                              }}
                              className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg"
                              title="المزيد من الإجراءات"
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                            {openMenuId === p.id && (
                              <div className="absolute left-1/2 -translate-x-1/2 top-full mt-1 w-40 bg-white rounded-xl shadow-lg border border-slate-100 py-1 z-[9999]">
                                <button
                                  type="button"
                                  onClick={e => {
                                    e.stopPropagation();
                                    setAdjustingProduct(p);
                                    setOpenMenuId(null);
                                  }}
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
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
                                    className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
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
                                  className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                                >
                                  <Layers className="w-4 h-4 text-emerald-500" /> إضافة دفعة
                                </button>
                                <div className="my-1 border-t border-slate-100"></div>
                                <button
                                  type="button"
                                  disabled={deletingIds.has(p.id)}
                                  onClick={e => {
                                    handleDelete(e, p.id);
                                    setOpenMenuId(null);
                                  }}
                                  className={`w-full text-right px-4 py-2 text-sm flex items-center gap-2 ${deletingIds.has(p.id) ? 'text-slate-400' : 'text-rose-600 hover:bg-rose-50'}`}
                                >
                                  <Trash2 className="w-4 h-4" /> حذف المنتج
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                    </motion.tr>
                  ))}
                </AnimatePresence>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-4">
            {paginatedProducts.map((p: Product) => (
              <motion.div
                key={p.id}
                layoutId={`card-${p.id}`}
                className="bg-white border border-slate-200 rounded-2xl p-4 hover:shadow-xl transition-all hover:-translate-y-1 group"
              >
                <div className="aspect-square rounded-xl bg-white mb-4 overflow-hidden relative border border-slate-100">
                  {p.imageUrl ? (
                    <img
                      src={getAssetUrl(p.imageUrl)}
                      alt={p.name}
                      className="w-full h-full object-contain p-2"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center text-slate-400">
                      <Box className="w-10 h-10 mb-2 opacity-20" />
                      <span className="text-sm font-medium">
                        {lang === 'ar' ? 'بدون صورة' : 'Sans image'}
                      </span>
                    </div>
                  )}
                  <div className="absolute top-2 right-2 flex flex-col gap-1">
                    <span className="px-2 py-1 bg-white/90 backdrop-blur text-indigo-700 text-xs font-bold rounded-lg shadow-sm border border-indigo-100">
                      {p.sellPrice.toLocaleString('en-US')} دج
                    </span>
                  </div>
                  {p.status === 'low' && (
                    <div className="absolute top-2 left-2 px-2 py-1 bg-rose-500/90 backdrop-blur text-white text-[10px] font-bold rounded-lg shadow-sm">
                      مخزون منخفض
                    </div>
                  )}
                </div>

                <h3 className="font-bold text-slate-800 text-sm mb-1 line-clamp-1" title={p.name}>
                  {p.name}
                </h3>
                <p className="text-xs text-slate-500 mb-3">{p.category}</p>

                <div className="flex items-center justify-between text-xs mb-4 p-2 bg-slate-50 rounded-lg">
                  <div className="text-center flex-1">
                    <p className="text-slate-500 mb-0.5">المحل</p>
                    <p
                      className={`font-bold ${p.shopStock <= 5 ? 'text-rose-600' : 'text-slate-800'}`}
                    >
                      {p.shopStock}
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <button
                    onClick={() => onEditProduct(p.id)}
                    className="flex-1 py-1.5 flex items-center justify-center gap-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                  >
                    <Edit className="w-3 h-3" /> {lang === 'ar' ? 'تعديل' : 'Modifier'}
                  </button>
                  <div className="relative">
                    <button
                      onClick={e => {
                        e.stopPropagation();
                        setOpenMenuId(openMenuId === p.id ? null : p.id);
                      }}
                      className="p-1.5 text-slate-500 hover:bg-slate-100 rounded-lg transition-colors"
                      title="المزيد من الإجراءات"
                    >
                      <MoreVertical className="w-4 h-4" />
                    </button>
                    {openMenuId === p.id && (
                      <div className="absolute left-1/2 -translate-x-1/2 bottom-full mb-1 w-40 bg-white rounded-xl shadow-lg border border-slate-100 py-1 z-[9999]">
                        <button
                          type="button"
                          onClick={e => {
                            e.stopPropagation();
                            setAdjustingProduct(p);
                            setOpenMenuId(null);
                          }}
                          className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                        >
                          <ClipboardList className="w-4 h-4 text-orange-500" /> تسوية المخزون
                        </button>
                        {(p.unitsPerPack || 0) > 1 && (
                          <button
                            onClick={e => {
                              e.stopPropagation();
                              handleUnpack(p.id);
                              setOpenMenuId(null);
                            }}
                            className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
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
                          className="w-full text-right px-4 py-2 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                        >
                          <Layers className="w-4 h-4 text-emerald-500" /> إضافة دفعة
                        </button>
                        <div className="my-1 border-t border-slate-100"></div>
                        <button
                          type="button"
                          disabled={deletingIds.has(p.id)}
                          onClick={e => {
                            handleDelete(e, p.id);
                            setOpenMenuId(null);
                          }}
                          className={`w-full text-right px-4 py-2 text-sm flex items-center gap-2 ${deletingIds.has(p.id) ? 'text-slate-400' : 'text-rose-600 hover:bg-rose-50'}`}
                        >
                          <Trash2 className="w-4 h-4" /> حذف المنتج
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Empty State */}
        {filteredProducts.length === 0 && (
          <div className="p-12 text-center flex flex-col items-center justify-center bg-white border-b border-slate-100">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-4">
              <Search className="w-8 h-8 text-slate-300" />
            </div>
            <h3 className="text-lg font-bold text-slate-800 mb-2">لا توجد نتائج</h3>
            <p className="text-slate-500 max-w-sm mx-auto mb-6">
              لم نتمكن من العثور على أي منتجات مطابقة لبحثك "{search}". جرب استخدام كلمات مختلفة أو
              التحقق من التصنيف.
            </p>
            {search && (
              <button
                onClick={() => setSearch('')}
                className="px-4 py-2 bg-indigo-50 text-indigo-600 font-medium rounded-xl hover:bg-indigo-100 transition-colors"
              >
                مسح البحث
              </button>
            )}
            {!search && (
              <button
                onClick={onAddProduct}
                className="mt-4 px-6 py-2 bg-slate-900 text-white rounded-xl hover:bg-slate-800 transition-all active:scale-95 flex items-center gap-2"
              >
                <Plus className="w-5 h-5" />
                <span className="font-bold">إضافة منتج جديد</span>
              </button>
            )}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="p-4 border-t border-slate-100 flex items-center justify-center gap-2 bg-slate-50">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((prev: number) => prev - 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              السابق
            </button>
            <span className="text-sm text-slate-600 font-medium">
              صفحة {currentPage} من {totalPages}
            </span>
            <button
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((prev: number) => prev + 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              التالي
            </button>
          </div>
        )}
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
    </div>
  );
}
