import { useState, useEffect, useCallback } from 'react';
import { flushOutbox } from '../db/outbox';
import { getApiBase } from '../api/client';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/database';

export function useServerConnection() {
  const hostname =
    window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
  const [isOnline, setIsOnline] = useState(true);
  const pendingOps = useLiveQuery(
    () => db.outbox.where('status').anyOf('pending', 'failed', 'inflight').count(),
    [],
    0
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);

  const syncNow = useCallback(async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    try {
      await flushOutbox();
      setLastSync(new Date().toLocaleTimeString('ar-DZ'));
    } finally {
      setIsSyncing(false);
    }
  }, [isSyncing]);

  const checkConnection = useCallback(async () => {
    try {
      const res = await fetch(`${getApiBase()}/api/health`, { signal: AbortSignal.timeout(2000) });
      const wasOffline = !isOnline;
      setIsOnline(res.ok);
      if (res.ok && (wasOffline || pendingOps > 0)) {
        void syncNow();
      }
    } catch {
      setIsOnline(false);
    }
  }, [isOnline, pendingOps, syncNow]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void checkConnection();
    const interval = setInterval(() => void checkConnection(), 10000); // كل 10 ثواني
    return () => clearInterval(interval);
  }, [checkConnection]);

  return { isOnline, pendingOps, isSyncing, lastSync, syncNow, hostname, refreshPending: () => {} };
}
