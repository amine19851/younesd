import { useState, useEffect, useCallback } from 'react';
import { flushOutbox } from '../db/outbox';
import { getApiBase } from '../api/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';

export function useServerConnection() {
  const hostname =
    window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
  const [isOnline, setIsOnline] = useState(true);
  const pendingOps = useLiveQuery(() => db.outbox.count(), [], 0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);

  const checkConnection = useCallback(async () => {
    try {
      const res = await fetch(`${getApiBase()}/api/health`, { signal: AbortSignal.timeout(2000) });
      const wasOffline = !isOnline;
      setIsOnline(res.ok);
      if (wasOffline && res.ok) {
        // عادت الشبكة — ازامن تلقائياً
        // eslint-disable-next-line react-hooks/immutability
        syncNow();
      }
    } catch {
      setIsOnline(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostname, isOnline]);

  const syncNow = async () => {
    if (isSyncing || pendingOps === 0) return;
    setIsSyncing(true);
    await flushOutbox();
    setLastSync(new Date().toLocaleTimeString('ar-DZ'));
    setIsSyncing(false);
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    checkConnection();
    const interval = setInterval(checkConnection, 10000); // كل 10 ثواني
    return () => clearInterval(interval);
  }, [checkConnection]);

  return { isOnline, pendingOps, isSyncing, lastSync, syncNow, hostname, refreshPending: () => {} };
}
