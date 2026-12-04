import React, { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';
import {
  type OutboxItem,
  resumeBlockedItems,
  replayItem,
  deleteOutboxItem,
  clearQuarantinedItems,
  clearAllOutboxItems,
} from '../db/outbox';
import {
  RefreshCw,
  Trash2,
  AlertCircle,
  CheckCircle2,
  X,
  Database,
  ArrowUpRight,
  ShieldAlert,
} from 'lucide-react';
import toast from 'react-hot-toast';

export interface OutboxManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang?: 'ar' | 'fr';
}

function getActionLabel(endpoint: string, method: string): string {
  const ep = endpoint.toLowerCase();
  if (ep.includes('/checkout')) return 'تسجيل بيع (كاشير)';
  if (ep.includes('/purchase')) return 'فاتورة شراء / موردين';
  if (ep.includes('/expenses')) return 'سند مصروفات';
  if (ep.includes('/loans')) return 'حركة قرض / تمويل';
  if (ep.includes('/assets')) return 'حركة أصول ثابتة';
  if (ep.includes('/inventory') || ep.includes('/adjust')) return 'تعديل مخزون';
  if (ep.includes('/returns')) return 'مرتجع مبيعات';
  if (ep.includes('/cancel')) return 'إلغاء فاتورة';
  return `${method} ${endpoint}`;
}

function getStatusBadge(status: OutboxItem['status']) {
  switch (status) {
    case 'pending':
      return {
        label: 'بانتظار المزامنة',
        bg: 'bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border-blue-200 dark:border-blue-800',
      };
    case 'inflight':
      return {
        label: 'جاري الإرسال...',
        bg: 'bg-amber-50 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300 border-amber-200 dark:border-amber-800 animate-pulse',
      };
    case 'failed':
      return {
        label: 'فشل مؤقت (إعادة محاولة)',
        bg: 'bg-orange-50 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300 border-orange-200 dark:border-orange-800',
      };
    case 'blocked':
      return {
        label: 'محظور (انتهت الجلسة)',
        bg: 'bg-purple-50 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300 border-purple-200 dark:border-purple-800',
      };
    case 'deadletter':
      return {
        label: 'محجور نهائياً (خطأ بيانات)',
        bg: 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300 border-rose-200 dark:border-rose-800',
      };
    default:
      return {
        label: status,
        bg: 'bg-slate-50 text-slate-700 border-slate-200',
      };
  }
}

