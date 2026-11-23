import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Receipt,
  Search,
  Eye,
  RefreshCw,
  AlertCircle,
  TrendingUp,
  CreditCard,
  Banknote,
  History,
  FileText,
  CornerDownLeft,
  Printer,
  CloudOff,
  Download,
} from 'lucide-react';
import { apiFetch } from '../../../api/client';
import type { ErpDocument } from '../../../shared/types';
import { formatDZD } from '../../../shared/utils/format';
import { db } from '../../../db/database';
import { Card } from '../../../shared/components/ui/Card';
import { InvoiceDetailsModal } from './InvoiceDetailsModal';
import { exportInvoicesListToCsv } from '../utils/exportInvoicesCsv';
import { useStore } from '../../../store/useStore';
import toast from 'react-hot-toast';

interface InvoicesTabProps {
  filters?: { from: string; to: string };
  searchQuery?: string;
}

function extractSearchBlob(doc: ErpDocument): string {
  let detailsText = '';
  if (doc.details) {
    if (typeof doc.details === 'string') {
      detailsText = doc.details;
    } else if (Array.isArray(doc.details)) {
      detailsText = (doc.details as Array<{ name?: string; barcode?: string }>)
        .map(item => `${item?.name ?? ''} ${item?.barcode ?? ''}`)
        .join(' ');
    } else {
      try {
        detailsText = JSON.stringify(doc.details);
      } catch {
        detailsText = '';
      }
    }
  }
  return `${doc.id} ${doc.customerName ?? ''} ${doc.cashier ?? ''} ${detailsText}`.toLowerCase();
}

