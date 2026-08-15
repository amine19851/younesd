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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const d = log.details as any;
    if (!d) return null;

    if (log.action === 'RETURN') {
      return <span>المبلغ المسترد: {formatDZD(d.amount as number)}</span>;
    }
    if (log.action === 'DISCOUNT_MANUAL') {
      return (
        <span>
          قيمة التخفيض: {formatDZD(d.discount as number)} | الفاتورة:{' '}
          {formatDZD(d.amount as number)}
        </span>
      );
    }
    if (log.action === 'STOCK_ADJUSTMENT') {
      return (
        <span>
          السبب: {d.reason || 'بدون سبب'} | المتجر: {d.oldShop} ➔ {d.newShop} | المخزن:{' '}
          {d.oldWarehouse} ➔ {d.newWarehouse}
        </span>
      );
    }
    if (log.action === 'CASH_FLOW') {
      return (
        <span>
          المبلغ: {formatDZD(d.amount as number)} | البيان: {d.details}
        </span>
      );
    }
    return <span className="text-xs text-slate-400">{JSON.stringify(d)}</span>;
  };

  return (
    <div className="space-y-6">
      <div className="flex justify-between items-center">
        <h3 className="text-xl font-bold text-slate-800">سجل التدقيق والنشاطات (Audit Logs)</h3>
        <button
          onClick={fetchLogs}
          className="px-4 py-2 bg-indigo-50 text-indigo-600 font-semibold rounded-xl hover:bg-indigo-100 transition"
        >
          تحديث السجل
        </button>
      </div>

      {error && (
        <div className="bg-red-50 text-red-600 p-4 rounded-xl border border-red-100 font-bold">
          {error}
        </div>
      )}

      <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="px-6 py-4 font-bold text-slate-600">التاريخ والوقت</th>
                <th className="px-6 py-4 font-bold text-slate-600">المستخدم</th>
                <th className="px-6 py-4 font-bold text-slate-600">العملية</th>
                <th className="px-6 py-4 font-bold text-slate-600">التفاصيل</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-slate-400 font-semibold">
                    جاري تحميل السجلات...
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-slate-400 font-semibold">
                    لا توجد سجلات تدقيق حتى الآن.
                  </td>
                </tr>
              ) : (
                logs.map(log => (
                  <tr key={log.id} className="hover:bg-slate-50 transition">
                    <td className="px-6 py-4 text-slate-600" dir="ltr">
                      {new Date(log.timestamp).toLocaleString('ar-DZ')}
                    </td>
                    <td className="px-6 py-4 font-bold text-slate-800">{log.actor}</td>
                    <td className="px-6 py-4">
                      <span className="bg-indigo-50 text-indigo-700 px-2 py-1 rounded-lg font-bold text-xs">
                        {getActionName(log.action)}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-slate-700">{renderDetails(log)}</td>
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
