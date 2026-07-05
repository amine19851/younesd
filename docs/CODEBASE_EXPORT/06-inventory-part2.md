

===== FILE: src/modules/Inventory/components/ProductList.tsx (412 lines) =====
```typescript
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
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useInventory } from '../hooks/useInventory';
import { getAssetUrl } from '../../../api/client';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import type { Product } from '../../../shared/types';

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
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { products, lang, saveCellEdit, handlePack, handleUnpack } = useInventory();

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

  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 50;

  const categories = ['الكل', 'مواد أساسية', 'ألبان', 'مشروبات', 'قهوة وشاي', 'حلويات', 'منظفات'];

  const filteredProducts = useMemo(() => {
    return products.filter(item => {
      const matchesSearch = item.name.includes(search) || item.barcode.includes(search);
      const matchesCategory = filterCategory === 'الكل' || item.category === filterCategory;
      return matchesSearch && matchesCategory;
    });
  }, [products, search, filterCategory]);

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
    const isEditing = editingCell?.id === p.id && editingCell?.field === field;
    if (isEditing) {
      return (
        <input
          type="number"
          value={editValue}
          onChange={e => setEditValue(e.target.value)}
          onKeyDown={e => handleSpreadsheetKeyDown(e, p.id, field)}
          onBlur={() => {
            saveCellEdit(p.id, field, editValue);
            setEditingCell(null);
          }}
          autoFocus
          className="w-20 px-2 py-1 border-2 border-indigo-500 rounded text-center outline-none"
        />
      );
    }
    return (
      <div
        onClick={() => {
          setEditingCell({ id: p.id, field });
          setEditValue(p[field].toString());
        }}
        className={`cursor-text px-2 py-1 rounded font-bold hover:bg-slate-100 ${p[field] <= (field === 'shopStock' ? 5 : p.minStock) ? 'text-rose-600' : 'text-slate-800'}`}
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
          onChange={e => setEditValue(e.target.value)}
          onKeyDown={e => handleSpreadsheetKeyDown(e, p.id, field)}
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
                  ? 'البحث بالاسم أو الباركود...'
                  : 'Rechercher par nom ou code-barres...'
              }
              className="w-full pl-4 pr-10 py-2.5 bg-slate-50 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-800 placeholder-slate-400 transition-all"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="relative">
            <Filter className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4" />
            <select
              className="pl-4 pr-10 py-2.5 bg-slate-50 border-none rounded-xl focus:ring-2 focus:ring-indigo-500 text-slate-700 font-medium appearance-none cursor-pointer"
              value={filterCategory}
              onChange={e => {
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
                  <th className="p-4 text-slate-500 font-semibold text-sm text-center">المخزن</th>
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
                  {paginatedProducts.map(p => (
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
                      <td className="p-4 text-center">{renderStockCell(p, 'warehouseStock')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'buyPrice')}</td>
                      <td className="p-4 text-center">{renderPriceCell(p, 'sellPrice')}</td>
                      <td className="p-4 text-center">
                        <div className="flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                          {(p.unitsPerPack || 0) > 1 && (
                            <button
                              onClick={() => handleUnpack(p.id)}
                              className="p-1.5 text-blue-600 hover:bg-blue-50 rounded-lg"
                              title="تفكيك كرتون للمحل"
                            >
                              <Box className="w-4 h-4" />
                            </button>
                          )}
                          <button
                            onClick={() => onAddBatch(p.id)}
                            className="p-1.5 text-emerald-600 hover:bg-emerald-50 rounded-lg"
                            title="إضافة دفعة"
                          >
                            <Layers className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onEditProduct(p.id)}
                            className="p-1.5 text-indigo-600 hover:bg-indigo-50 rounded-lg"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => onDeleteProduct(p.id)}
                            className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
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
            {paginatedProducts.map(p => (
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
                  <div className="w-px h-8 bg-slate-200 mx-2"></div>
                  <div className="text-center flex-1">
                    <p className="text-slate-500 mb-0.5">المخزن</p>
                    <p
                      className={`font-bold ${p.warehouseStock <= p.minStock ? 'text-rose-600' : 'text-slate-800'}`}
                    >
                      {p.warehouseStock}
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
                  <button
                    onClick={() => onDeleteProduct(p.id)}
                    className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="p-4 border-t border-slate-100 flex items-center justify-center gap-2 bg-slate-50">
            <button
              disabled={currentPage === 1}
              onClick={() => setCurrentPage(prev => prev - 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              السابق
            </button>
            <span className="text-sm text-slate-600 font-medium">
              صفحة {currentPage} من {totalPages}
            </span>
            <button
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage(prev => prev + 1)}
              className="px-3 py-1.5 text-sm font-medium text-slate-600 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              التالي
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

```


