import { useState, useEffect, useCallback } from 'react';
import { flushOutbox, usePendingOpsCount } from '../db/outbox';
import { getApiBase } from '../api/client';

type ConnectionSnapshot = {
  isOnline: boolean;
  isSyncing: boolean;
  lastSync: string | null;
};

let snapshot: ConnectionSnapshot = {
  isOnline: true,
  isSyncing: false,
  lastSync: null,
};

const listeners = new Set<() => void>();
let pollIntervalId: ReturnType<typeof setInterval> | null = null;
let subscriberCount = 0;
let checkInFlight: Promise<void> | null = null;

function notifySubscribers() {
  listeners.forEach(fn => fn());
}

async function runHealthCheck() {
  if (checkInFlight) return checkInFlight;
  checkInFlight = (async () => {
    try {
      const res = await fetch(`${getApiBase()}/api/health`, {
        signal:
          typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal
            ? AbortSignal.timeout(2000)
            : undefined,
      });
      const wasOffline = !snapshot.isOnline;
      if (snapshot.isOnline !== res.ok) {
        snapshot = { ...snapshot, isOnline: res.ok };
        notifySubscribers();
      }
      if (wasOffline && res.ok) {
        snapshot = { ...snapshot, isSyncing: true };
        notifySubscribers();
        await flushOutbox().catch(() => {});
        snapshot = {
          ...snapshot,
          isSyncing: false,
          lastSync: new Date().toLocaleTimeString('ar-DZ'),
        };
        notifySubscribers();
      }
    } catch {
      if (snapshot.isOnline !== false) {
        snapshot = { ...snapshot, isOnline: false };
        notifySubscribers();
      }
    } finally {
      checkInFlight = null;
    }
  })();
  return checkInFlight;
}

export function __resetServerConnectionForTests() {
  if (pollIntervalId) {
    clearInterval(pollIntervalId);
    pollIntervalId = null;
  }
  subscriberCount = 0;
  listeners.clear();
  checkInFlight = null;
  snapshot = { isOnline: true, isSyncing: false, lastSync: null };
}

export function useServerConnection() {
  const hostname =
    window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
  const [conn, setConn] = useState<ConnectionSnapshot>(snapshot);
  const pendingOps = usePendingOpsCount();

  useEffect(() => {
    const update = () => setConn(snapshot);
    listeners.add(update);
    subscriberCount += 1;

    if (subscriberCount === 1) {
      void runHealthCheck();
      pollIntervalId = setInterval(() => {
        void runHealthCheck();
      }, 10000);
    } else {
      update();
    }

    return () => {
      listeners.delete(update);
      subscriberCount = Math.max(0, subscriberCount - 1);
      if (subscriberCount === 0 && pollIntervalId) {
        clearInterval(pollIntervalId);
        pollIntervalId = null;
      }
    };
  }, []);

  const syncNow = useCallback(async () => {
    if (snapshot.isSyncing || pendingOps === 0) return;
    snapshot = { ...snapshot, isSyncing: true };
    notifySubscribers();
    try {
      await flushOutbox();
      snapshot = {
        ...snapshot,
        isSyncing: false,
        lastSync: new Date().toLocaleTimeString('ar-DZ'),
      };
    } finally {
      snapshot = { ...snapshot, isSyncing: false };
      notifySubscribers();
    }
  }, [pendingOps]);

  return {
    isOnline: conn.isOnline,
    pendingOps,
    isSyncing: conn.isSyncing,
    lastSync: conn.lastSync,
    syncNow,
    hostname,
    refreshPending: () => {},
  };
}
