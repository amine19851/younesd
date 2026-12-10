import React, { useState, useEffect, useCallback } from 'react';
import { getQuarantinedItems, flushOutbox, type OutboxItem } from '../db/outbox';
import { apiFetch } from '../api/client';
import { motion } from 'framer-motion';
import {
  Database,
  Server,
  Cpu,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Activity,
} from 'lucide-react';

const services = [
  { id: 'db', name: 'محرك قاعدة البيانات المحلية (SQLite WAL)', icon: Database },
  { id: 'sync', name: 'حالة الاتصال بالخادم المحلي (Local API & Socket)', icon: Server },
  { id: 'ocr', name: 'سلامة الفهارس والترحيلات (Schema Integrity)', icon: Cpu },
  { id: 'storage', name: 'الذاكرة المحلية وصندوق الإرسال (IndexedDB Outbox)', icon: HardDrive },
];

type ServiceStatus = 'pending' | 'ok' | 'error';
type ServiceStatusMap = Record<string, ServiceStatus>;

export default function SystemDiagnostic() {
  const [scanning, setScanning] = useState(true);
  const [statuses, setStatuses] = useState<ServiceStatusMap>({
    db: 'pending',
    sync: 'pending',
    ocr: 'pending',
    storage: 'pending',
  });
  const [quarantined, setQuarantined] = useState<OutboxItem[]>([]);
  const [appVersion, setAppVersion] = useState<string>('1.1.1');

  const runDiagnostics = useCallback(async () => {
    setScanning(true);
    setStatuses({ db: 'pending', sync: 'pending', ocr: 'pending', storage: 'pending' });

    let healthOk = false;
    try {
      const health = await apiFetch<{ status?: string; version?: string }>('/api/health', {
        retries: 0,
        timeoutMs: 3000,
      });
      healthOk = health?.status === 'ok';
      if (health?.version) setAppVersion(health.version);
    } catch {
      healthOk = false;
    }

    let quarantinedList: OutboxItem[] = [];
    let storageOk = true;
    try {
      quarantinedList = await getQuarantinedItems();
      setQuarantined(quarantinedList);
    } catch {
      storageOk = false;
    }

    setStatuses({
      db: healthOk ? 'ok' : 'error',
      sync: healthOk ? 'ok' : 'error',
      ocr: healthOk ? 'ok' : 'error',
      storage: storageOk && quarantinedList.length === 0 ? 'ok' : 'error',
    });
    setScanning(false);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void runDiagnostics();
  }, [runDiagnostics]);

  const handleFix = async () => {
    setScanning(true);
    try {
      await flushOutbox();
    } catch {
      /* ignore */
    }
    await runDiagnostics();
  };

  const hasErrors = Object.values(statuses).includes('error');

  return (
    <div className="bg-slate-800/60 backdrop-blur-md rounded-2xl p-6 border border-slate-700/50 w-full max-w-3xl mx-auto mt-8 shadow-2xl relative overflow-hidden">
      {/* Decorative background pulse */}
      {scanning && (
        <div className="absolute top-0 left-0 w-full h-1 bg-slate-700">
          <motion.div
            className="h-full bg-primary"
            initial={{ width: '0%' }}
            animate={{ width: '100%' }}
            transition={{ duration: 3.2, ease: 'linear' }}
          />
        </div>
      )}

      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-4 text-white">
          <div
            className={`p-3 rounded-xl ${scanning ? 'bg-primary/20 text-primary animate-pulse' : hasErrors ? 'bg-red-500/20 text-red-400' : 'bg-emerald-500/20 text-emerald-400'}`}
          >
            <Activity className="w-6 h-6" />
          </div>
          <div className="text-right">
            <div className="flex items-center gap-2">
              <h3 className="font-bold text-lg">نظام التشخيص والصيانة الذكي</h3>
              <span className="text-xs font-mono px-2 py-0.5 rounded bg-slate-700 text-slate-300">
                v{appVersion}
              </span>
            </div>
            <p className="text-sm text-slate-400">
              {scanning
                ? 'جاري فحص مكونات النظام وبنيته التحتية...'
                : hasErrors
                  ? 'تم اكتشاف مشاكل تحتاج للصيانة'
                  : 'جميع الأنظمة تعمل بكفاءة عالية'}
            </p>
          </div>
        </div>
        {!scanning && hasErrors && (
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={handleFix}
            className="text-sm bg-primary hover:bg-emerald-500 text-white px-5 py-2.5 rounded-xl flex items-center gap-2 transition-colors font-bold shadow-lg shadow-primary/20"
          >
            <RefreshCw className="w-4 h-4" />
            <span>صيانة وإصلاح</span>
          </motion.button>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {services.map(svc => {
          const status = statuses[svc.id];
          const Icon = svc.icon;

          return (
            <div
              key={svc.id}
              className="flex items-center justify-between p-4 rounded-xl bg-slate-900/60 border border-slate-700/50 transition-colors"
            >
              <div className="flex items-center gap-3">
                <div
                  className={`p-2.5 rounded-lg bg-slate-800 text-slate-300 ${status === 'error' && 'text-red-400 bg-red-500/10'}`}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <span className="text-sm font-semibold text-slate-200">{svc.name}</span>
              </div>

              <div>
                {status === 'pending' && (
                  <RefreshCw className="w-5 h-5 text-primary animate-spin" />
                )}
                {status === 'ok' && (
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }}>
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 drop-shadow-md" />
                  </motion.div>
                )}
                {status === 'error' && (
                  <motion.div initial={{ scale: 0 }} animate={{ scale: 1 }}>
                    <AlertCircle className="w-6 h-6 text-red-400 drop-shadow-md" />
                  </motion.div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {quarantined.length > 0 && (
        <div className="mt-8 p-4 bg-red-500/10 border border-red-500/20 rounded-xl">
          <div className="flex items-center gap-3 mb-4">
            <AlertCircle className="w-5 h-5 text-red-400" />
            <h4 className="font-bold text-red-100">عمليات معلقة / محظورة ({quarantined.length})</h4>
          </div>
          <div className="space-y-2 max-h-40 overflow-y-auto">
            {quarantined.map((item: OutboxItem) => (
              <div
                key={item.id}
                className="text-sm bg-slate-900/50 p-3 rounded-lg flex justify-between items-center border border-slate-800"
              >
                <div>
                  <span className="font-bold text-slate-300">{item.method}</span>{' '}
                  <span className="text-slate-400">{item.endpoint}</span>
                </div>
                <div className="text-right">
                  <div
                    className={`text-xs px-2 py-1 rounded ${item.status === 'blocked' ? 'bg-orange-500/20 text-orange-400' : 'bg-red-500/20 text-red-400'}`}
                  >
                    {item.status === 'blocked' ? 'محظور (صلاحيات)' : 'فشل دائم'}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-1">{item.lastError}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
