

===== FILE: src/modules/Purchases/Suppliers/OCRInvoicesTab.tsx (414 lines) =====
```typescript
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Sparkles,
  ScanLine,
  UploadCloud,
  Download,
  Package,
  Plus,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Eye,
  RefreshCw,
  ShieldCheck,
  Loader2,
} from 'lucide-react';

import { useOCRInvoices } from './hooks/useOCRInvoices';
import { OCRQueueSidebar } from './components/OCR/OCRQueueSidebar';
import { OCRViewer } from './components/OCR/OCRViewer';
import { OCRMetadataPanel } from './components/OCR/OCRMetadataPanel';
import { OCRExtractionTable } from './components/OCR/OCRExtractionTable';
import { formatDZD } from '../../../shared/utils/format';

// eslint-disable-next-line unused-imports/no-unused-vars
export default function OCRInvoicesTab({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const { state, setters, actions } = useOCRInvoices();
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [showRawText, setShowRawText] = useState(false);

  // Stats derived from state
  const totalExtracted = state.ocrExtractedProducts.length;
  const newCount = state.ocrExtractedProducts.filter(p => p.isNew).length;
  const hikeCount = state.ocrExtractedProducts.filter(
    p => p.oldBuyPrice && p.buyPrice > p.oldBuyPrice
  ).length;
  const unverifiedHikesCount = state.ocrExtractedProducts.filter(
    p => p.oldBuyPrice && p.buyPrice > p.oldBuyPrice && !p.verified
  ).length;
  const totalAmount = state.ocrExtractedProducts.reduce(
    (s, p) => s + p.buyPrice * (p.convertedQty || p.qty),
    0
  );
  const avgConfidence =
    totalExtracted > 0
      ? Math.round(
          state.ocrExtractedProducts.reduce((s, p) => s + p.confidence, 0) / totalExtracted
        )
      : 0;

  const filteredProducts = state.ocrExtractedProducts.filter(p => {
    if (state.filter === 'new') return p.isNew;
    if (state.filter === 'hike') return p.oldBuyPrice && p.buyPrice > p.oldBuyPrice;
    if (state.filter === 'review') return p.confidence < 85;
    return true;
  });

  const handleExportExcel = () => {
    const csvContent =
      'data:text/csv;charset=utf-8,\uFEFF' +
      'المنتج,الباركود,الكمية,الوحدة,سعر الشراء,سعر البيع\n' +
      state.ocrExtractedProducts
        .map(p => `${p.name},${p.barcode},${p.qty},${p.unit},${p.buyPrice},${p.sellPrice}`)
        .join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `فاتورة_${state.invoiceMeta.invoiceNumber || 'مستخرجة'}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const confirmApprove = async () => {
    const success = await actions.handleApproveMigration();
    if (success) {
      alert('بدأ الترحيل في الخلفية بفضل (Background Sync)!');
      setShowSummaryModal(false);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn" dir="rtl">
      {/* ── Header ── */}
      <div className="bg-gradient-to-r from-indigo-900 to-indigo-950 text-white rounded-2xl p-6 shadow-lg flex flex-col md:flex-row justify-between items-start md:items-center gap-4 relative overflow-hidden">
        <div className="absolute -top-10 -right-10 w-32 h-32 bg-indigo-500/20 rounded-full blur-2xl" />
        <div className="space-y-2 z-10 text-right">
          <h3 className="font-black text-xl flex items-center gap-2 text-indigo-100">
            <Sparkles className="w-6 h-6 text-indigo-300 animate-spin-slow" />
            نظام المعالجة الذكي للفواتير (OCR)
          </h3>
          <p className="text-sm text-indigo-300/80 font-medium max-w-xl">
            ارفع صورة الفاتورة. سيقوم المحرك بمعالجتها بصرياً ثم قراءة النصوص واستخراج المنتجات
            تلقائياً.
          </p>
          <div className="flex items-center gap-3 mt-4 bg-indigo-950/50 p-2 rounded-xl w-fit border border-indigo-500/20">
            <span className="text-xs font-bold text-indigo-200">محرك القراءة:</span>
            <button
              onClick={() => setters.setUseGemini(true)}
              className={`text-xs px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1 ${state.useGemini ? 'bg-gradient-to-r from-blue-500 to-indigo-600 text-white shadow-lg border border-indigo-400' : 'text-indigo-300 hover:bg-white/10 border border-transparent'}`}
            >
              <Sparkles size={14} /> Google Gemini ✨
            </button>
            <button
              onClick={() => setters.setUseGemini(false)}
              className={`text-xs px-3 py-1.5 rounded-lg font-bold transition-all flex items-center gap-1 ${!state.useGemini ? 'bg-slate-700 text-white shadow border border-slate-500' : 'text-indigo-300 hover:bg-white/10 border border-transparent'}`}
            >
              <ScanLine size={14} /> Tesseract المحلي
            </button>
          </div>
        </div>
        {state.ocrStatus && (
          <div className="flex items-center gap-3 bg-white/10 backdrop-blur-sm px-4 py-2 rounded-xl border border-white/20">
            {state.isProcessing && <Loader2 className="w-4 h-4 animate-spin text-indigo-300" />}
            <span className="text-xs font-bold text-indigo-200">{state.ocrStatus}</span>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* ── Sidebar ── */}
        <OCRQueueSidebar
          invoiceQueue={state.invoiceQueue}
          ocrProgress={state.ocrProgress}
          enhanceMode={state.enhanceMode}
          setEnhanceMode={setters.setEnhanceMode}
          fileInputRef={state.fileInputRef as unknown}
          handleFileSelect={e => {
            const files = e.target.files;
            if (files) Array.from(files).forEach(f => actions.addFileToQueue(f));
          }}
          setPreviewImageUrl={setters.setPreviewImageUrl}
          setSelectedFile={setters.setSelectedFile}
        />

        {/* ── Main Content Area ── */}
        <div className="lg:col-span-3 space-y-6">
          {/* Progress Bar */}
          {state.isProcessing && (
            <div className="bg-white border border-indigo-200 rounded-2xl p-6 shadow-sm">
              <div className="flex items-center gap-4 mb-4">
                <div className="w-12 h-12 bg-indigo-100 rounded-2xl flex items-center justify-center">
                  <ScanLine className="w-6 h-6 text-indigo-600 animate-pulse" />
                </div>
                <div className="flex-1">
                  <h4 className="font-black text-sm text-slate-800">{state.ocrStatus}</h4>
                  <p className="text-xs text-slate-500 mt-0.5">الملف: {state.selectedFile}</p>
                </div>
                <span className="text-2xl font-black text-indigo-600 font-mono">
                  {state.ocrProgress}%
                </span>
              </div>
              <div className="w-full bg-slate-100 h-3 rounded-full overflow-hidden">
                <motion.div
                  className="bg-gradient-to-r from-indigo-500 to-indigo-600 h-full rounded-full"
                  initial={{ width: 0 }}
                  animate={{ width: `${state.ocrProgress}%` }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            </div>
          )}

          {/* Empty State */}
          {state.ocrExtractedProducts.length === 0 && !state.isProcessing && (
            <div
              className={`bg-white border-2 border-dashed border-slate-200 hover:border-indigo-300 hover:bg-slate-50 rounded-3xl p-12 text-center transition-all cursor-pointer`}
              onClick={() => state.fileInputRef.current?.click()}
            >
              <div className="w-20 h-20 mx-auto rounded-3xl flex items-center justify-center mb-6 transition-all bg-indigo-100">
                <UploadCloud className="w-10 h-10 text-indigo-500" />
              </div>
              <h3 className="text-lg font-black text-slate-700 mb-2">اسحب وأفلت فاتورة هنا</h3>
              <p className="text-sm text-slate-500 max-w-md mx-auto">
                ارفع صورة فاتورة أو ملف PDF. سيتم معالجتها بصرياً ثم قراءتها واستخراج المنتجات
                تلقائياً.
              </p>
            </div>
          )}

          {/* Draft Invoices */}
          {state.ocrExtractedProducts.length === 0 &&
            !state.isProcessing &&
            state.draftInvoices.length > 0 && (
              <div className="mt-8 animate-in fade-in slide-in-from-bottom-4">
                <h3 className="text-sm font-black text-slate-800 mb-4 flex items-center gap-2">
                  <Download className="w-5 h-5 text-indigo-600" />
                  المسودات المحفوظة ({state.draftInvoices.length})
                </h3>
                {/* Draft List logic here, omitted for brevity, simple enough to restore if needed */}
              </div>
            )}

          {/* Stats Dashboard */}
          {state.ocrExtractedProducts.length > 0 && !state.isProcessing && (
            <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
              {[
                { label: 'المنتجات', value: totalExtracted, icon: Package, color: 'indigo' },
                { label: 'منتجات جديدة', value: newCount, icon: Plus, color: 'blue' },
                { label: 'ارتفاع سعر', value: hikeCount, icon: AlertTriangle, color: 'rose' },
                {
                  label: 'الإجمالي',
                  value: formatDZD(totalAmount),
                  icon: BarChart3,
                  color: 'emerald',
                },
                {
                  label: 'متوسط الثقة',
                  value: avgConfidence + '%',
                  icon: CheckCircle2,
                  color: avgConfidence >= 85 ? 'emerald' : 'amber',
                },
              ].map((stat, i) => (
                <div
                  key={i}
                  className={`bg-${stat.color}-50 border border-${stat.color}-100 rounded-2xl p-3 flex items-center gap-3`}
                >
                  <div
                    className={`w-9 h-9 bg-${stat.color}-100 rounded-xl flex items-center justify-center`}
                  >
                    <stat.icon className={`w-4 h-4 text-${stat.color}-600`} />
                  </div>
                  <div>
                    <p className="text-[10px] text-slate-500 font-bold">{stat.label}</p>
                    <p className={`text-sm font-black text-${stat.color}-700`}>{stat.value}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Metadata Bar */}
          {state.ocrExtractedProducts.length > 0 &&
            (state.invoiceMeta.invoiceNumber ||
              state.invoiceMeta.invoiceDate ||
              state.detectedSupplier) && (
              <OCRMetadataPanel
                invoiceMeta={state.invoiceMeta}
                detectedSupplier={state.detectedSupplier}
                suppliers={state.suppliers}
                handleSelectSupplier={id => {
                  const s = state.suppliers.find(sup => sup.id === id);
                  if (s)
                    setters.setDetectedSupplier({
                      name: s.name,
                      nif: (s as { nif?: string }).nif || '',
                      isVerified: true,
                    });
                }}
              />
            )}

          {/* Split View */}
          {state.ocrExtractedProducts.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 animate-fadeIn">
              {/* Left Side: Table */}
              <div className="xl:col-span-2 border border-slate-200 bg-white rounded-3xl overflow-hidden shadow-sm flex flex-col">
                <div className="px-5 py-4 bg-slate-50/80 border-b border-slate-200 flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => setters.setFilter('all')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold ${state.filter === 'all' ? 'bg-indigo-600 text-white' : 'bg-slate-100'}`}
                    >
                      الكل ({totalExtracted})
                    </button>
                    <button
                      onClick={() => setters.setFilter('review')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold ${state.filter === 'review' ? 'bg-amber-500 text-white' : 'bg-amber-50 text-amber-700'}`}
                    >
                      مراجعة
                    </button>
                    <button
                      onClick={() => setters.setFilter('new')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold ${state.filter === 'new' ? 'bg-blue-600 text-white' : 'bg-blue-50 text-blue-700'}`}
                    >
                      جديد ({newCount})
                    </button>
                    <button
                      onClick={() => setters.setFilter('hike')}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold ${state.filter === 'hike' ? 'bg-rose-600 text-white' : 'bg-rose-50 text-rose-700'}`}
                    >
                      ارتفاع ({hikeCount})
                    </button>
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button
                      onClick={() => setShowRawText(!showRawText)}
                      className="px-3 py-2 rounded-xl bg-slate-100 text-xs font-bold flex items-center gap-1"
                    >
                      <Eye className="w-3.5 h-3.5" /> الخام
                    </button>
                    <button
                      onClick={handleExportExcel}
                      className="px-3 py-2 rounded-xl bg-emerald-100 text-emerald-700 text-xs font-bold flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Excel
                    </button>
                    {state.currentFile && !state.isProcessing && (
                      <div className="flex gap-1 bg-slate-50 rounded-xl border border-slate-200 p-0.5">
                        <button
                          onClick={() => actions.handleRescan('grayscale')}
                          className="px-2 py-1.5 rounded-lg text-[10px] font-bold"
                        >
                          <RefreshCw className="w-3 h-3 inline" /> رمادي
                        </button>
                        <button
                          onClick={() => actions.handleRescan('highContrast')}
                          className="px-2 py-1.5 rounded-lg text-[10px] font-bold"
                        >
                          <RefreshCw className="w-3 h-3 inline" /> تباين
                        </button>
                      </div>
                    )}
                    <button
                      onClick={actions.handleSaveDraft}
                      className="flex items-center gap-1.5 px-4 py-2 bg-slate-800 text-white rounded-xl text-xs font-bold"
                    >
                      <Download className="w-4 h-4" /> حفظ كمسودة
                    </button>
                    <button
                      onClick={() => setShowSummaryModal(true)}
                      disabled={unverifiedHikesCount > 0}
                      className={`flex items-center gap-2 px-5 py-2 rounded-xl text-sm font-black ${unverifiedHikesCount > 0 ? 'bg-slate-300 cursor-not-allowed' : 'bg-emerald-600 hover:bg-emerald-700 text-white'}`}
                    >
                      {unverifiedHikesCount > 0 ? 'يرجى معالجة خسارة الهامش' : 'اعتماد وترحيل'}
                    </button>
                  </div>
                </div>

                {/* Table */}
                <OCRExtractionTable
                  products={state.products}
                  ocrExtractedProducts={state.ocrExtractedProducts}
                  setOcrExtractedProducts={setters.setOcrExtractedProducts}
                  filteredProducts={filteredProducts}
                />
              </div>

              {/* Right Side */}
              <OCRViewer
                previewImageUrl={state.previewImageUrl}
                totalAmount={totalAmount}
                totalExtracted={totalExtracted}
                newCount={newCount}
                hikeCount={hikeCount}
                avgConfidence={avgConfidence}
                detectedSupplierName={state.detectedSupplier?.name}
                invoiceNumber={state.invoiceMeta.invoiceNumber}
              />
            </div>
          )}
        </div>
      </div>

      {/* Confirmation Modal */}
      <AnimatePresence>
        {showSummaryModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl max-w-md w-full overflow-hidden"
            >
              <div className="bg-indigo-600 p-6 text-center">
                <ShieldCheck className="w-8 h-8 text-white mx-auto mb-2" />
                <h3 className="text-xl font-black text-white">ترحيل البيانات وتحديث المخزون</h3>
              </div>
              <div className="p-6 space-y-4">
                <p className="text-sm text-slate-600 text-center font-medium">
                  سيتم إضافة المنتجات إلى المخزون وتسجيل قيمة الفاتورة كديون.
                </p>
                <div className="bg-slate-50 border p-4 rounded-xl space-y-3">
                  <div className="flex justify-between text-xs font-bold border-b pb-2">
                    <span>المورد:</span>{' '}
                    <span className="text-indigo-700">
                      {state.detectedSupplier?.name || 'غير محدد'}
                    </span>
                  </div>
                  <div className="flex justify-between text-xs font-bold">
                    <span>إجمالي الدين:</span>{' '}
                    <span className="text-rose-600">+{formatDZD(totalAmount)}</span>
                  </div>
                </div>
                <div className="pt-2 flex gap-3">
                  <button
                    onClick={() => setShowSummaryModal(false)}
                    disabled={state.isMigrating}
                    className="flex-1 py-2.5 bg-slate-100 text-slate-600 font-bold rounded-xl text-xs"
                  >
                    إلغاء
                  </button>
                  <button
                    onClick={confirmApprove}
                    disabled={state.isMigrating}
                    className="flex-[2] flex justify-center items-center gap-2 py-2.5 bg-indigo-600 text-white font-bold rounded-xl text-xs"
                  >
                    {state.isMigrating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      'تأكيد الترحيل النهائي'
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx (479 lines) =====
```typescript
import React, { useState } from 'react';
import { useStore } from '../../../store/useStore';
import {
  Package,
  FileText,
  Plus,
  Search,
  CheckCircle2,
  Clock,
  X,
  Trash2,
  Printer,
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { formatDZD } from '../../../shared/utils/format';

import { uuid } from '../../../lib/uuid';

// eslint-disable-next-line unused-imports/no-unused-vars
export default function PurchaseOrdersTab({ lang = 'ar' }: { lang?: 'ar' | 'fr' }) {
  const purchaseOrders = useStore(state => state.purchaseOrders);
  const suppliers = useStore(state => state.suppliers);
  const setPurchaseOrders = useStore(state => state.setPurchaseOrders);
  const products = useStore(state => state.products);
  const updateProductsDelta = useStore(state => state.updateProductsDelta);

  // eslint-disable-next-line unused-imports/no-unused-vars
  const [editingId, setEditingId] = useState<string | number | null>(null);
  const [search, setSearch] = useState('');

  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newPoSupplier, setNewPoSupplier] = useState<string | number>(
    suppliers.length > 0 ? suppliers[0].id : 1
  );
  const [newPoItems, setNewPoItems] = useState<
    { barcode?: string; productName: string; qty: number; unitPrice: number; expiryDate?: string }[]
  >([]);
  const [newItemForm, setNewItemForm] = useState({
    barcode: '',
    productName: '',
    qty: '',
    unitPrice: '',
    expiryDate: '',
  });
  const [syncWithInventory, setSyncWithInventory] = useState(true);

  const handleBarcodeChange = (val: string) => {
    const found = products.find(p => p.barcode === val || p.wholesaleBarcode === val);
    if (found) {
      setNewItemForm({
        ...newItemForm,
        barcode: val,
        productName: found.name,
        unitPrice: found.buyPrice.toString(),
      });
      // Optionally focus qty field here in a real DOM ref setup
    } else {
      setNewItemForm({ ...newItemForm, barcode: val });
    }
  };

  const handleAddItem = () => {
    if (!newItemForm.productName || !newItemForm.qty || !newItemForm.unitPrice) return;
    setNewPoItems([
      ...newPoItems,
      {
        barcode: newItemForm.barcode,
        productName: newItemForm.productName,
        qty: Number(newItemForm.qty),
        unitPrice: Number(newItemForm.unitPrice),
        expiryDate: newItemForm.expiryDate || undefined,
      },
    ]);
    setNewItemForm({ barcode: '', productName: '', qty: '', unitPrice: '', expiryDate: '' });
  };

  const handleSubmitPO = () => {
    if (newPoItems.length === 0) {
      alert('يجب إضافة منتج واحد على الأقل');
      return;
    }
    const totalAmount = newPoItems.reduce((sum, item) => sum + item.qty * item.unitPrice, 0);
    const newPoId = `PO-tmp_${uuid()}`;

    const newPO = {
      id: newPoId,
      supplierId: newPoSupplier,
      date: new Date().toISOString().split('T')[0],
      status: (syncWithInventory ? 'مستلم' : 'قيد الموافقة') as unknown,
      totalAmount,
      items: newPoItems.map(item => ({
        id: `tmp_${uuid()}`,
        productName: item.productName,
        qty: item.qty,
        unit: 'حبة',
        unitPrice: item.unitPrice,
        total: item.qty * item.unitPrice,
        receivedQty: syncWithInventory ? item.qty : 0,
      })),
    };

    if (syncWithInventory) {
      const productsToUpdate: unknown[] = [];
      newPoItems.forEach(item => {
        const existingProduct = products.find(
          p => p.name === item.productName || p.barcode === item.barcode
        );
        if (existingProduct) {
          // Add expiry batch if provided
          const newBatches = [...(existingProduct.expiryBatches || [])];
          if (item.expiryDate) {
            newBatches.push({
              batchNo: `B-tmp_${uuid().split('-')[0].toUpperCase()}`,
              qty: item.qty,
              expiryDate: item.expiryDate,
            });
          }

          productsToUpdate.push({
            ...existingProduct,
            warehouseStock: existingProduct.warehouseStock + item.qty,
            buyPrice: item.unitPrice,
            expiryBatches: newBatches,
          });
        }
      });
      if (productsToUpdate.length > 0) {
        updateProductsDelta(productsToUpdate);
      }
    }

    setPurchaseOrders([newPO, ...purchaseOrders]);
    setIsNewModalOpen(false);
    setNewPoItems([]);
    setSyncWithInventory(true);
    alert('تم إنشاء أمر الشراء بنجاح' + (syncWithInventory ? ' وتم تحديث المخزون' : ''));
  };

  // Example data if DB is empty
  const pos =
    purchaseOrders.length > 0
      ? purchaseOrders
      : [
          {
            id: 'PO-2026-001',
            supplierId: 1,
            date: '2026-06-18',
            status: 'قيد الموافقة',
            totalAmount: 150000,
            items: [{ productName: 'سكر سيفيتال', qty: 100, unitPrice: 85, total: 8500 }],
          },
        ];

  return (
    <div className="space-y-6 animate-fadeIn" dir="rtl">
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="p-5 border-b border-slate-100 flex flex-col sm:flex-row sm:justify-between items-start sm:items-center gap-4 bg-slate-50/50">
          <h3 className="font-black text-slate-800 flex items-center gap-2">
            <Package className="w-5 h-5 text-indigo-600" />
            أوامر الشراء (Purchase Orders)
          </h3>
          <div className="flex gap-2 w-full sm:w-auto">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                placeholder="بحث برقم الأمر أو المورد..."
                value={search}
                onChange={e => setSearch(e.target.value)}
                className="w-full pl-4 pr-10 py-2 bg-white border border-slate-200 rounded-xl text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
              />
            </div>
            <button
              onClick={() => setIsNewModalOpen(true)}
              className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-sm font-bold shadow-md shadow-indigo-200 transition-colors flex items-center gap-2 shrink-0"
            >
              <Plus className="w-4 h-4" />
              أمر شراء جديد
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="bg-slate-50 text-slate-500 border-b border-slate-200 text-xs">
                <th className="p-4 font-bold">رقم الأمر</th>
                <th className="p-4 font-bold">التاريخ</th>
                <th className="p-4 font-bold">المورد</th>
                <th className="p-4 font-bold text-center">المبلغ الإجمالي</th>
                <th className="p-4 font-bold text-center">الحالة</th>
                <th className="p-4 font-bold text-center">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-700 font-medium">
              {pos.map((po, i) => {
                const supplierName =
                  suppliers.find(s => s.id === po.supplierId)?.name || 'مورد افتراضي';
                return (
                  <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                    <td className="p-4 font-mono font-bold text-xs">{po.id}</td>
                    <td className="p-4 text-xs" dir="ltr">
                      {po.date}
                    </td>
                    <td className="p-4 font-bold">{supplierName}</td>
                    <td className="p-4 text-center font-mono font-black text-slate-800">
                      {formatDZD(po.totalAmount)}
                    </td>
                    <td className="p-4 text-center">
                      <span
                        className={`px-2 py-1 rounded text-[10px] font-bold border flex items-center justify-center gap-1 w-fit mx-auto ${
                          po.status === 'مستلم'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : po.status === 'قيد الموافقة'
                              ? 'bg-amber-50 text-amber-700 border-amber-200'
                              : 'bg-slate-50 text-slate-700 border-slate-200'
                        }`}
                      >
                        {po.status === 'مستلم' ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        {po.status}
                      </span>
                    </td>
                    <td className="p-4 text-center flex justify-center gap-2">
                      <button
                        onClick={() => {
                          const printWindow = window.open('', '_blank');
                          printWindow?.document.write(`
                            <html dir="rtl">
                              <head><title>أمر شراء ${po.id}</title></head>
                              <body style="font-family: sans-serif; padding: 40px; text-align: center;">
                                <h1>أمر شراء رقم: ${po.id}</h1>
                                <h2>المورد: ${supplierName}</h2>
                                <h3>المبلغ الإجمالي: ${formatDZD(po.totalAmount)}</h3>
                                <hr />
                                <table style="width: 100%; text-align: right; border-collapse: collapse;">
                                  <tr><th>المنتج</th><th>الكمية</th><th>السعر</th><th>المجموع</th></tr>
                                  ${po.items.map(i => `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${i.unitPrice}</td><td>${i.total}</td></tr>`).join('')}
                                </table>
                                <br/><br/>
                                <p>تاريخ: ${po.date}</p>
                                <script>window.print(); setTimeout(()=>window.close(), 500);</script>
                              </body>
                            </html>
                          `);
                          printWindow?.document.close();
                        }}
                        className="text-slate-600 hover:text-slate-800 bg-slate-100 p-1.5 rounded-lg border border-slate-200 transition-colors"
                        title="طباعة أمر الشراء"
                      >
                        <Printer className="w-4 h-4" />
                      </button>
                      <button
                        className="text-indigo-600 hover:text-indigo-800 bg-indigo-50 p-1.5 rounded-lg border border-indigo-100 transition-colors"
                        title="التفاصيل"
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* NEW PO MODAL */}
      <AnimatePresence>
        {isNewModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-3xl shadow-2xl max-w-2xl w-full overflow-hidden flex flex-col max-h-[90vh]"
            >
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50">
                <div className="flex items-center gap-3">
                  <div className="bg-indigo-100 p-2 rounded-xl">
                    <Package className="w-5 h-5 text-indigo-600" />
                  </div>
                  <h3 className="text-lg font-black text-slate-800">إنشاء أمر شراء جديد</h3>
                </div>
                <button
                  onClick={() => setIsNewModalOpen(false)}
                  className="p-2 hover:bg-slate-200 rounded-full transition-colors"
                >
                  <X className="w-5 h-5 text-slate-500" />
                </button>
              </div>

              <div className="p-6 flex-1 overflow-y-auto space-y-6">
                <div>
                  <label className="block text-sm font-bold text-slate-700 mb-2">اختر المورد</label>
                  <select
                    value={newPoSupplier}
                    onChange={e => setNewPoSupplier(Number(e.target.value))}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-3 focus:ring-2 focus:ring-indigo-500 outline-none font-bold text-slate-800"
                  >
                    {suppliers.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.name} - {s.company}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="border border-slate-200 rounded-2xl p-4 bg-slate-50 space-y-4">
                  <h4 className="text-sm font-black text-slate-800">
                    إضافة منتجات (دعم الباركود وتاريخ الصلاحية)
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
                    <input
                      type="text"
                      placeholder="الباركود (اختياري)"
                      value={newItemForm.barcode}
                      onChange={e => handleBarcodeChange(e.target.value)}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-mono"
                      autoFocus
                    />
                    <div className="relative col-span-2">
                      <input
                        type="text"
                        placeholder="اسم المنتج (ابحث أو اكتب)"
                        list="productsList"
                        value={newItemForm.productName}
                        onChange={e => {
                          const val = e.target.value;
                          const found = products.find(p => p.name === val);
                          setNewItemForm({
                            ...newItemForm,
                            productName: val,
                            barcode: found ? found.barcode : newItemForm.barcode,
                            unitPrice: found ? found.buyPrice.toString() : newItemForm.unitPrice,
                          });
                        }}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                      />
                      <datalist id="productsList">
                        {products.map(p => (
                          <option key={p.id} value={p.name} />
                        ))}
                      </datalist>
                    </div>
                    <input
                      type="number"
                      placeholder="الكمية"
                      value={newItemForm.qty}
                      onChange={e => setNewItemForm({ ...newItemForm, qty: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500 font-bold text-slate-800"
                    />
                    <input
                      type="number"
                      placeholder="سعر الوحدة"
                      value={newItemForm.unitPrice}
                      onChange={e => setNewItemForm({ ...newItemForm, unitPrice: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3">
                    <div className="flex items-center gap-2">
                      <label className="text-xs font-bold text-slate-500">
                        تاريخ الصلاحية (اختياري):
                      </label>
                      <input
                        type="date"
                        value={newItemForm.expiryDate}
                        onChange={e =>
                          setNewItemForm({ ...newItemForm, expiryDate: e.target.value })
                        }
                        className="flex-1 bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm outline-none focus:border-indigo-500"
                      />
                    </div>
                  </div>
                  <button
                    onClick={handleAddItem}
                    className="w-full py-2.5 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-xl text-sm transition-colors flex items-center justify-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    إضافة للقائمة
                  </button>
                </div>

                {newPoItems.length > 0 && (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden">
                    <table className="w-full text-right text-sm">
                      <thead className="bg-slate-100 text-slate-600 text-xs">
                        <tr>
                          <th className="p-3 font-bold">المنتج</th>
                          <th className="p-3 font-bold">الكمية</th>
                          <th className="p-3 font-bold">السعر</th>
                          <th className="p-3 font-bold">المجموع</th>
                          <th className="p-3 font-bold"></th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {newPoItems.map((item, idx) => (
                          <tr key={idx} className="bg-white">
                            <td className="p-3 font-bold text-slate-800">
                              {item.productName}
                              {item.barcode && (
                                <span className="block text-[10px] text-slate-400 font-mono font-normal">
                                  [{item.barcode}]
                                </span>
                              )}
                              {item.expiryDate && (
                                <span className="block text-[10px] text-rose-500 font-bold">
                                  صلاحية: {item.expiryDate}
                                </span>
                              )}
                            </td>
                            <td className="p-3">{item.qty}</td>
                            <td className="p-3">{formatDZD(item.unitPrice)}</td>
                            <td className="p-3 font-bold text-indigo-600">
                              {formatDZD(item.qty * item.unitPrice)}
                            </td>
                            <td className="p-3 text-left">
                              <button
                                onClick={() =>
                                  setNewPoItems(newPoItems.filter((_, i) => i !== idx))
                                }
                                className="text-rose-500 hover:bg-rose-50 p-1.5 rounded-lg transition-colors"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <div className="bg-indigo-50 p-4 border-t border-indigo-100 flex justify-between items-center">
                      <span className="font-bold text-indigo-900">المجموع الكلي:</span>
                      <span className="font-black text-xl text-indigo-700">
                        {formatDZD(
                          newPoItems.reduce((sum, item) => sum + item.qty * item.unitPrice, 0)
                        )}
                      </span>
                    </div>
                  </div>
                )}
              </div>

              <div className="p-6 border-t border-slate-100 bg-white space-y-4">
                <label className="flex items-center gap-3 cursor-pointer p-3 bg-emerald-50 text-emerald-800 rounded-xl border border-emerald-200 w-full">
                  <input
                    type="checkbox"
                    checked={syncWithInventory}
                    onChange={e => setSyncWithInventory(e.target.checked)}
                    className="w-5 h-5 rounded border-emerald-300 text-emerald-600 focus:ring-emerald-500"
                  />
                  <div className="flex flex-col">
                    <span className="font-bold text-sm">
                      استلام البضاعة فوراً وتحديث المخزون (Sync Inventory)
                    </span>
                    <span className="text-xs text-emerald-600/80">
                      سيتم إضافة الكميات مباشرة إلى رصيد المستودع (Warehouse)
                    </span>
                  </div>
                </label>

                <button
                  onClick={handleSubmitPO}
                  className="w-full py-3.5 bg-indigo-600 hover:bg-indigo-700 text-white font-black rounded-xl shadow-md transition-colors"
                >
                  حفظ واعتماد الأمر
                </button>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

```


===== FILE: src/modules/Purchases/Suppliers/SupplierGrid.tsx (332 lines) =====
```typescript
import React, { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import {
  Search,
  Plus,
  ArrowUpDown,
  MoreVertical,
  Edit2,
  Download,
  Filter,
  Archive,
} from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import { formatDZD } from '../../../shared/utils/format';

interface SupplierGridProps {
  suppliers: Supplier[];
  searchQuery: string;
  onSearchChange: (query: string) => void;
  selectedRows: Set<string>;
  onRowSelect: (id: string) => void;
  onSelectAll: (isAllSelected: boolean) => void;
  onRowClick: (id: string) => void;
  onAddClick: () => void;
  onEditClick: (supplier: Supplier) => void;
  onDeleteClick: (id: string) => void;
}

const SupplierGrid = React.memo(function SupplierGrid({
  suppliers,
  searchQuery,
  onSearchChange,
  selectedRows,
  onRowSelect,
  onSelectAll,
  onRowClick,
  onAddClick,
  onEditClick,
  onDeleteClick,
}: SupplierGridProps) {
  const [sortConfig, setSortConfig] = useState<{
    key: keyof Supplier;
    direction: 'asc' | 'desc';
  } | null>(null);
  const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
  const [showFilters, setShowFilters] = useState(false);
  const [filterCategory, setFilterCategory] = useState('All');
  const [filterStatus, setFilterStatus] = useState('All');

  const sortedSuppliers = useMemo(() => {
    let sortable = suppliers.filter(s => !s.isArchived);

    if (filterCategory !== 'All') sortable = sortable.filter(s => s.category === filterCategory);
    if (filterStatus !== 'All') sortable = sortable.filter(s => s.status === filterStatus);

    const config = sortConfig;
    if (config) {
      sortable.sort((a, b) => {
        const valA = a[config.key];
        const valB = b[config.key];
        if (valA === undefined || valB === undefined) return 0;
        if (valA < valB) return config.direction === 'asc' ? -1 : 1;
        if (valA > valB) return config.direction === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return sortable;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suppliers, sortConfig]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.2 }}
      className="bg-white/60 dark:bg-slate-900/60 backdrop-blur-2xl rounded-3xl border border-white/50 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden relative z-10"
    >
      {selectedRows.size > 0 ? (
        <div className="p-4 border-b border-primary/20 bg-primary/5 dark:bg-primary/10 flex items-center justify-between gap-4 transition-all">
          <span className="text-primary font-bold px-2">{selectedRows.size} موردين محددين</span>
          <div className="flex gap-2">
            <button
              onClick={() => {
                const csvContent =
                  'data:text/csv;charset=utf-8,' +
                  'ID,Name,Phone,Category,Balance\n' +
                  suppliers
                    .filter(s => selectedRows.has(String(s.id)))
                    .map(e => `${e.id},${e.name},${e.phone},${e.category},${e.outstandingBalance}`)
                    .join('\n');
                const encodedUri = encodeURI(csvContent);
                const link = document.createElement('a');
                link.setAttribute('href', encodedUri);
                link.setAttribute('download', 'suppliers_export.csv');
                document.body.appendChild(link);
                link.click();
              }}
              className="flex items-center gap-2 bg-white dark:bg-slate-800 text-primary px-4 py-2 rounded-lg text-sm font-bold border border-primary/20 hover:bg-primary/5 shadow-sm"
            >
              <Download className="w-4 h-4" /> تصدير CSV
            </button>
            <button
              onClick={() => {
                if (window.confirm('هل أنت متأكد من أرشفة الموردين المحددين؟')) {
                  Array.from(selectedRows).forEach(id => onDeleteClick(id));
                  onSelectAll(true); // trigger unselect all
                }
              }}
              className="flex items-center gap-2 bg-orange-100 text-orange-600 px-4 py-2 rounded-lg text-sm font-bold hover:bg-orange-200 border border-orange-200 shadow-sm"
            >
              <Archive className="w-4 h-4" /> أرشفة جماعية
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 flex flex-col md:flex-row justify-between gap-4">
          <div className="flex gap-2 w-full md:max-w-md">
            <div className="relative w-full group">
              <Search className="w-5 h-5 text-slate-400 absolute top-3 right-3 transition-colors group-focus-within:text-primary" />
              <input
                type="text"
                value={searchQuery}
                onChange={_e => onSearchChange(e.target.value)}
                className="bg-slate-100/50 dark:bg-slate-950/50 backdrop-blur-md border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white text-sm rounded-xl block w-full pr-10 p-2.5 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all shadow-sm"
                placeholder="البحث عن مورد..."
                dir="rtl"
              />
            </div>
            <button
              onClick={() => setShowFilters(!showFilters)}
              className={`flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-sm font-bold border shadow-sm transition-all ${showFilters ? 'bg-primary/10 border-primary/20 text-primary' : 'bg-slate-100/50 dark:bg-slate-800/50 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'}`}
            >
              <Filter className="w-4 h-4" /> تصفية
            </button>
          </div>
          <button
            onClick={onAddClick}
            className="flex items-center justify-center gap-2 bg-gradient-to-r from-primary to-emerald-500 hover:from-emerald-600 hover:to-primary text-white px-5 py-2.5 rounded-xl text-sm font-bold shadow-lg shadow-primary/20 transition-all hover:scale-105 active:scale-95"
          >
            <Plus className="w-5 h-5" /> إضافة مورد
          </button>
        </div>
      )}

      {/* Advanced Filters Panel */}
      {showFilters && selectedRows.size === 0 && (
        <div className="p-4 bg-slate-50 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex gap-4 animate-in slide-in-from-top-2">
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1">الفئة</label>
            <select
              value={filterCategory}
              onChange={e => setFilterCategory(e.target.value)}
              className="p-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 outline-none"
            >
              <option value="All">الجميع</option>
              <option value="General Groceries">مواد غذائية عامة</option>
              <option value="Dairy & Cheese">ألبان وأجبان</option>
              <option value="Meat & Poultry">لحوم ودواجن</option>
              <option value="Beverages & Juices">مشروبات وعصائر</option>
              <option value="Cleaning & Personal Care">منظفات وعناية شخصية</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-500 mb-1">الحالة</label>
            <select
              value={filterStatus}
              onChange={e => setFilterStatus(e.target.value)}
              className="p-2 border border-slate-300 dark:border-slate-700 rounded-lg text-sm bg-white dark:bg-slate-900 outline-none"
            >
              <option value="All">الجميع</option>
              <option value="Active">نشط</option>
              <option value="Inactive">غير نشط</option>
              <option value="On Hold">معلق</option>
            </select>
          </div>
        </div>
      )}

      <div className="overflow-x-auto min-h-[400px]">
        <table className="w-full text-sm text-right text-slate-600 dark:text-slate-300 border-collapse">
          <thead className="bg-slate-100/50 dark:bg-slate-900/50 border-b border-slate-200/50 dark:border-slate-800 text-slate-500 backdrop-blur-md">
            <tr>
              // eslint-disable-next-line unused-imports/no-unused-vars // eslint-disable-next-line
              unused-imports/no-unused-vars
              <th className="p-4 w-4 rounded-tr-2xl">
                <input
                  type="checkbox"
                  checked={suppliers.length > 0 && selectedRows.size === suppliers.length}
                  onChange={_e => onSelectAll(selectedRows.size === suppliers.length)}
                  className="w-4 h-4 rounded text-primary focus:ring-primary"
                />
              </th>
              <th
                className="px-6 py-5 cursor-pointer hover:text-slate-800 transition-colors"
                onClick={() =>
                  setSortConfig({
                    key: 'name',
                    direction: sortConfig?.direction === 'asc' ? 'desc' : 'asc',
                  })
                }
              >
                المورد <ArrowUpDown className="w-3 h-3 inline" />
              </th>
              <th className="px-6 py-5">الفئة</th>
              <th className="px-6 py-5">الرصيد المستحق</th>
              <th className="px-6 py-5">الحالة</th>
              <th className="px-6 py-5 text-center rounded-tl-2xl">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {sortedSuppliers.map(sup => (
              <tr
                key={sup.id}
                className="group border-b border-slate-100 dark:border-slate-800/50 hover:bg-white dark:hover:bg-slate-800 transition-all duration-300 hover:shadow-[0_4px_20px_-4px_rgba(0,0,0,0.1)] relative"
              >
                <td className="p-4">
                  <input
                    type="checkbox"
                    checked={selectedRows.has(String(sup.id))}
                    onChange={() => onRowSelect(String(sup.id))}
                    className="w-4 h-4 rounded text-primary focus:ring-primary"
                  />
                </td>
                <td className="px-6 py-4 cursor-pointer" onClick={() => onRowClick(String(sup.id))}>
                  <div className="flex items-center gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-teal-100 to-emerald-100 dark:from-teal-950 dark:to-emerald-950 text-primary dark:text-teal-400 flex items-center justify-center font-black text-lg shadow-inner group-hover:scale-110 transition-transform duration-300">
                      {sup.name.charAt(0)}
                    </div>
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white flex items-center gap-2 text-base">
                        {sup.name}
                        {sup.tags &&
                          sup.tags.length > 0 &&
                          sup.tags.slice(0, 2).map((t: string, idx: number) => (
                            <span
                              key={idx}
                              className="bg-teal-50 dark:bg-teal-950/30 border border-teal-150/55 dark:border-teal-900/50 text-teal-600 dark:text-teal-400 text-[10px] px-2 py-0.5 rounded-full font-bold"
                            >
                              {t}
                            </span>
                          ))}
                        {sup.tags && sup.tags.length > 2 && (
                          <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] px-2 py-0.5 rounded-full font-bold">
                            +{sup.tags.length - 2}
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-slate-500 mt-0.5">{sup.phone}</p>
                    </div>
                  </div>
                </td>
                <td className="px-6 py-4">{sup.category}</td>
                <td className="px-6 py-4 font-bold text-red-500">
                  {sup.outstandingBalance > 0 ? (
                    `${formatDZD(sup.outstandingBalance)}`
                  ) : (
                    <span className="text-slate-400">0 دج</span>
                  )}
                </td>
                <td className="px-6 py-4">
                  <span
                    className={`px-2 py-1 text-xs rounded-full ${sup.status === 'Active' ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'}`}
                  >
                    {sup.status === 'Active' ? 'نشط' : 'غير نشط'}
                  </span>
                </td>
                <td className="px-6 py-4 text-center relative">
                  <button
                    onClick={_e => {
                      e.stopPropagation();
                      setActiveMenuId(activeMenuId === String(sup.id) ? null : String(sup.id));
                    }}
                    className="p-2 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-full"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                  {/* القائمة المنسدلة للإجراءات */}
                  {activeMenuId === String(sup.id) && (
                    <motion.div
                      initial={{ opacity: 0, scale: 0.95 }}
                      animate={{ opacity: 1, scale: 1 }}
                      className="absolute left-6 top-10 w-36 bg-white/90 dark:bg-slate-800/90 backdrop-blur-xl shadow-2xl border border-slate-200/50 dark:border-slate-700/50 rounded-xl z-20 overflow-hidden"
                    >
                      <button
                        onClick={_e => {
                          e.stopPropagation();
                          onEditClick(sup);
                          setActiveMenuId(null);
                        }}
                        className="w-full text-right px-4 py-3 text-sm hover:bg-slate-50 dark:hover:bg-slate-700/50 flex items-center gap-3 font-bold transition-colors"
                      >
                        <Edit2 className="w-4 h-4 text-primary" /> تعديل
                      </button>
                      <button
                        onClick={_e => {
                          e.stopPropagation();
                          onDeleteClick(String(sup.id));
                          setActiveMenuId(null);
                        }}
                        className="w-full text-right px-4 py-3 text-sm hover:bg-orange-50 dark:hover:bg-orange-900/20 text-orange-600 flex items-center gap-3 font-bold transition-colors"
                      >
                        <Archive className="w-4 h-4" /> أرشفة
                      </button>
                    </motion.div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 flex justify-between items-center bg-slate-50 dark:bg-slate-900 rounded-b-xl">
        <span className="text-sm text-slate-500">
          عرض {sortedSuppliers.length} من {suppliers.length} مورد
        </span>
        <div className="flex gap-2">
          <button className="px-3 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sm">
            السابق
          </button>
          <button className="px-3 py-1 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-sm">
            التالي
          </button>
        </div>
      </div>
    </motion.div>
  );
});

export default SupplierGrid;

```


===== FILE: src/modules/Purchases/Suppliers/SupplierKPIStrip.tsx (182 lines) =====
```typescript
import React, { useMemo } from 'react';
import { TrendingDown, ShoppingCart, Building2, AlertCircle, CheckCircle2 } from 'lucide-react';
import type { Supplier } from '../../../data/procurementTypes';
import {
  calcTotalDebt,
  calcActiveSuppliers,
  calcMonthlySpend,
  calcOverdueCount,
  calcMonthlySpendTrend,
} from '../../../utils/supplierUtils';
import { useStore } from '../../../store/useStore';
import { formatDZD } from '../../../shared/utils/format';

interface Props {
  suppliers: Supplier[];
}

function SparkLine({ values }: { values: number[] }) {
  if (!values || values.length < 2) return null;
  const max = Math.max(...values, 1);
  const points = values
    .map((v, i) => {
      const x = (i / (values.length - 1)) * 80;
      const y = 24 - (v / max) * 20;
      return `${x},${y}`;
    })
    .join(' ');
  return (
    <svg width="80" height="28" className="opacity-70">
      <polyline
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

const SupplierKPIStrip = React.memo(function SupplierKPIStrip({ suppliers }: Props) {
  const purchaseOrders = useStore(state => state.purchaseOrders);
  const supplierInvoices = useStore(state => state.supplierInvoices);

  const totalDebt = useMemo(() => calcTotalDebt(suppliers), [suppliers]);
  const { active, total } = useMemo(() => calcActiveSuppliers(suppliers), [suppliers]);
  const monthlySpend = useMemo(
    () => calcMonthlySpend(purchaseOrders, supplierInvoices),
    [purchaseOrders, supplierInvoices]
  );
  const overdueCount = useMemo(
    () => calcOverdueCount(suppliers, supplierInvoices),
    [suppliers, supplierInvoices]
  );
  const trend = useMemo(() => calcMonthlySpendTrend(purchaseOrders, 6), [purchaseOrders]);

  const prevMonthSpend = trend[trend.length - 2] || 0;
  const spendChange =
    prevMonthSpend > 0 ? Math.round(((monthlySpend - prevMonthSpend) / prevMonthSpend) * 100) : 0;

  const kpis = [
    {
      label: 'إجمالي المستحقات',
      value: formatDZD(totalDebt),
      sub: `على ${suppliers.filter(s => (s.debt || s.outstandingBalance || 0) > 0).length} موردين`,
      icon: TrendingDown,
      iconBg: 'bg-rose-100 dark:bg-rose-900/30',
      iconColor: 'text-rose-600 dark:text-rose-400',
      borderColor: 'border-rose-100 dark:border-rose-900/30',
      gradBg: 'from-white to-rose-50/40 dark:from-slate-800 dark:to-rose-900/10',
      badge:
        totalDebt > 0
          ? {
              label: 'مديونية',
              color: 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300',
            }
          : null,
      sparkColor: 'text-rose-300',
      spark: null as number[] | null,
    },
    {
      label: 'مشتريات الشهر',
      value: monthlySpend > 0 ? formatDZD(monthlySpend) : '—',
      sub:
        spendChange !== 0
          ? `${spendChange > 0 ? '+' : ''}${spendChange}% عن الشهر السابق`
          : 'أول شهر في النظام',
      icon: ShoppingCart,
      iconBg: 'bg-teal-100 dark:bg-teal-900/30',
      iconColor: 'text-primary dark:text-teal-400',
      borderColor: 'border-teal-100 dark:border-teal-900/30',
      gradBg: 'from-white to-teal-50/40 dark:from-slate-800 dark:to-teal-900/10',
      badge:
        spendChange !== 0
          ? {
              label: spendChange > 0 ? `↑ ${spendChange}%` : `↓ ${Math.abs(spendChange)}%`,
              color:
                spendChange > 0 ? 'bg-rose-100 text-rose-700' : 'bg-emerald-100 text-emerald-700',
            }
          : null,
      sparkColor: 'text-teal-400',
      spark: trend,
    },
    {
      label: 'الموردون النشطون',
      value: `${active} / ${total}`,
      sub: `${total > 0 ? Math.round((active / total) * 100) : 0}% نسبة النشاط`,
      icon: Building2,
      iconBg: 'bg-emerald-100 dark:bg-emerald-900/30',
      iconColor: 'text-emerald-600 dark:text-emerald-400',
      borderColor: 'border-emerald-100 dark:border-emerald-900/30',
      gradBg: 'from-white to-emerald-50/40 dark:from-slate-800 dark:to-emerald-900/10',
      badge: null,
      sparkColor: 'text-emerald-400',
      spark: null as number[] | null,
    },
    {
      label: 'فواتير متأخرة',
      value: overdueCount.toString(),
      sub: overdueCount === 0 ? 'لا توجد فواتير متأخرة ✓' : `${overdueCount} فاتورة تستحق التسوية`,
      icon: overdueCount === 0 ? CheckCircle2 : AlertCircle,
      iconBg:
        overdueCount === 0
          ? 'bg-emerald-100 dark:bg-emerald-900/30'
          : 'bg-amber-100 dark:bg-amber-900/30',
      iconColor: overdueCount === 0 ? 'text-emerald-600' : 'text-amber-600',
      borderColor: overdueCount === 0 ? 'border-emerald-100' : 'border-amber-100',
      gradBg:
        overdueCount === 0
          ? 'from-white to-emerald-50/40 dark:from-slate-800 dark:to-emerald-900/10'
          : 'from-white to-amber-50/40 dark:from-slate-800 dark:to-amber-900/10',
      badge:
        overdueCount > 0 ? { label: 'يحتاج مراجعة', color: 'bg-amber-100 text-amber-700' } : null,
      sparkColor: 'text-amber-400',
      spark: null as number[] | null,
    },
  ];

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {kpis.map((kpi, i) => (
        <div
          key={i}
          className={`bg-gradient-to-br ${kpi.gradBg} border ${kpi.borderColor} rounded-2xl p-5 shadow-sm hover:shadow-md transition-all duration-300 hover:-translate-y-0.5 flex flex-col gap-3`}
        >
          <div className="flex items-center justify-between">
            <div className={`p-2.5 ${kpi.iconBg} rounded-xl`}>
              <kpi.icon className={`w-5 h-5 ${kpi.iconColor}`} />
            </div>
            {kpi.badge && (
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${kpi.badge.color}`}>
                {kpi.badge.label}
              </span>
            )}
          </div>
          <div>
            <p className="text-[10px] font-bold text-slate-500 dark:text-slate-400 uppercase tracking-wider mb-1">
              {kpi.label}
            </p>
            <p className="text-xl font-black text-slate-800 dark:text-white font-mono leading-none">
              {kpi.value}
            </p>
          </div>
          <div className="flex items-end justify-between">
            <p className="text-[11px] text-slate-400 dark:text-slate-500 font-semibold leading-tight flex-1">
              {kpi.sub}
            </p>
            {kpi.spark && (
              <span className={kpi.sparkColor}>
                <SparkLine values={kpi.spark} />
              </span>
            )}
          </div>
        </div>
      ))}
    </div>
  );
});

export default SupplierKPIStrip;

```
