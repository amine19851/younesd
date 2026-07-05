import React, { useState, useEffect } from 'react';
import { getQuarantinedItems, type OutboxItem } from '../db/outbox';
import { motion } from 'framer-motion';
import {
  Database,
  Cloud,
  Cpu,
  HardDrive,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Activity,
} from 'lucide-react';

const services = [
  { id: 'db', name: 'قاعدة البيانات المحلية (SQLite)', icon: Database },
  { id: 'sync', name: 'المزامنة السحابية (PostgreSQL)', icon: Cloud },
  { id: 'ocr', name: 'محرك الذكاء الاصطناعي (OCR)', icon: Cpu },
  { id: 'storage', name: 'مساحة التخزين المؤقت', icon: HardDrive },
];

type ServiceStatus = 'pending' | 'ok' | 'error';
type ServiceStatusMap = Record<string, ServiceStatus>;

export default function SystemDiagnostic() {
  const [scanning, setScanning] = useState(true);
  const [statuses, setStatuses] = useState<Record<string, 'pending' | 'ok' | 'error'>>({
    db: 'pending',
    sync: 'pending',
    ocr: 'pending',
    storage: 'pending',
  });
  const [quarantined, setQuarantined] = useState<OutboxItem[]>([]);

  useEffect(() => {
    // Simulate diagnostic scan
    const runDiagnostics = async () => {
      setScanning(true);
      setStatuses({ db: 'pending', sync: 'pending', ocr: 'pending', storage: 'pending' });

      for (const svc of services) {
        await new Promise(resolve => setTimeout(resolve, 800)); // 0.8s per service
        setStatuses((prev: ServiceStatusMap) => ({
          ...prev,
          [svc.id]: svc.id === 'sync' ? 'error' : 'ok', // Simulate sync error to show "Smart Fix" capability
        }));
      }
      setScanning(false);
    };

    runDiagnostics();
    getQuarantinedItems().then(setQuarantined).catch(console.error);
  }, []);

  const handleFix = () => {
    setScanning(true);
    setStatuses((prev: ServiceStatusMap) => ({ ...prev, sync: 'pending' }));
    setTimeout(() => {
      setStatuses((prev: ServiceStatusMap) => ({ ...prev, sync: 'ok' }));
      setScanning(false);
    }, 2000);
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
            <h3 className="font-bold text-lg">نظام التشخيص والصيانة الذكي</h3>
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
