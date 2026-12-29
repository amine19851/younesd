import React from 'react';
import type {
  PendingMobileProductEdit,
  PendingMobileTransfer,
  PendingMobileWriteoff,
} from '../../../../api/client';
import { formatDzdFromCents } from './mobileAuditUtils';

interface MobileTransfersTabProps {
  pendingTransfers: PendingMobileTransfer[];
  processingId: number | string | null;
  transferQtyInputs: Record<number, string>;
  setTransferQtyInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  transferBatchInputs: Record<number, string>;
  setTransferBatchInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  onApproveTransfer: (tr: PendingMobileTransfer) => Promise<void>;
  onRejectTransfer: (id: number) => Promise<void>;
}

export function MobileTransfersTab({
  pendingTransfers,
  processingId,
  transferQtyInputs,
  setTransferQtyInputs,
  transferBatchInputs,
  setTransferBatchInputs,
  onApproveTransfer,
  onRejectTransfer,
}: MobileTransfersTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
      {pendingTransfers.length === 0 ? (
        <p className="text-center text-slate-500 text-sm py-8">
          لا توجد طلبات تحويل معلقة من الهاتف حالياً
        </p>
      ) : (
        pendingTransfers.map(tr => {
          const busy = processingId === `trf-${tr.id}`;
          const fromLabel = tr.from_location === 'warehouse' ? 'المستودع' : 'المحل';
          const toLabel = tr.to_location === 'warehouse' ? 'المستودع' : 'المحل';
          return (
            <div
              key={tr.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {tr.product_name || tr.barcode || `#${tr.product_id ?? tr.id}`}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-sky-100 dark:bg-sky-950/60 text-sky-800 dark:text-sky-300 text-xs font-bold">
                    {fromLabel} ← {toLabel}
                  </span>
                  {tr.is_stale_hint && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-bold">
                      تغير رصيد المصدر (عند المسح: {tr.baseline_source_stock ?? '-'} • الآن:{' '}
                      {tr.current_source_stock ?? '-'})
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500">
                  {tr.device_name || tr.device_id}
                  {tr.barcode ? ` • [${tr.barcode}]` : ''}
                  {tr.notes ? ` • ${tr.notes}` : ''}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={transferQtyInputs[tr.id] ?? String(tr.requested_quantity)}
                  onChange={e =>
                    setTransferQtyInputs(prev => ({ ...prev, [tr.id]: e.target.value }))
                  }
                  className="w-24 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold bg-white dark:bg-slate-800"
                />
                {Array.isArray(tr.available_batches) && tr.available_batches.length > 0 && (
                  <select
                    value={transferBatchInputs[tr.id] ?? tr.batch_number ?? ''}
                    onChange={e =>
                      setTransferBatchInputs(prev => ({ ...prev, [tr.id]: e.target.value }))
                    }
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs bg-white dark:bg-slate-800"
                  >
                    <option value="">FEFO تلقائي (الساري أولاً)</option>
                    {tr.available_batches.map(b => (
                      <option key={b.batchNumber} value={b.batchNumber}>
                        {b.batchNumber} ({b.expiryDate})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onApproveTransfer(tr)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  اعتماد التحويل
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRejectTransfer(tr.id)}
                  className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

interface MobileProductEditsTabProps {
  pendingProductEdits: PendingMobileProductEdit[];
  processingId: number | string | null;
  editSellInputs: Record<number, string>;
  setEditSellInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  editWholesaleInputs: Record<number, string>;
  setEditWholesaleInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  editBarcodeInputs: Record<number, string>;
  setEditBarcodeInputs: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  onApproveProductEdit: (ed: PendingMobileProductEdit) => Promise<void>;
  onRejectProductEdit: (id: number) => Promise<void>;
}

export function MobileProductEditsTab({
  pendingProductEdits,
  processingId,
  editSellInputs,
  setEditSellInputs,
  editWholesaleInputs,
  setEditWholesaleInputs,
  editBarcodeInputs,
  setEditBarcodeInputs,
  onApproveProductEdit,
  onRejectProductEdit,
}: MobileProductEditsTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
      {pendingProductEdits.length === 0 ? (
        <p className="text-center text-slate-500 text-sm py-8">
          لا توجد طلبات تعديل سعر أو باركود معلقة حالياً
        </p>
      ) : (
        pendingProductEdits.map(ed => {
          const busy = processingId === `edit-${ed.id}`;
          const currentSell =
            ed.current_sell_price_cents != null
              ? formatDzdFromCents(ed.current_sell_price_cents)
              : '-';
          const proposedSellDefault =
            ed.proposed_sell_price_cents != null ? String(ed.proposed_sell_price_cents / 100) : '';
          const proposedWholesaleDefault =
            ed.proposed_wholesale_price_cents != null
              ? String(ed.proposed_wholesale_price_cents / 100)
              : '';
          return (
            <div
              key={ed.id}
              className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50/40 dark:bg-slate-800/40 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="font-bold text-slate-800 dark:text-slate-100">
                  {ed.product_name || ed.barcode || `#${ed.product_id ?? ed.id}`}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-2">
                  <span>البيع الحالي: {currentSell}</span>
                  {ed.current_buy_price_cents != null && (
                    <span>• الشراء: {formatDzdFromCents(ed.current_buy_price_cents)}</span>
                  )}
                  {ed.proposed_additional_barcode && (
                    <span className="font-mono text-indigo-600 dark:text-indigo-400">
                      • باركود إضافي: {ed.proposed_additional_barcode}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  step="any"
                  placeholder="سعر البيع (دج)"
                  value={editSellInputs[ed.id] ?? proposedSellDefault}
                  onChange={e => setEditSellInputs(prev => ({ ...prev, [ed.id]: e.target.value }))}
                  className="w-28 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                />
                <input
                  type="number"
                  step="any"
                  placeholder="سعر الجملة (دج)"
                  value={editWholesaleInputs[ed.id] ?? proposedWholesaleDefault}
                  onChange={e =>
                    setEditWholesaleInputs(prev => ({ ...prev, [ed.id]: e.target.value }))
                  }
                  className="w-28 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                />
                <input
                  type="text"
                  placeholder="باركود بديل"
                  value={editBarcodeInputs[ed.id] ?? (ed.proposed_additional_barcode || '')}
                  onChange={e =>
                    setEditBarcodeInputs(prev => ({ ...prev, [ed.id]: e.target.value }))
                  }
                  className="w-36 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-mono bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onApproveProductEdit(ed)}
                  className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  اعتماد التعديل
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRejectProductEdit(ed.id)}
                  className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}

interface MobileWriteoffsTabProps {
  pendingWriteoffs: PendingMobileWriteoff[];
  processingId: number | string | null;
  writeoffQtyInputs: Record<string, string>;
  setWriteoffQtyInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  onApproveWriteoff: (wo: PendingMobileWriteoff) => Promise<void>;
  onRejectWriteoff: (eventId: string) => Promise<void>;
}

export function MobileWriteoffsTab({
  pendingWriteoffs,
  processingId,
  writeoffQtyInputs,
  setWriteoffQtyInputs,
  onApproveWriteoff,
  onRejectWriteoff,
}: MobileWriteoffsTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
      {pendingWriteoffs.length === 0 ? (
        <p className="text-center text-slate-500 text-sm py-8">
          لا توجد طلبات شطب تالف أو منتهي الصلاحية معلقة حالياً
        </p>
      ) : (
        pendingWriteoffs.map(wo => {
          const busy = processingId === `woff-${wo.event_id}`;
          const locLabel = wo.location === 'warehouse' ? 'المستودع' : 'المحل';
          return (
            <div
              key={wo.event_id}
              className="p-4 rounded-xl border border-rose-200/80 dark:border-rose-900/60 bg-rose-50/40 dark:bg-rose-950/20 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
            >
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-slate-800 dark:text-slate-100">
                    {wo.product_name || wo.barcode || `#${wo.product_id ?? wo.event_id}`}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 text-xs font-bold">
                    شطب تالف / منتهي ({locLabel})
                  </span>
                  {wo.batch_number && (
                    <span className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 text-xs font-mono">
                      دفعة: {wo.batch_number}
                    </span>
                  )}
                  {wo.expiry_date && (
                    <span className="px-2 py-0.5 rounded bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 text-xs font-mono">
                      انتهاء: {wo.expiry_date}
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-500 flex flex-wrap gap-2">
                  <span>{wo.device_name || wo.device_id}</span>
                  {wo.current_stock != null && <span>• المتاح حالياً: {wo.current_stock}</span>}
                  {wo.estimated_loss_cents > 0 && (
                    <span className="text-rose-700 dark:text-rose-400 font-bold">
                      • قيمة الشطب التقديرية: {formatDzdFromCents(wo.estimated_loss_cents)}
                    </span>
                  )}
                  {wo.reason && <span>• السبب: {wo.reason}</span>}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min="0.01"
                  step="any"
                  value={writeoffQtyInputs[wo.event_id] ?? String(wo.requested_quantity)}
                  onChange={e =>
                    setWriteoffQtyInputs(prev => ({ ...prev, [wo.event_id]: e.target.value }))
                  }
                  className="w-24 px-2.5 py-1.5 border border-slate-300 dark:border-slate-600 rounded-lg text-xs font-bold bg-white dark:bg-slate-800"
                />
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onApproveWriteoff(wo)}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  اعتماد الشطب
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void onRejectWriteoff(wo.event_id)}
                  className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold disabled:opacity-50"
                >
                  رفض
                </button>
              </div>
            </div>
          );
        })
      )}
    </div>
  );
}
