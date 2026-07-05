import React, { useState } from 'react';
import { db } from '../../../db/database';
import { ServerCrash, Trash2, Download } from 'lucide-react';
import { exportDiagnostics } from '../../../utils/diagnostics';
import { useLiveQuery } from 'dexie-react-hooks';

type SyncFailureRow = Awaited<ReturnType<typeof db.syncFailures.toArray>>[number];
type ErrorLogRow = Awaited<ReturnType<typeof db.errorLog.toArray>>[number];

export const DiagnosticsScreen: React.FC = () => {
  const syncFailures = (useLiveQuery(() => db.syncFailures.toArray()) || []) as SyncFailureRow[];
  const errorLogs = (useLiveQuery(() => db.errorLog.toArray()) || []) as ErrorLogRow[];

  const [activeTab, setActiveTab] = useState<'sync' | 'errors'>('sync');

  const exportLogs = () => {
    exportDiagnostics();
  };

  const clearSyncFailures = async () => {
    if (confirm('هل أنت متأكد من مسح جميع إخفاقات المزامنة؟')) {
      await db.syncFailures.clear();
    }
  };

  const clearErrorLogs = async () => {
    if (confirm('هل أنت متأكد من مسح سجل الأخطاء؟')) {
      await db.errorLog.clear();
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h2 className="text-xl font-black text-slate-800 flex items-center gap-2">
            <ServerCrash className="w-6 h-6 text-rose-500" />
            التشخيص والأخطاء (Diagnostics)
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            تتبع إخفاقات المزامنة (Dead-letter) وأخطاء التطبيق المحلية.
          </p>
        </div>
        <button
          onClick={exportLogs}
          className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white font-bold rounded-lg transition-colors"
        >
          <Download size={16} />
          تصدير السجلات
        </button>
      </div>

      <div className="flex gap-2 border-b border-slate-200">
        <button
          onClick={() => setActiveTab('sync')}
          className={`px-4 py-2 font-bold border-b-2 transition-colors ${activeTab === 'sync' ? 'border-rose-500 text-rose-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          فشل المزامنة ({syncFailures.length})
        </button>
        <button
          onClick={() => setActiveTab('errors')}
          className={`px-4 py-2 font-bold border-b-2 transition-colors ${activeTab === 'errors' ? 'border-amber-500 text-amber-600' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
        >
          سجل الأخطاء ({errorLogs.length})
        </button>
      </div>

      {activeTab === 'sync' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-slate-700">عناصر تعذر مزامنتها نهائياً (Dead-letter)</h3>
            <button onClick={clearSyncFailures} className="text-rose-500 hover:text-rose-700 p-2">
              <Trash2 size={18} />
            </button>
          </div>
          {syncFailures.length === 0 ? (
            <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
              لا يوجد أي إخفاقات مزامنة معلقة.
            </div>
          ) : (
            <div className="grid gap-3">
              {syncFailures.map((f: SyncFailureRow) => (
                <div
                  key={f.id}
                  className="p-4 bg-rose-50 rounded-xl border border-rose-100 text-sm"
                >
                  <div className="flex justify-between font-bold text-rose-900 mb-2">
                    <span>{f.endpoint}</span>
                    <span dir="ltr">{new Date(f.timestamp).toLocaleString()}</span>
                  </div>
                  <p className="text-rose-700 font-medium mb-2">الخطأ: {f.serverError}</p>
                  <pre
                    className="p-2 bg-rose-900/10 rounded-lg text-rose-800 overflow-x-auto text-xs"
                    dir="ltr"
                  >
                    {f.payload}
                  </pre>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {activeTab === 'errors' && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <h3 className="font-bold text-slate-700">سجل أخطاء التطبيق الداخلية (Client-side)</h3>
            <button onClick={clearErrorLogs} className="text-rose-500 hover:text-rose-700 p-2">
              <Trash2 size={18} />
            </button>
          </div>
          {errorLogs.length === 0 ? (
            <div className="p-8 text-center text-slate-400 bg-slate-50 rounded-xl border border-slate-100">
              سجل الأخطاء فارغ.
            </div>
          ) : (
            <div className="grid gap-3">
              {errorLogs
                .sort((a: ErrorLogRow, b: ErrorLogRow) => b.timestamp - a.timestamp)
                .map((e: ErrorLogRow) => (
                  <div
                    key={e.id}
                    className="p-4 bg-amber-50 rounded-xl border border-amber-100 text-sm"
                  >
                    <div className="font-bold text-amber-900 mb-1" dir="ltr">
                      {new Date(e.timestamp).toLocaleString()}
                    </div>
                    <pre className="whitespace-pre-wrap text-amber-800 font-mono text-xs" dir="ltr">
                      {e.message}
                    </pre>
                  </div>
                ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