export function InvoicesTab({ filters, searchQuery: externalSearch = '' }: InvoicesTabProps) {
  const [documents, setDocuments] = useState<ErpDocument[]>([]);
  const [offlineDocIds, setOfflineDocIds] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [internalSearch, setInternalSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'sale' | 'return'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'posted' | 'cancelled'>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 15;

  const [selectedDoc, setSelectedDoc] = useState<ErpDocument | null>(null);
  const [showDetailsModal, setShowDetailsModal] = useState(false);
  const [autoPrintModal, setAutoPrintModal] = useState(false);

  const effectiveSearch = (externalSearch || internalSearch).trim().toLowerCase();
  const filterResetKey = `${filters?.from ?? ''}|${filters?.to ?? ''}|${effectiveSearch}|${typeFilter}|${statusFilter}`;
  const [prevFilterResetKey, setPrevFilterResetKey] = useState(filterResetKey);

  if (filterResetKey !== prevFilterResetKey) {
    setPrevFilterResetKey(filterResetKey);
    if (currentPage !== 1) {
      setCurrentPage(1);
    }
  }

  const fetchDocuments = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // 1. Fetch server documents
      const serverDocs = await apiFetch<ErpDocument[]>('/api/documents?excludeCarts=1').catch(
        () => []
      );

      // 2. Fetch local Dexie documents
      let localDocs: ErpDocument[] = [];
      try {
        localDocs = await db.documents.toArray();
      } catch {
        localDocs = [];
      }

      // Track which IDs are solely local (unsynced)
      const serverIds = new Set(serverDocs.map(d => d.id));
      const offlineIds = new Set<string>();

      const mergedMap = new Map<string, ErpDocument>();
      for (const doc of serverDocs) {
        mergedMap.set(doc.id, doc);
      }
      for (const doc of localDocs) {
        if (!serverIds.has(doc.id)) {
          offlineIds.add(doc.id);
        }
        if (!mergedMap.has(doc.id)) {
          mergedMap.set(doc.id, doc);
        }
      }

      const mergedList = Array.from(mergedMap.values());
      // Sort newest first
      mergedList.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

      setDocuments(mergedList);
      setOfflineDocIds(offlineIds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تحميل قائمة الفواتير');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchDocuments();
  }, [fetchDocuments]);

  // Pre-indexed search map for fast filtering
  const searchIndexMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const doc of documents) {
      map.set(doc.id, extractSearchBlob(doc));
    }
    return map;
  }, [documents]);

  // Filtered documents
  const filteredDocuments = useMemo(() => {
    return documents.filter(doc => {
      // Date filter
      if (filters?.from && filters?.to) {
        const docDateStr = (doc.date || '').slice(0, 10);
        if (docDateStr) {
          if (docDateStr < filters.from || docDateStr > filters.to) {
            return false;
          }
        }
      }

      // Type filter
      if (typeFilter !== 'all') {
        if (typeFilter === 'sale' && doc.type !== 'sale') return false;
        if (typeFilter === 'return' && doc.type !== 'return') return false;
      }

      // Status filter
      if (statusFilter !== 'all') {
        const isCancelled =
          doc.status === 'cancelled' || doc.status === 'ملغاة' || doc.isVoided === true;
        if (statusFilter === 'posted' && isCancelled) return false;
        if (statusFilter === 'cancelled' && !isCancelled) return false;
      }

      // Search query
      if (effectiveSearch) {
        const blob = searchIndexMap.get(doc.id) ?? '';
        if (!blob.includes(effectiveSearch)) {
          return false;
        }
      }

      return true;
    });
  }, [documents, filters, typeFilter, statusFilter, effectiveSearch, searchIndexMap]);

  // Financial KPIs for filtered set
  const stats = useMemo(() => {
    let salesTotal = 0;
    let returnsTotal = 0;
    let countSales = 0;
    let countReturns = 0;

    for (const d of filteredDocuments) {
      const isCancelled = d.status === 'cancelled' || d.status === 'ملغاة' || d.isVoided === true;
      if (isCancelled) continue;

      const amt = Number(d.amount || 0);
      if (d.type === 'return') {
        returnsTotal += Math.abs(amt);
        countReturns++;
      } else {
        salesTotal += Math.abs(amt);
        countSales++;
      }
    }

    return {
      salesTotal,
      returnsTotal,
      netTotal: salesTotal - returnsTotal,
      countSales,
      countReturns,
      totalInvoices: filteredDocuments.length,
    };
  }, [filteredDocuments]);

  // Pagination
  const totalPages = Math.max(1, Math.ceil(filteredDocuments.length / itemsPerPage));
  const paginatedDocs = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredDocuments.slice(start, start + itemsPerPage);
  }, [filteredDocuments, currentPage]);

  const handleOpenDetails = (doc: ErpDocument, autoPrint = false) => {
    setSelectedDoc(doc);
    setAutoPrintModal(autoPrint);
    setShowDetailsModal(true);
  };

  const handleCancelInvoice = async (doc: ErpDocument, supervisorPin?: string) => {
    try {
      const idempotencyKey = crypto.randomUUID();
      await useStore.getState().cancelInvoice(doc.id, {
        idempotencyKey,
        reason: 'إلغاء الفاتورة من شاشة التقارير',
        ...(supervisorPin ? { supervisorPin } : {}),
      });
      toast.success('تم إلغاء الفاتورة وإعادة البضاعة للمخزن بنجاح');
      setShowDetailsModal(false);
      await fetchDocuments();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'فشل إلغاء الفاتورة');
    }
  };

  const getPaymentMethodInfo = (doc: ErpDocument) => {
    let method = 'cash';
    if (doc.metadata) {
      try {
        const meta =
          typeof doc.metadata === 'string'
            ? JSON.parse(doc.metadata)
            : (doc.metadata as Record<string, unknown>);
        if (meta?.paymentMethod) {
          method = String(meta.paymentMethod);
        }
      } catch {
        // ignore
      }
    }

    if (method === 'card') {
      return { label: 'بطاقة', icon: CreditCard, color: 'text-blue-600 bg-blue-50' };
    }
    if (method === 'credit') {
      return { label: 'دين (آجل)', icon: History, color: 'text-amber-600 bg-amber-50' };
    }
    return { label: 'نقدي', icon: Banknote, color: 'text-emerald-600 bg-emerald-50' };
  };

  return (
    <div className="space-y-6">
      {/* 1. Quick Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <Card className="p-4 !rounded-2xl border border-slate-100 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-1">صافي المبيعات</p>
            <h4 className="text-2xl font-black text-indigo-700">{formatDZD(stats.netTotal)}</h4>
            <p className="text-[11px] text-slate-400 mt-0.5">بعد خصم المرتجعات</p>
          </div>
          <div className="p-3 bg-indigo-50 text-indigo-600 rounded-2xl">
            <TrendingUp className="w-6 h-6" />
          </div>
        </Card>

        <Card className="p-4 !rounded-2xl border border-slate-100 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-1">إجمالي المبيعات</p>
            <h4 className="text-2xl font-black text-emerald-600">{formatDZD(stats.salesTotal)}</h4>
            <p className="text-[11px] text-slate-400 mt-0.5">{stats.countSales} فاتورة بيع</p>
          </div>
          <div className="p-3 bg-emerald-50 text-emerald-600 rounded-2xl">
            <Receipt className="w-6 h-6" />
          </div>
        </Card>

        <Card className="p-4 !rounded-2xl border border-slate-100 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-1">المرتجعات</p>
            <h4 className="text-2xl font-black text-rose-600">{formatDZD(stats.returnsTotal)}</h4>
            <p className="text-[11px] text-slate-400 mt-0.5">{stats.countReturns} عملية استرجاع</p>
          </div>
          <div className="p-3 bg-rose-50 text-rose-600 rounded-2xl">
            <CornerDownLeft className="w-6 h-6" />
          </div>
        </Card>

        <Card className="p-4 !rounded-2xl border border-slate-100 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold text-slate-500 mb-1">عدد الفواتير المعروضة</p>
            <h4 className="text-2xl font-black text-slate-800">{stats.totalInvoices}</h4>
            <p className="text-[11px] text-slate-400 mt-0.5">في النطاق المحدد</p>
          </div>
          <div className="p-3 bg-slate-100 text-slate-600 rounded-2xl">
            <FileText className="w-6 h-6" />
          </div>
        </Card>
      </div>

      {/* 2. Search & Filter Bar */}
      <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 flex-1 min-w-[280px]">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-3 pointer-events-none" />
            <input
              type="text"
              value={internalSearch}
              onChange={e => {
                setInternalSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="البحث برقم الفاتورة، اسم العميل، الكاشير، أو المنتج..."
              className="w-full pr-9 pl-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium focus:ring-2 focus:ring-indigo-500 outline-none"
            />
          </div>

          {/* Type Filter */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              onClick={() => {
                setTypeFilter('all');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                typeFilter === 'all'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              الكل
            </button>
            <button
              onClick={() => {
                setTypeFilter('sale');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                typeFilter === 'sale'
                  ? 'bg-white text-indigo-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              مبيعات
            </button>
            <button
              onClick={() => {
                setTypeFilter('return');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                typeFilter === 'return'
                  ? 'bg-white text-rose-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              مرتجعات
            </button>
          </div>

          {/* Status Filter */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              onClick={() => {
                setStatusFilter('all');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                statusFilter === 'all'
                  ? 'bg-white text-slate-800 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              كافة الحالات
            </button>
            <button
              onClick={() => {
                setStatusFilter('posted');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                statusFilter === 'posted'
                  ? 'bg-white text-emerald-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              مكتملة
            </button>
            <button
              onClick={() => {
                setStatusFilter('cancelled');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition-colors ${
                statusFilter === 'cancelled'
                  ? 'bg-white text-rose-700 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              ملغاة
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => exportInvoicesListToCsv(filteredDocuments, stats)}
            disabled={loading || filteredDocuments.length === 0}
            className="flex items-center gap-1.5 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold transition-colors shadow-sm disabled:opacity-50"
            title="تصدير السجل إلى Excel / CSV"
          >
            <Download className="w-4 h-4" />
            <span>تصدير CSV</span>
          </button>

          <button
            onClick={fetchDocuments}
            disabled={loading}
            className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-600 hover:bg-slate-100 transition-colors shadow-sm disabled:opacity-50"
            title="تحديث القائمة"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* 3. Invoices Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="p-12 flex flex-col items-center justify-center text-slate-400">
            <RefreshCw className="w-8 h-8 animate-spin mb-3 text-indigo-500" />
            <p className="font-bold text-sm">جاري تحميل سجل الفواتير...</p>
          </div>
        ) : error ? (
          <div className="p-8 text-center text-rose-600">
            <AlertCircle className="w-8 h-8 mx-auto mb-2 text-rose-500" />
            <p className="font-bold">{error}</p>
            <button
              onClick={fetchDocuments}
              className="mt-4 px-4 py-2 bg-rose-50 text-rose-700 font-bold rounded-xl border border-rose-200 text-sm"
            >
              إعادة المحاولة
            </button>
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="p-12 text-center text-slate-400">
            <Receipt className="w-12 h-12 mx-auto mb-3 text-slate-300" />
            <h4 className="text-slate-700 font-bold mb-1">لا توجد فواتير مطابقة</h4>
            <p className="text-xs text-slate-500">
              جرّب تغيير خيارات البحث، نوع الفاتورة، أو توسيع النطاق الزمني.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm text-right">
                <thead className="bg-slate-50 text-slate-500 border-b border-slate-200 font-bold">
                  <tr>
                    <th className="px-5 py-3.5">رقم الفاتورة</th>
                    <th className="px-5 py-3.5">التاريخ والوقت</th>
                    <th className="px-5 py-3.5">النوع</th>
                    <th className="px-5 py-3.5">الزبون</th>
                    <th className="px-5 py-3.5">الكاشير</th>
                    <th className="px-5 py-3.5">طريقة الدفع</th>
                    <th className="px-5 py-3.5">المبلغ</th>
                    <th className="px-5 py-3.5">الحالة</th>
                    <th className="px-5 py-3.5 text-center">الإجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedDocs.map(doc => {
                    const isReturn = doc.type === 'return';
                    const isCancelled =
                      doc.status === 'cancelled' || doc.status === 'ملغاة' || doc.isVoided === true;
                    const isOffline = offlineDocIds.has(doc.id);
                    const payment = getPaymentMethodInfo(doc);
                    const PaymentIcon = payment.icon;

                    return (
                      <tr
                        key={doc.id}
                        onClick={() => handleOpenDetails(doc)}
                        className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                      >
                        <td className="px-5 py-4 font-mono font-bold text-slate-800 flex items-center gap-2">
                          <span>{doc.id}</span>
                          {isOffline && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs">
                              <CloudOff className="w-3 h-3 text-amber-700" />
                              <span>محلي (غير متزامن)</span>
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-slate-600 font-medium text-right" dir="ltr">
                          {new Date(doc.date).toLocaleString('ar-DZ', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                        </td>
                        <td className="px-5 py-4">
                          {isReturn ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-rose-50 text-rose-700">
                              مرتجع
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700">
                              بيع
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 font-medium text-slate-800">
                          {doc.customerName || 'زبون عام'}
                        </td>
                        <td className="px-5 py-4 text-slate-600">{doc.cashier || 'Admin'}</td>
                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold ${payment.color}`}
                          >
                            <PaymentIcon className="w-3.5 h-3.5" />
                            <span>{payment.label}</span>
                          </span>
                        </td>
                        <td className="px-5 py-4 font-black">
                          <span className={isReturn ? 'text-rose-600' : 'text-slate-900'}>
                            {isReturn ? '-' : ''}
                            {formatDZD(Number(doc.amount || 0))}
                          </span>
                        </td>
                        <td className="px-5 py-4">
                          {isCancelled ? (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-slate-100 text-slate-600">
                              ملغاة
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700">
                              مكتملة
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-4 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                handleOpenDetails(doc);
                              }}
                              className="p-1.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-600 rounded-lg transition-colors"
                              title="عرض تفاصيل الفاتورة"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={e => {
                                e.stopPropagation();
                                handleOpenDetails(doc, true);
                              }}
                              className="p-1.5 bg-slate-100 hover:bg-indigo-50 hover:text-indigo-600 text-slate-600 rounded-lg transition-colors"
                              title="طباعة الفاتورة"
                            >
                              <Printer className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs font-bold text-slate-600">
                <span>
                  الصفحة {currentPage} من {totalPages} (إجمالي {filteredDocuments.length} فاتورة)
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg disabled:opacity-50 hover:bg-slate-100 transition-colors"
                  >
                    السابق
                  </button>
                  <button
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg disabled:opacity-50 hover:bg-slate-100 transition-colors"
                  >
                    التالي
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* 4. Invoice Details Modal */}
      <InvoiceDetailsModal
        isOpen={showDetailsModal}
        onClose={() => {
          setShowDetailsModal(false);
          setAutoPrintModal(false);
          setSelectedDoc(null);
        }}
        document={selectedDoc}
        onRefund={handleCancelInvoice}
        isOffline={selectedDoc ? offlineDocIds.has(selectedDoc.id) : false}
        autoPrint={autoPrintModal}
      />
    </div>
  );
}
