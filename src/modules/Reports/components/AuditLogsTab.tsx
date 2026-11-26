import React, { useEffect, useState } from 'react';
import { apiFetch } from '../../../api/client';
import { formatDZD } from '../../../shared/utils/format';

interface AuditLog {
  id: number;
  timestamp: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  details: any;
  ip_address: string;
}

export function AuditLogsTab() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchLogs = async () => {
    try {
      setLoading(true);
      const data = await apiFetch<AuditLog[]>('/api/system/audit-logs');
      setLogs(data);
    } catch (err: unknown) {
      if (err instanceof Error) {
        setError(err.message);
      } else {
        setError('فشل في تحميل السجلات');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchLogs();
  }, []);

  const getActionName = (action: string) => {
    switch (action) {
      case 'RETURN':
        return 'إرجاع منتجات';
      case 'DISCOUNT_MANUAL':
        return 'تخفيض يدوي';
      case 'STOCK_ADJUSTMENT':
        return 'تسوية مخزون';
      case 'CASH_FLOW':
        return 'حركة صندوق';
      default:
        return action;
    }
  };

  const renderDetails = (log: AuditLog) => {
    let d: Record<string, unknown> | null = null;
    if (log.details && typeof log.details === 'object' && !Array.isArray(log.details)) {
      d = log.details as Record<string, unknown>;
    } else if (typeof log.details === 'string') {
      try {
        const parsed: unknown = JSON.parse(log.details);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          d = parsed as Record<string, unknown>;
        }
      } catch {
        return <span className="text-xs text-slate-500 dark:text-slate-400">{log.details}</span>;
      }
    }
    if (!d) return null;

    if (log.action === 'RETURN') {
      return <span>المبلغ المسترد: {formatDZD(Number(d.amount || 0))}</span>;
    }
    if (log.action === 'DISCOUNT_MANUAL') {
      return (
        <span>
          قيمة التخفيض: {formatDZD(Number(d.discount || 0))} | الفاتورة:{' '}
          {formatDZD(Number(d.amount || 0))}
        </span>
      );
    }
    if (log.action === 'STOCK_ADJUSTMENT') {
      return (
        <span>
          السبب: {String(d.reason || 'بدون سبب')} | المتجر: {String(d.oldShop ?? 0)} ➔{' '}
          {String(d.newShop ?? 0)} | المخزن: {String(d.oldWarehouse ?? 0)} ➔{' '}
          {String(d.newWarehouse ?? 0)}
        </span>
      );
    }
    if (log.action === 'CASH_FLOW') {
      return (
        <span>
          المبلغ: {formatDZD(Number(d.amount || 0))} | البيان: {String(d.details || '—')}
        </span>
      );
    }
    return <span className="text-xs text-slate-400 dark:text-slate-500">{JSON.stringify(d)}</span>;
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="text-xl font-bold text-slate-800 dark:text-white">
          سجل التدقيق والنشاطات (Audit Logs)
        </h3>
        <button
          type="button"
          onClick={fetchLogs}
          className="px-4 py-2 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-600 dark:text-indigo-300 font-semibold rounded-xl hover:bg-indigo-100 dark:hover:bg-indigo-900/60 transition"
        >
          تحديث السجل
        </button>
      </div>

      {error && (
        <div className="bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-300 p-4 rounded-xl border border-red-100 dark:border-red-900 font-bold">
          {error}
        </div>
      )}

      <div className="bg-white dark:bg-slate-800 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-700 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 dark:bg-slate-900/60 border-b border-slate-100 dark:border-slate-700">
              <tr>
                <th className="px-6 py-4 font-bold text-slate-600 dark:text-slate-300">
                  التاريخ والوقت
                </th>
                <th className="px-6 py-4 font-bold text-slate-600 dark:text-slate-300">المستخدم</th>
                <th className="px-6 py-4 font-bold text-slate-600 dark:text-slate-300">العملية</th>
                <th className="px-6 py-4 font-bold text-slate-600 dark:text-slate-300">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
              {loading ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-8 text-center text-slate-400 dark:text-slate-500 font-semibold"
                  >
                    جاري تحميل السجلات...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td
                    colSpan={4}
                    className="px-6 py-8 text-center text-slate-400 dark:text-slate-500 font-semibold"
                  >
                    لا توجد سجلات تدقيق حتى الآن.
                  </td>
                </tr>
              ) : (
                logs.map(log => (
                  <tr
                    key={log.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-700/50 transition"
                  >
                    <td className="px-6 py-4 text-slate-600 dark:text-slate-300" dir="ltr">
                      {new Date(log.timestamp).toLocaleString('ar-DZ')}
                    </td>
                    <td className="px-6 py-4 font-bold text-slate-800 dark:text-white">
                      {log.actor}
                    </td>
                    <td className="px-6 py-4">
                      <span className="bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 px-2 py-1 rounded-lg font-bold text-xs">
                        {getActionName(log.action)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-700 dark:text-slate-200">
                      {renderDetails(log)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
