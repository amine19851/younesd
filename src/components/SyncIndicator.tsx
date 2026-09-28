import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { WifiOff, RefreshCw, CheckCircle2 } from 'lucide-react';
import { useServerConnection } from '../hooks/useServerConnection';

export const SyncIndicator = () => {
  const { isOnline, pendingOps, isSyncing, syncNow } = useServerConnection();
  const [showSuccess, setShowSuccess] = useState(false);
  const [prevPending, setPrevPending] = useState(pendingOps);

  useEffect(() => {
    // If we transition from offline/syncing with pending ops > 0 to online with 0 pending ops
    if (prevPending > 0 && pendingOps === 0 && isOnline) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setShowSuccess(true);
      const timer = setTimeout(() => setShowSuccess(false), 3000);
      return () => clearTimeout(timer);
    }
    setPrevPending(pendingOps);
  }, [pendingOps, prevPending, isOnline]);

  const isOffline = !isOnline;
  const hasPending = pendingOps > 0;

  // Determine component state
  let state: 'hidden' | 'offline' | 'syncing' | 'success' = 'hidden';
  if (isOffline) {
    state = 'offline';
  } else if (isSyncing || hasPending) {
    state = 'syncing';
  } else if (showSuccess) {
    state = 'success';
  }

  return (
    <AnimatePresence>
      {state !== 'hidden' && (
        <motion.div
          initial={{ opacity: 0, y: 50, scale: 0.9 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 50, scale: 0.9 }}
          className="fixed bottom-6 left-6 z-[9999]"
          dir="rtl"
        >
          {state === 'offline' && (
            <div
              onClick={() => void syncNow()}
              className="bg-rose-500 hover:bg-rose-600 cursor-pointer active:scale-95 transition-all text-white px-4 py-2.5 rounded-full shadow-lg flex items-center gap-3 border border-rose-600/50"
              title="انقر لإعادة فحص الاتصال والمزامنة"
            >
              <div className="bg-white/20 p-1.5 rounded-full">
                <WifiOff size={16} />
              </div>
              <div className="flex flex-col">
                <span className="text-sm font-bold leading-tight">وضع عدم الاتصال</span>
                {hasPending && (
                  <span className="text-[11px] text-rose-100 font-medium mt-0.5">
                    {pendingOps} عمليات قيد الانتظار
                  </span>
                )}
              </div>
            </div>
          )}

          {state === 'syncing' && (
            <div
              onClick={() => void syncNow()}
              className="bg-amber-500 hover:bg-amber-600 cursor-pointer active:scale-95 transition-all text-white px-4 py-2.5 rounded-full shadow-lg flex items-center gap-3 border border-amber-600/50"
              title="انقر للمزامنة الفورية الآن"
            >
              <motion.div
                animate={{ rotate: 360 }}
                transition={{ duration: 1.5, repeat: Infinity, ease: 'linear' }}
                className="bg-white/20 p-1.5 rounded-full"
              >
                <RefreshCw size={16} />
              </motion.div>
              <div className="flex flex-col">
                <span className="text-sm font-bold leading-tight">جاري المزامنة...</span>
                <span className="text-[11px] text-amber-100 font-medium mt-0.5">
                  {pendingOps} متبقية
                </span>
              </div>
            </div>
          )}

          {state === 'success' && (
            <div className="bg-emerald-500 text-white px-4 py-2.5 rounded-full shadow-lg flex items-center gap-3 border border-emerald-600/50">
              <div className="bg-white/20 p-1.5 rounded-full">
                <CheckCircle2 size={16} />
              </div>
              <span className="text-sm font-bold ml-1">تمت المزامنة بنجاح</span>
            </div>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  );
};
