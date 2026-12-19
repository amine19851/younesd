import React from 'react';
import { RotateCcw } from 'lucide-react';
import type { MobileFailedSyncEvent, MobileGhostItem } from '../../../../api/client';
import { formatDzdFromCents } from './mobileAuditUtils';

interface MobileGhostItemsTabProps {
  ghostItems: MobileGhostItem[];
  processingId: number | string | null;
  ghostLinkTargetMap: Record<number, string>;
  setGhostLinkTargetMap: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  ghostCreateNameMap: Record<number, string>;
  setGhostCreateNameMap: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  ghostCreatePriceMap: Record<number, string>;
  setGhostCreatePriceMap: React.Dispatch<React.SetStateAction<Record<number, string>>>;
  onResolveGhost: (ghost: MobileGhostItem, action: 'link' | 'create' | 'dismiss') => Promise<void>;
}

export function MobileGhostItemsTab({
  ghostItems,
  processingId,
  ghostLinkTargetMap,
  setGhostLinkTargetMap,
  ghostCreateNameMap,
  setGhostCreateNameMap,
  ghostCreatePriceMap,
  setGhostCreatePriceMap,
  onResolveGhost,
}: MobileGhostItemsTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
      {ghostItems.length === 0 ? (
        <p className="text-center text-slate-500 text-sm py-8">
          لا توجد أصناف مجهولة معلقة من الهاتف حالياً
        </p>
      ) : (
        ghostItems.map(ghost => (
          <div
            key={ghost.id}
            className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3">
              {ghost.imageBase64 && (
                <img
                  src={ghost.imageBase64}
                  alt={ghost.suggested_name || ghost.barcode}
                  className="w-14 h-14 object-cover rounded-lg border"
                />
              )}
              <div>
                <div className="font-bold text-slate-800 dark:text-slate-100">
                  {ghost.suggested_name || 'صنف غير معروف'}
                </div>
                <div className="text-xs font-mono text-slate-500" dir="ltr">
                  {ghost.barcode}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">
                  {ghost.device_name || ghost.device_id || 'جهاز جوال'}
                  {ghost.counted_quantity != null ? ` • الكمية: ${ghost.counted_quantity}` : ''}
                  {ghost.suggested_price_cents != null
                    ? ` • السعر المقترح: ${formatDzdFromCents(ghost.suggested_price_cents)}`
                    : ''}
                  {ghost.notes ? ` • ملاحظة: ${ghost.notes}` : ''}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                placeholder="معرف منتج للربط (ID)"
                value={ghostLinkTargetMap[ghost.id] || ''}
                onChange={e =>
                  setGhostLinkTargetMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                }
                className="w-36 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void onResolveGhost(ghost, 'link')}
                disabled={processingId === `ghost-${ghost.id}`}
                className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold"
              >
                ربط بصنف
              </button>
              <input
                type="text"
                placeholder={ghost.suggested_name || 'اسم المنتج الجديد'}
                value={ghostCreateNameMap[ghost.id] ?? ghost.suggested_name ?? ''}
                onChange={e =>
                  setGhostCreateNameMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                }
                className="w-40 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
              />
              <input
                type="number"
                placeholder="السعر (دج)"
                value={ghostCreatePriceMap[ghost.id] || ''}
                onChange={e =>
                  setGhostCreatePriceMap(prev => ({ ...prev, [ghost.id]: e.target.value }))
                }
                className="w-24 px-2.5 py-1.5 border rounded-lg text-xs dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={() => void onResolveGhost(ghost, 'create')}
                disabled={processingId === `ghost-${ghost.id}`}
                className="px-3 py-1.5 bg-emerald-600 text-white rounded-lg text-xs font-bold"
              >
                إنشاء منتج
              </button>
              <button
                type="button"
                onClick={() => void onResolveGhost(ghost, 'dismiss')}
                disabled={processingId === `ghost-${ghost.id}`}
                className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold"
              >
                تجاهل
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}

interface MobileFailedEventsTabProps {
  failedEvents: MobileFailedSyncEvent[];
  processingId: number | string | null;
  onFailedEventAction: (eventId: string, action: 'retry' | 'dismiss') => Promise<void>;
}

export function MobileFailedEventsTab({
  failedEvents,
  processingId,
  onFailedEventAction,
}: MobileFailedEventsTabProps) {
  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm p-4 space-y-3">
      {failedEvents.length === 0 ? (
        <p className="text-center text-slate-500 text-sm py-8">لا توجد أحداث مزامنة فاشلة حالياً</p>
      ) : (
        failedEvents.map(ev => (
          <div
            key={ev.event_id}
            className="p-4 rounded-xl border border-rose-200 dark:border-rose-900/50 bg-rose-50/30 dark:bg-rose-950/20 flex flex-wrap items-center justify-between gap-3"
          >
            <div>
              <div className="text-xs font-mono text-slate-500" dir="ltr">
                {ev.event_id} • {ev.entity_id || '-'}
              </div>
              <div className="text-sm font-bold text-rose-700 dark:text-rose-400">
                {ev.error_message || 'SYNC_EVENT_FAILED'}
              </div>
              <div className="text-xs text-slate-500">{ev.device_name || ev.device_id}</div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void onFailedEventAction(ev.event_id, 'retry')}
                disabled={processingId === ev.event_id}
                className="px-3 py-1.5 bg-indigo-600 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                إعادة المحاولة
              </button>
              <button
                type="button"
                onClick={() => void onFailedEventAction(ev.event_id, 'dismiss')}
                disabled={processingId === ev.event_id}
                className="px-3 py-1.5 bg-slate-200 dark:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-lg text-xs font-bold"
              >
                إغلاق الحدث
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
}