===== FILE: src/modules/Inventory/components/StockOperations.tsx (812 lines) =====
```typescript
import { logger } from '../../../shared/utils/logger';
import React, { useState, useEffect } from 'react';
import {
  Search,
  Save,
  History,
  Check,
  FileText,
  BarChart2,
  Trash2,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import { useInventory } from '../hooks/useInventory';
import { useStore } from '../../../store/useStore';
import { InventoryAPI, getApiBase } from '../../../api/client';

import { uuid } from '../../../lib/uuid';

export function StockOperations() {
  // eslint-disable-next-line unused-imports/no-unused-vars
  const { products, lang } = useInventory();
  const documents = useStore(state => state.documents);
  const upsertProduct = useStore(state => state.upsertProduct);

  const [activeTab, setActiveTab] = useState<'single' | 'bulk' | 'ledger' | 'valuation'>('single');
  const [search, setSearch] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<string | number | null>(null);

  const [auditForm, setAuditForm] = useState({
    actualShopStock: 0,
    actualWarehouseStock: 0,
    reason: 'عجز جرد',
    lossAmount: 0,
  });

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState(false);

  // Bulk Reconciliation State
  const [bulkSearch, setBulkSearch] = useState('');
  const [bulkItems, setBulkItems] = useState<
    Array<{
      product: unknown;
      productId: string | number;
      shopStock: number;
      warehouseStock: number;
      buyPrice: number;
    }>
  >([]);
  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkSuccess, setBulkSuccess] = useState(false);

  // Ledger Log State
  const [ledgerEntries, setLedgerEntries] = useState<unknown[]>([]);
  const [ledgerFilter, setLedgerFilter] = useState('');
  const [isLedgerLoading, setIsLedgerLoading] = useState(false);

  // Valuation State
  const [valuationData, setValuationData] = useState<{
    totalValue: number;
    totalQty: number;
    categoryBreakdown: Record<string, { qty: number; value: number }>;
  } | null>(null);
  const [isValuationLoading, setIsValuationLoading] = useState(false);

  const filteredProducts = products
    .filter(p => p.name.includes(search) || p.barcode.includes(search))
    .slice(0, 10);

  const filteredBulkProducts = products
    .filter(
      p =>
        (p.name.includes(bulkSearch) || p.barcode.includes(bulkSearch)) &&
        !bulkItems.some(item => item.productId === p.id)
    )
    .slice(0, 10);

  const apiBase = getApiBase();

  const handleSelect = (id: string | number) => {
    const p = products.find(prod => prod.id === id);
    if (p) {
      setSelectedProduct(id);
      setAuditForm({
        actualShopStock: p.shopStock,
        actualWarehouseStock: p.warehouseStock,
        reason: 'عجز جرد',
        lossAmount: 0,
      });
      setSearch(p.name);
    }
  };

  const handleAuditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProduct) return;

    const p = products.find(prod => prod.id === selectedProduct);
    if (!p) return;

    setIsSubmitting(true);

    try {
      const result = await InventoryAPI.adjust({
        productId: p.id,
        countedShop: auditForm.actualShopStock,
        countedWarehouse: auditForm.actualWarehouseStock,
        reason: auditForm.reason,
        idempotencyKey: uuid(),
      });

      setSuccessMsg(true);
      if (result && result.success && result.product) {
        await upsertProduct(result.product);
      }
      setTimeout(() => {
        setSuccessMsg(false);
        setSelectedProduct(null);
        setSearch('');
      }, 2000);
    } catch (err) {
      logger.error(err);
      alert('خطأ في الاتصال بالخادم.');
    } finally {
      setIsSubmitting(false);
    }
  };

  // Bulk Reconciliation Functions
  const addBulkItem = (p: unknown) => {
    if (bulkItems.some(item => item.productId === p.id)) return;
    setBulkItems([
      ...bulkItems,
      {
        product: p,
        productId: p.id,
        shopStock: p.shopStock,
        warehouseStock: p.warehouseStock,
        buyPrice: p.buyPrice,
      },
    ]);
    setBulkSearch('');
  };

  const removeBulkItem = (productId: string | number) => {
    setBulkItems(bulkItems.filter(item => item.productId !== productId));
  };

  const updateBulkItemStock = (
    productId: string | number,
    field: 'shopStock' | 'warehouseStock',
    val: number
  ) => {
    setBulkItems(
      bulkItems.map(item => {
        if (item.productId === productId) {
          return { ...item, [field]: val };
        }
        return item;
      })
    );
  };

  const handleBulkSubmit = async () => {
    if (bulkItems.length === 0) return;
    setIsBulkSubmitting(true);
    try {
      const res = await fetch(`${apiBase}/inventory/reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reconciliationItems: bulkItems }),
      });
      const data = await res.json();
      if (data.success) {
        setBulkSuccess(true);
        setBulkItems([]);
        setTimeout(() => setBulkSuccess(false), 2000);
      } else {
        alert('خطأ في معالجة الطلب: ' + data.error);
      }
    } catch (err) {
      logger.error(err);
      alert('خطأ في الاتصال بالخادم.');
    } finally {
      setIsBulkSubmitting(false);
    }
  };

  // Fetch Ledger Log
  const fetchLedger = async () => {
    setIsLedgerLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/inventory/ledger`);
      const data = await res.json();
      setLedgerEntries(Array.isArray(data) ? data : []);
    } catch (err) {
      logger.error(err);
    } finally {
      setIsLedgerLoading(false);
    }
  };

  // Fetch Valuation Data
  const fetchValuation = async () => {
    setIsValuationLoading(true);
    try {
      const res = await fetch(`${apiBase}/api/inventory/valuation`);
      const data = await res.json();
      setValuationData(data);
    } catch (err) {
      logger.error(err);
    } finally {
      setIsValuationLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'ledger') {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      fetchLedger();
    } else if (activeTab === 'valuation') {
      fetchValuation();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  return (
    <div className="space-y-6">
      {/* Tabs Header */}
      <div className="flex bg-slate-100 p-1.5 rounded-2xl max-w-4xl mx-auto border border-slate-200">
        <button
          onClick={() => setActiveTab('single')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'single'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <Save className="w-4 h-4" />
          <span>تسوية صنف</span>
        </button>
        <button
          onClick={() => setActiveTab('bulk')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'bulk'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <Check className="w-4 h-4" />
          <span>تسوية جماعية (جرد)</span>
        </button>
        <button
          onClick={() => setActiveTab('ledger')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'ledger'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>دفتر قيود المخزن</span>
        </button>
        <button
          onClick={() => setActiveTab('valuation')}
          className={`flex-1 py-3 text-center text-sm font-bold rounded-xl transition-all flex items-center justify-center gap-2 ${
            activeTab === 'valuation'
              ? 'bg-white text-indigo-600 shadow-sm'
              : 'text-slate-600 hover:text-slate-800'
          }`}
        >
          <BarChart2 className="w-4 h-4" />
          <span>تقييم المخزون المالي</span>
        </button>
      </div>

      {/* Tab 1: Single Reconciliation */}
      {activeTab === 'single' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-3xl mx-auto">
            <h2 className="text-xl font-bold text-slate-800 mb-6">تسوية جرد صنف منفرد</h2>

            <div className="mb-6 relative">
              <label className="block text-sm font-semibold text-slate-700 mb-2">
                البحث عن المنتج لتسويته
              </label>
              <div className="relative">
                <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
                <input
                  type="text"
                  placeholder="اكتب اسم المنتج أو الباركود..."
                  className="w-full pl-4 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setSelectedProduct(null);
                  }}
                />
              </div>

              {search && !selectedProduct && (
                <div className="absolute z-10 top-full mt-2 w-full bg-white border border-slate-200 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                  {filteredProducts.map(p => (
                    <div
                      key={p.id}
                      onClick={() => handleSelect(p.id)}
                      className="p-3 hover:bg-indigo-50 cursor-pointer flex items-center justify-between border-b border-slate-50 last:border-0"
                    >
                      <span className="font-bold text-slate-800">{p.name}</span>
                      <span className="text-sm font-mono text-slate-500">
                        محل: {p.shopStock} | مخزن: {p.warehouseStock}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {selectedProduct && (
              <form
                onSubmit={handleAuditSubmit}
                className="space-y-6 animate-in fade-in slide-in-from-top-4"
              >
                <div className="grid grid-cols-2 gap-6 bg-slate-50 p-4 rounded-xl border border-slate-100">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      الجرد الفعلي للمحل
                    </label>
                    <input
                      type="number"
                      required
                      value={auditForm.actualShopStock}
                      onChange={e =>
                        setAuditForm({ ...auditForm, actualShopStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      الجرد الفعلي للمستودع
                    </label>
                    <input
                      type="number"
                      required
                      value={auditForm.actualWarehouseStock}
                      onChange={e =>
                        setAuditForm({ ...auditForm, actualWarehouseStock: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none font-bold"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      سبب التسوية / الفارق
                    </label>
                    <select
                      value={auditForm.reason}
                      onChange={e => setAuditForm({ ...auditForm, reason: e.target.value })}
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    >
                      <option value="عجز جرد">عجز جرد (نقص غير مبرر)</option>
                      <option value="تلف">تلف / انتهاء صلاحية</option>
                      <option value="استهلاك داخلي">استهلاك داخلي (عمال)</option>
                      <option value="سرقة">سرقة / ضياع</option>
                      <option value="فائض جرد">فائض جرد (زيادة غير مبررة)</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      القيمة المالية للتسوية (دج)
                    </label>
                    <input
                      type="number"
                      required
                      value={auditForm.lossAmount}
                      onChange={e =>
                        setAuditForm({ ...auditForm, lossAmount: Number(e.target.value) })
                      }
                      className="w-full px-4 py-2.5 bg-white border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md transition-all flex items-center justify-center gap-2 disabled:opacity-70"
                >
                  {successMsg ? (
                    <>
                      <Check className="w-5 h-5" /> تمت التسوية بنجاح
                    </>
                  ) : (
                    <>
                      <Save className="w-5 h-5" /> اعتماد التسوية والتأثير المحاسبي
                    </>
                  )}
                </button>
              </form>
            )}
          </div>

          {/* History */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-3xl mx-auto">
            <div className="flex items-center gap-3 mb-6">
              <History className="w-6 h-6 text-slate-400" />
              <h3 className="text-lg font-bold text-slate-800">سجل التسويات الأخيرة</h3>
            </div>
            <div className="space-y-3">
              {documents
                .filter(d => d.type === 'scrap')
                .slice(0, 5)
                .map(doc => {
                  const parsedDetails =
                    typeof doc.details === 'string'
                      ? JSON.parse(doc.details || '{}')
                      : doc.details || {};
                  return (
                    <div
                      key={doc.id}
                      className="p-4 bg-slate-50 border border-slate-100 rounded-xl flex items-center justify-between"
                    >
                      <div>
                        <p className="font-bold text-slate-800">
                          {parsedDetails.productName || 'تسوية مخزون'}
                        </p>
                        <p className="text-xs text-slate-500 mt-1">
                          السبب: {parsedDetails.reason || 'تحديث'} | التاريخ:{' '}
                          {new Date(doc.date).toLocaleString('ar-DZ')}
                        </p>
                      </div>
                      <div className="text-left">
                        <p
                          className={`font-bold ${parsedDetails.diff < 0 ? 'text-rose-600' : 'text-emerald-600'}`}
                        >
                          {parsedDetails.diff > 0 ? '+' : ''}
                          {parsedDetails.diff || 0} حبة
                        </p>
                        <p className="text-xs text-slate-500 mt-0.5">
                          {doc.amount.toLocaleString()} دج
                        </p>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: Bulk Reconciliation */}
      {activeTab === 'bulk' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
          <div>
            <h2 className="text-xl font-bold text-slate-800">
              تسوية المخزون الجماعية (جرد المخازن)
            </h2>
            <p className="text-slate-500 text-sm mt-1">
              امسح الباركود أو ابحث عن المنتجات وأدخل كمياتها الفعلية لحساب الفروقات بشكل جماعي.
            </p>
          </div>

          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
            <input
              type="text"
              placeholder="ابحث بالاسم أو الباركود لإضافة صنف للجرد..."
              className="w-full pl-4 pr-10 py-3 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              value={bulkSearch}
              onChange={e => setBulkSearch(e.target.value)}
            />
            {bulkSearch && (
              <div className="absolute z-10 top-full mt-2 w-full bg-white border border-slate-200 shadow-xl rounded-xl overflow-hidden max-h-60 overflow-y-auto">
                {filteredBulkProducts.map(p => (
                  <div
                    key={p.id}
                    onClick={() => addBulkItem(p)}
                    className="p-3 hover:bg-indigo-50 cursor-pointer flex items-center justify-between border-b border-slate-50 last:border-0"
                  >
                    <div>
                      <span className="font-bold text-slate-800 block">{p.name}</span>
                      <span className="text-xs text-slate-400 font-mono">{p.barcode}</span>
                    </div>
                    <span className="text-sm font-semibold text-indigo-600 bg-indigo-50 px-2 py-1 rounded-lg">
                      إضافة للجرد
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {bulkItems.length > 0 ? (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 text-sm border-b border-slate-200">
                    <th className="p-3 font-semibold">المنتج</th>
                    <th className="p-3 font-semibold text-center">النظام (محل / مخزن)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المحل)</th>
                    <th className="p-3 font-semibold text-center">الفعلي (المخزن)</th>
                    <th className="p-3 font-semibold text-center">الفارق</th>
                    <th className="p-3 font-semibold text-center">قيمة الفارق</th>
                    <th className="p-3 font-semibold text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {bulkItems.map(item => {
                    const systemTotal = item.product.shopStock + item.product.warehouseStock;
                    const actualTotal = item.shopStock + item.warehouseStock;
                    const variance = actualTotal - systemTotal;
                    const varianceValue = variance * item.buyPrice;

                    return (
                      <tr key={item.productId} className="hover:bg-slate-50">
                        <td className="p-3">
                          <span className="font-bold text-slate-800 block">
                            {item.product.name}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            {item.product.barcode}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono">
                          {item.product.shopStock} / {item.product.warehouseStock}
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            value={item.shopStock}
                            onChange={e =>
                              updateBulkItemStock(
                                item.productId,
                                'shopStock',
                                Number(e.target.value)
                              )
                            }
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-center font-bold outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td className="p-3 text-center">
                          <input
                            type="number"
                            value={item.warehouseStock}
                            onChange={e =>
                              updateBulkItemStock(
                                item.productId,
                                'warehouseStock',
                                Number(e.target.value)
                              )
                            }
                            className="w-20 px-2 py-1 border border-slate-200 rounded-lg text-center font-bold outline-none focus:ring-1 focus:ring-indigo-500"
                          />
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${variance < 0 ? 'text-rose-600' : variance > 0 ? 'text-emerald-600' : 'text-slate-400'}`}
                        >
                          {variance > 0 ? `+${variance}` : variance}
                        </td>
                        <td
                          className={`p-3 text-center font-bold ${varianceValue < 0 ? 'text-rose-600' : varianceValue > 0 ? 'text-emerald-600' : 'text-slate-400'}`}
                        >
                          {varianceValue.toLocaleString()} دج
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => removeBulkItem(item.productId)}
                            className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg transition-all"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center p-12 bg-slate-50 border border-dashed border-slate-200 rounded-2xl text-slate-400">
              <AlertCircle className="w-12 h-12 mb-3" />
              <p className="font-semibold">قائمة الجرد فارغة حالياً.</p>
              <p className="text-xs text-slate-400 mt-1">
                ابحث عن أصناف وقم بإضافتها للبدء بالجرد.
              </p>
            </div>
          )}

          {bulkItems.length > 0 && (
            <div className="flex justify-end gap-3 pt-4 border-t border-slate-100">
              <button
                onClick={handleBulkSubmit}
                disabled={isBulkSubmitting}
                className="px-6 py-3 bg-indigo-600 hover:bg-indigo-700 text-white font-bold rounded-xl shadow-md disabled:opacity-70 flex items-center gap-2 transition-all"
              >
                {bulkSuccess ? (
                  <>
                    <Check className="w-5 h-5" /> تم اعتماد الجرد بنجاح
                  </>
                ) : (
                  <>
                    <Save className="w-5 h-5" /> اعتماد تسوية القائمة بالكامل
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Stock Ledger Log */}
      {activeTab === 'ledger' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-5xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-800">دفتر قيود المخزن (Stock Ledger)</h2>
              <p className="text-slate-500 text-sm mt-1">
                سجل تفصيلي تاريخي لجميع حركات المنتجات (المبيعات، الشراء، والتسويات).
              </p>
            </div>
            <button
              onClick={fetchLedger}
              disabled={isLedgerLoading}
              className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-600 disabled:opacity-50 transition-all"
              title="تحديث البيانات"
            >
              <RefreshCw className={`w-5 h-5 ${isLedgerLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="relative">
            <Search className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
            <input
              type="text"
              placeholder="تصفية الجدول باسم المنتج أو الباركود..."
              className="w-full pl-4 pr-10 py-2.5 bg-slate-50 border border-slate-200 rounded-xl focus:ring-2 focus:ring-indigo-500 outline-none"
              value={ledgerFilter}
              onChange={e => setLedgerFilter(e.target.value)}
            />
          </div>

          {isLedgerLoading ? (
            <div className="py-20 text-center text-slate-400">جاري تحميل سجل الحركة...</div>
          ) : ledgerEntries.length > 0 ? (
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-right border-collapse">
                <thead>
                  <tr className="bg-slate-50 text-slate-700 text-xs border-b border-slate-200 font-bold uppercase tracking-wider">
                    <th className="p-3">التاريخ والوقت</th>
                    <th className="p-3">المنتج</th>
                    <th className="p-3 text-center">الموقع</th>
                    <th className="p-3 text-center">كمية الحركة</th>
                    <th className="p-3 text-center">سعر التكلفة</th>
                    <th className="p-3 text-center">نوع الحركة</th>
                    <th className="p-3 text-center">المرجع</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {ledgerEntries
                    .filter(
                      row =>
                        row.productName?.includes(ledgerFilter) ||
                        row.productBarcode?.includes(ledgerFilter) ||
                        row.voucher_type?.includes(ledgerFilter)
                    )
                    .map(entry => (
                      <tr key={entry.id} className="hover:bg-slate-50">
                        <td className="p-3 text-xs text-slate-500 font-mono">
                          {new Date(entry.posting_date).toLocaleString('ar-DZ')}
                        </td>
                        <td className="p-3">
                          <span className="font-bold text-slate-800 block">
                            {entry.productName}
                          </span>
                          <span className="text-xs text-slate-400 font-mono">
                            {entry.productBarcode}
                          </span>
                        </td>
                        <td className="p-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-xs font-bold ${
                              entry.location === 'shop'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-blue-50 text-blue-700'
                            }`}
                          >
                            {entry.location === 'shop' ? 'محل' : 'مخزن'}
                          </span>
                        </td>
                        <td
                          className={`p-3 text-center font-bold font-mono ${
                            entry.qty_change > 0 ? 'text-emerald-600' : 'text-rose-600'
                          }`}
                        >
                          {entry.qty_change > 0 ? `+${entry.qty_change}` : entry.qty_change}
                        </td>
                        <td className="p-3 text-center font-mono">
                          {entry.valuation_rate.toLocaleString()} دج
                        </td>
                        <td className="p-3 text-center">
                          <span className="text-xs font-semibold text-slate-600">
                            {entry.voucher_type}
                          </span>
                        </td>
                        <td className="p-3 text-center font-mono text-xs text-slate-400">
                          {entry.voucher_ref || '-'}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="text-center py-20 text-slate-400">
              لا توجد حركات مسجلة في المخزن حالياً.
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Inventory Valuation Report */}
      {activeTab === 'valuation' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-4xl mx-auto space-y-6">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold text-slate-800">تقرير تقييم المخزون المالي</h2>
              <p className="text-slate-500 text-sm mt-1">
                تقرير فوري يوضح إجمالي حجم المخزون وقيمته المالية على مستوى الفئات والمحل.
              </p>
            </div>
            <button
              onClick={fetchValuation}
              disabled={isValuationLoading}
              className="p-2 border border-slate-200 rounded-xl hover:bg-slate-50 text-slate-600 disabled:opacity-50 transition-all"
            >
              <RefreshCw className={`w-5 h-5 ${isValuationLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          {isValuationLoading ? (
            <div className="py-20 text-center text-slate-400">
              جاري احتساب قيم المخازن والمنتجات...
            </div>
          ) : valuationData ? (
            <div className="space-y-6">
              {/* Summary Cards */}
              <div className="grid grid-cols-2 gap-6">
                <div className="bg-slate-50 border border-slate-200/60 p-6 rounded-2xl">
                  <span className="text-sm font-semibold text-slate-500 block">
                    إجمالي كمية المخزون
                  </span>
                  <span className="text-3xl font-extrabold text-slate-800 mt-2 block font-mono">
                    {valuationData.totalQty.toLocaleString()}{' '}
                    <span className="text-lg font-bold text-slate-500">حبة</span>
                  </span>
                </div>
                <div className="bg-indigo-50/50 border border-indigo-100 p-6 rounded-2xl">
                  <span className="text-sm font-semibold text-indigo-500 block">
                    إجمالي قيمة الأصول المخزنية
                  </span>
                  <span className="text-3xl font-extrabold text-indigo-700 mt-2 block font-mono">
                    {valuationData.totalValue.toLocaleString()}{' '}
                    <span className="text-lg font-bold text-indigo-500">دج</span>
                  </span>
                </div>
              </div>

              {/* Category breakdown */}
              <div className="border border-slate-100 rounded-2xl p-6 bg-slate-50/30">
                <h3 className="font-bold text-slate-800 mb-4">توزيع قيمة المخزون حسب الفئات</h3>
                <div className="space-y-4">
                  {Object.entries(valuationData.categoryBreakdown).map(([category, stats]) => {
                    const pct =
                      valuationData.totalValue > 0
                        ? (stats.value / valuationData.totalValue) * 100
                        : 0;
                    return (
                      <div key={category} className="space-y-1.5">
                        <div className="flex justify-between text-sm">
                          <span className="font-bold text-slate-700">{category}</span>
                          <span className="text-slate-500 font-mono">
                            {stats.qty} حبة | {stats.value.toLocaleString()} دج ({pct.toFixed(1)}%)
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 h-2 rounded-full overflow-hidden">
                          <div
                            className="bg-indigo-600 h-full rounded-full transition-all duration-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : (
            <div className="text-center py-20 text-slate-400">
              لا تتوفر بيانات حالياً. اضغط تحديث للبدء.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

```


===== FILE: src/modules/Inventory/components/tools/BulkCategorizeTab.tsx (195 lines) =====
```typescript
import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Sparkles, CheckCircle, AlertTriangle, Loader2 } from 'lucide-react';
import { io } from 'socket.io-client';
import { ProductsAPI, getApiBase, getApiToken } from '../../../../api/client';
import { useStore } from '../../../../store/useStore';

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface BulkCategorizeTabProps {}

export const BulkCategorizeTab: React.FC<BulkCategorizeTabProps> = () => {
  const [progress, setProgress] = useState({ current: 0, total: 0 });
  const [logs, setLogs] = useState<
    Array<{ name: string; status: 'success' | 'failed'; category?: string }>
  >([]);
  const [isStarted, setIsStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const socket = io(getApiBase(), { auth: { token: getApiToken() } });

    socket.on(
      'bulk_categorize_progress',
      (data: {
        current: number;
        total: number;
        productId?: number;
        productName: string;
        status: 'success' | 'failed';
        category?: string;
      }) => {
        setIsStarted(true);
        setProgress({ current: data.current, total: data.total });
        setLogs(prev => [
          { name: data.productName, status: data.status, category: data.category },
          ...prev.slice(0, 19),
        ]);

        if (data.status === 'success' && data.productId && data.category) {
          const state = useStore.getState();
          const existingProduct = state.products.find((p: unknown) => p.id === data.productId);
          if (existingProduct) {
            state.updateProductsDelta([{ ...existingProduct, category: data.category }]);
          }
        }
      }
    );

    return () => {
      socket.disconnect();
    };
  }, []);

  const handleStart = async () => {
    setIsStarted(true);
    setError(null);
    try {
      const data = await ProductsAPI.bulkAutoCategorize();
      if (!data.success) {
        if (data.message === 'عملية التصنيف التلقائي قيد التشغيل بالفعل في الخلفية.') {
          setError(null);
        } else {
          setError(data.message || 'حدث خطأ غير متوقع');
          setIsStarted(false);
        }
      } else {
        setProgress({ current: 0, total: data.total || 0 });
        if (data.total === 0) {
          setError('جميع المنتجات تمتلك تصنيفاً بالفعل!');
          setIsStarted(false);
        }
      }
    } catch (err: unknown) {
      setError(err.message || 'فشل الاتصال بالسيرفر');
      setIsStarted(false);
    }
  };

  const percentage = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

  return (
    <div className="flex flex-col h-full" dir="rtl">
      <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col h-[75vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b flex justify-between items-center bg-indigo-50">
          <div>
            <h2 className="text-lg font-black text-indigo-800 flex items-center gap-2">
              <Sparkles className="text-indigo-600 animate-pulse" />
              المصنف الذكي (AI Auto-Categorizer)
            </h2>
            <p className="text-xs text-indigo-600/70 font-medium">
              تصنيف المنتجات غير المصنفة تلقائياً باستخدام الذكاء الاصطناعي
            </p>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-hidden flex flex-col p-6 bg-slate-50/50 gap-6 text-right">
          {!isStarted ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 text-center">
              <div className="w-16 h-16 bg-indigo-100 rounded-full flex items-center justify-center">
                <Sparkles className="w-8 h-8 text-indigo-600" />
              </div>
              <div>
                <h3 className="text-xl font-bold text-slate-800 mb-2">
                  هل تريد ترتيب مخزنك سحرياً؟
                </h3>
                <p className="text-slate-500 max-w-sm text-sm">
                  سيقوم الذكاء الاصطناعي (Gemini) بالبحث عن كافة المنتجات التي لا تمتلك تصنيفاً،
                  ويقوم بتخمين التصنيف المناسب لها فوراً (مثال: حليب المراعي ➔ ألبان وأجبان).
                </p>
              </div>

              {error && (
                <div className="bg-red-50 text-red-600 p-3 rounded-lg text-sm flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4" />
                  {error}
                </div>
              )}

              <button
                onClick={handleStart}
                className="mt-4 bg-indigo-600 text-white px-8 py-3 rounded-xl font-bold hover:bg-indigo-700 active:scale-95 transition-all shadow-lg shadow-indigo-200 flex items-center gap-2"
              >
                <Sparkles className="w-5 h-5" />
                بدء التصنيف الذكي الآن
              </button>
            </div>
          ) : (
            <div className="flex-1 flex flex-col gap-6">
              <div className="bg-white p-6 rounded-2xl border border-slate-100 shadow-sm text-center">
                <div className="flex justify-between text-sm font-bold text-slate-600 mb-2">
                  <span>نسبة الإنجاز</span>
                  <span>{percentage}%</span>
                </div>
                <div className="h-4 bg-slate-100 rounded-full overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-indigo-500 to-purple-500"
                    initial={{ width: 0 }}
                    animate={{ width: `${percentage}%` }}
                    transition={{ duration: 0.3 }}
                  />
                </div>
                <div className="mt-3 text-sm text-slate-500 font-medium">
                  تم تصنيف {progress.current} من أصل {progress.total} منتج
                </div>
                {progress.current === progress.total && progress.total > 0 && (
                  <div className="mt-4 inline-flex items-center gap-2 text-emerald-600 font-bold bg-emerald-50 px-4 py-2 rounded-lg">
                    <CheckCircle className="w-5 h-5" />
                    تم إكمال جميع التصنيفات بنجاح!
                  </div>
                )}
              </div>

              <div className="flex-1 bg-slate-900 rounded-2xl p-4 overflow-y-auto font-mono text-sm shadow-inner relative">
                <div className="absolute top-0 left-0 right-0 h-4 bg-gradient-to-b from-slate-900 to-transparent z-10" />
                <div className="flex flex-col gap-2">
                  {logs.map((log, i) => (
                    <motion.div
                      initial={{ opacity: 0, x: -10 }}
                      animate={{ opacity: 1, x: 0 }}
                      key={i}
                      className="flex items-center justify-between p-2 rounded-lg bg-slate-800/50 border border-slate-700/50"
                    >
                      <span className="text-slate-300 truncate pr-2 w-1/2">{log.name}</span>
                      {log.status === 'success' ? (
                        <div className="flex items-center gap-2">
                          <span className="text-indigo-400 font-bold bg-indigo-500/10 px-2 py-0.5 rounded text-xs truncate max-w-[120px]">
                            {log.category}
                          </span>
                          <CheckCircle className="w-4 h-4 text-emerald-400 flex-shrink-0" />
                        </div>
                      ) : (
                        <span className="text-red-400 flex items-center gap-1">
                          فشل <AlertTriangle className="w-3 h-3" />
                        </span>
                      )}
                    </motion.div>
                  ))}
                  {progress.current < progress.total && (
                    <div className="flex items-center gap-3 text-slate-500 p-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>جاري التحليل باستخدام Gemini AI...</span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

```