export function OutboxManagerModal({ isOpen, onClose, lang = 'ar' }: OutboxManagerModalProps) {
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    action: 'delete' | 'clear_quarantined' | 'clear_all';
    itemId?: number;
    message: string;
  } | null>(null);
  const items = useLiveQuery(() => db.outbox.orderBy('createdAt').reverse().toArray(), [], []);

  if (!isOpen) return null;

  const handleSyncAll = async () => {
    setIsSyncing(true);
    try {
      await resumeBlockedItems();
      toast.success(
        lang === 'ar' ? 'تم بدء مزامنة الحركات مع الخادم' : 'Synchronisation en cours...'
      );
    } catch {
      toast.error(
        lang === 'ar' ? 'تعذرت المزامنة — تأكد من اتصال الخادم' : 'Échec de synchronisation'
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleReplay = async (id?: number) => {
    if (!id) return;
    try {
      await replayItem(id);
      toast.success(lang === 'ar' ? 'تمت إعادة وضع الحركة في الطابور' : 'Opération remise en file');
    } catch {
      toast.error(lang === 'ar' ? 'فشل إعادة المحاولة' : 'Échec de relance');
    }
  };

  const handleDeleteItem = (id?: number) => {
    if (!id) return;
    setPendingConfirm({
      action: 'delete',
      itemId: id,
      message:
        lang === 'ar'
          ? 'هل أنت متأكد من حذف هذه الحركة من الصندوق الصادر؟ لن يتم إرسالها للخادم.'
          : 'Supprimer cette opération de la boîte d’envoi ?',
    });
  };

  const handleClearQuarantined = () => {
    setPendingConfirm({
      action: 'clear_quarantined',
      message:
        lang === 'ar'
          ? 'هل تريد مسح جميع الحركات المحجورة (الفاشلة نهائياً والمحظورة)؟'
          : 'Effacer toutes les opérations bloquées/en quarantaine ?',
    });
  };

  const handleClearAll = () => {
    setPendingConfirm({
      action: 'clear_all',
      message:
        lang === 'ar'
          ? 'تحذير أمان: هذا الإجراء سيفرغ صندوق الصادر بالكامل ويحذف جميع العمليات غير المتزامنة. هل أنت متأكد تماماً؟'
          : 'Attention: cela va vider toute la file d’attente. Confirmer ?',
    });
  };

  const executeConfirmedAction = async () => {
    if (!pendingConfirm) return;
    const current = pendingConfirm;
    setPendingConfirm(null);
    if (current.action === 'delete' && current.itemId) {
      try {
        await deleteOutboxItem(current.itemId);
        toast.success(lang === 'ar' ? 'تم حذف الحركة بنجاح' : 'Opération supprimée');
      } catch {
        toast.error(lang === 'ar' ? 'فشل الحذف' : 'Échec de suppression');
      }
    } else if (current.action === 'clear_quarantined') {
      try {
        const cleared = await clearQuarantinedItems();
        toast.success(
          lang === 'ar'
            ? `تم مسح ${cleared} حركات محجورة بنجاح`
            : `${cleared} opération(s) effacée(s)`
        );
      } catch {
        toast.error(lang === 'ar' ? 'فشل مسح الحركات' : 'Échec du nettoyage');
      }
    } else if (current.action === 'clear_all') {
      try {
        const count = await clearAllOutboxItems();
        toast.success(
          lang === 'ar'
            ? `تم تفريغ الصندوق بنجاح (${count} حركات)`
            : `File vidée (${count} opérations)`
        );
      } catch {
        toast.error(lang === 'ar' ? 'فشل تفريغ الصندوق' : 'Échec du vidage');
      }
    }
  };

  const hasQuarantined = items.some(
    item => item.status === 'blocked' || item.status === 'deadletter'
  );
  const deadletterCount = items.filter(item => item.status === 'deadletter').length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="outbox-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto"
      dir={lang === 'ar' ? 'rtl' : 'ltr'}
    >
      <div className="w-full max-w-3xl bg-white dark:bg-slate-900 rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 flex flex-col max-h-[90vh] overflow-hidden">
        {/* Header */}
        <div className="p-6 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/50 dark:bg-slate-800">
          <div className="flex items-center gap-3">
            <div className="p-3 bg-amber-500/10 text-amber-600 dark:text-amber-400 rounded-2xl">
              <Database className="w-6 h-6" />
            </div>
            <div>
              <h2
                id="outbox-modal-title"
                className="text-lg font-black text-slate-800 dark:text-white"
              >
                {lang === 'ar'
                  ? 'إدارة حركات صندوق الصادر (Offline Queue)'
                  : 'File d’attente hors-ligne (Outbox)'}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {lang === 'ar'
                  ? `توجد ${items.length} حركات محفوظة محلياً في المتصفح بانتظار الإرسال إلى الخادم.`
                  : `${items.length} opération(s) enregistrée(s) localement.`}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="إغلاق النافذة"
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Action Toolbar */}
        <div className="px-6 py-3 bg-slate-100/70 dark:bg-slate-800/50 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <button
              onClick={handleSyncAll}
              disabled={isSyncing || items.length === 0}
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl font-bold flex items-center gap-1.5 transition-all shadow-sm"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{lang === 'ar' ? 'مزامنة الكل الآن' : 'Tout synchroniser'}</span>
            </button>
            {hasQuarantined && (
              <button
                onClick={handleClearQuarantined}
                className="px-3 py-2 bg-rose-50 hover:bg-rose-100 dark:bg-rose-950/40 dark:hover:bg-rose-900/60 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800 rounded-xl font-bold flex items-center gap-1.5 transition-colors"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'مسح المحجورة' : 'Purger les bloquées'}</span>
              </button>
            )}
          </div>
          {items.length > 0 && (
            <button
              onClick={handleClearAll}
              className="px-3 py-2 text-slate-500 hover:text-rose-600 dark:hover:text-rose-400 rounded-xl font-semibold transition-colors flex items-center gap-1"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تفريغ الكل (طوارئ)' : 'Tout vider (Urgence)'}</span>
            </button>
          )}
        </div>

        {/* Deadletter Warning Banner */}
        {deadletterCount > 0 && (
          <div
            role="alert"
            className="px-6 py-3 bg-rose-600/10 dark:bg-rose-950/70 border-b border-rose-200 dark:border-rose-800 flex items-center gap-2.5 text-xs font-extrabold text-rose-800 dark:text-rose-200"
          >
            <ShieldAlert className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            <span>
              {lang === 'ar'
                ? `تنبيه حرج: توجد ${deadletterCount} عملية/عمليات مرفوضة من الخادم (deadletter) لم يتم اعتمادها في السجل الرسمي. راجع سبب الرفض أدناه ثم أعد الإرسال أو احذفها.`
                : `Alerte critique : ${deadletterCount} opération(s) rejetée(s) en quarantaine. Vérifiez la raison ci-dessous avant de relancer ou supprimer.`}
            </span>
          </div>
        )}

        {/* Inline Confirmation Banner */}
        {pendingConfirm && (
          <div
            role="alertdialog"
            aria-label={lang === 'ar' ? 'تأكيد الإجراء' : 'Confirmation'}
            className="px-6 py-3 bg-rose-50 dark:bg-rose-950/60 border-b border-rose-200 dark:border-rose-900 flex flex-wrap items-center justify-between gap-3"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-rose-800 dark:text-rose-200">
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
              <span>{pendingConfirm.message}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPendingConfirm(null)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
              >
                {lang === 'ar' ? 'إلغاء' : 'Annuler'}
              </button>
              <button
                type="button"
                data-testid="outbox-confirm-action"
                onClick={executeConfirmedAction}
                className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-700 text-white transition-colors"
              >
                {lang === 'ar' ? 'تأكيد الحذف' : 'Confirmer'}
              </button>
            </div>
          </div>
        )}

        {/* Content list */}
        <div className="p-6 overflow-y-auto space-y-3 flex-1">
          {items.length === 0 ? (
            <div className="py-12 flex flex-col items-center justify-center text-center">
              <div className="w-16 h-16 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-600 dark:text-emerald-400 rounded-full flex items-center justify-center mb-3">
                <CheckCircle2 className="w-8 h-8" />
              </div>
              <h3 className="font-bold text-slate-700 dark:text-slate-200 text-base mb-1">
                {lang === 'ar' ? 'صندوق الصادر فارغ' : 'Boîte d’envoi vide'}
              </h3>
              <p className="text-xs text-slate-500 max-w-sm">
                {lang === 'ar'
                  ? 'جميع العمليات متزامنة بنجاح مع الخادم، ولا توجد أي حركات قيد الانتظار حالياً.'
                  : 'Toutes les opérations sont synchronisées avec le serveur.'}
              </p>
            </div>
          ) : (
            items.map(item => {
              const badge = getStatusBadge(item.status);
              const dateStr = item.createdAt
                ? new Date(item.createdAt).toLocaleString(lang === 'ar' ? 'ar-DZ' : 'fr-FR')
                : '—';

              return (
                <div
                  key={item.id}
                  className="p-4 rounded-2xl bg-white dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700/60 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-indigo-300 dark:hover:border-indigo-700 transition-colors"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-sm text-slate-800 dark:text-white">
                        {getActionLabel(item.endpoint, item.method)}
                      </span>
                      <span
                        className={`text-[11px] font-bold px-2 py-0.5 rounded-full border ${badge.bg}`}
                      >
                        {badge.label}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-slate-400 font-mono">
                      <span>{item.endpoint}</span>
                      <span>•</span>
                      <span>{dateStr}</span>
                      {item.retries > 0 && (
                        <>
                          <span>•</span>
                          <span className="text-amber-600 dark:text-amber-400 font-sans font-bold">
                            محاولات: {item.retries}
                          </span>
                        </>
                      )}
                    </div>
                    {item.lastError && (
                      <div className="text-[11px] text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 p-2 rounded-lg flex items-start gap-1.5 mt-1 border border-rose-100 dark:border-rose-900/30">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span className="break-words leading-relaxed font-sans">
                          {item.lastError}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                    <button
                      onClick={() => handleReplay(item.id)}
                      title={lang === 'ar' ? 'إعادة الإرسال' : 'Rejouer'}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-indigo-50 dark:bg-slate-700 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 hover:text-indigo-600 rounded-xl text-xs font-bold flex items-center gap-1 transition-colors"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      <span>{lang === 'ar' ? 'إعادة الإرسال' : 'Rejouer'}</span>
                    </button>
                    <button
                      onClick={() => handleDeleteItem(item.id)}
                      title={lang === 'ar' ? 'حذف من الصندوق' : 'Supprimer'}
                      className="p-1.5 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded-xl hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-slate-200 dark:bg-slate-700 hover:bg-slate-300 dark:hover:bg-slate-600 text-slate-700 dark:text-slate-200 rounded-xl text-sm font-bold transition-colors"
          >
            {lang === 'ar' ? 'إغلاق' : 'Fermer'}
          </button>
        </div>
      </div>
    </div>
  );
}
