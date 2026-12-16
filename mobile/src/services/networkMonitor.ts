import NetInfo, { type NetInfoState } from '@react-native-community/netinfo';
import { create } from 'zustand';

export interface NetworkStatusState {
  isConnected: boolean;
  isInternetReachable: boolean | null;
  connectionType: string;
  lastOnlineAt: string | null;
  setNetworkState: (next: {
    isConnected: boolean;
    isInternetReachable: boolean | null;
    connectionType: string;
  }) => void;
}

export const useNetworkStatusStore = create<NetworkStatusState>()(set => ({
  isConnected: true,
  isInternetReachable: null,
  connectionType: 'unknown',
  lastOnlineAt: null,
  setNetworkState: next =>
    set(prev => ({
      isConnected: next.isConnected,
      isInternetReachable: next.isInternetReachable,
      connectionType: next.connectionType,
      lastOnlineAt: next.isConnected ? new Date().toISOString() : prev.lastOnlineAt,
    })),
}));

export function isEffectivelyOnline(state: Pick<NetworkStatusState, 'isConnected' | 'isInternetReachable'>): boolean {
  if (!state.isConnected) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}

export interface NetworkMonitorOptions {
  onReconnect?: () => void | Promise<void>;
  debounceMs?: number;
}

/**
 * Starts a single NetInfo listener that updates `useNetworkStatusStore` and triggers
 * `onReconnect` (debounced) whenever connectivity transitions from offline -> online.
 */
export function startMobileNetworkMonitor(options?: NetworkMonitorOptions): () => void {
  const debounceMs = options?.debounceMs ?? 1_500;
  let wasOnline = isEffectivelyOnline(useNetworkStatusStore.getState());
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const handleState = (raw: NetInfoState) => {
    const isConnected = raw.isConnected !== false;
    const isInternetReachable =
      typeof raw.isInternetReachable === 'boolean' ? raw.isInternetReachable : null;
    const connectionType = typeof raw.type === 'string' ? raw.type : 'unknown';

    useNetworkStatusStore.getState().setNetworkState({
      isConnected,
      isInternetReachable,
      connectionType,
    });

    const nowOnline = isEffectivelyOnline({ isConnected, isInternetReachable });
    if (!wasOnline && nowOnline && options?.onReconnect) {
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void options.onReconnect?.();
      }, debounceMs);
    } else if (!nowOnline && reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    wasOnline = nowOnline;
  };

  let unsubscribe: (() => void) | null = null;
  try {
    if (typeof NetInfo?.fetch === 'function') {
      void NetInfo.fetch()
        .then(handleState)
        .catch(() => {});
    }
    if (typeof NetInfo?.addEventListener === 'function') {
      unsubscribe = NetInfo.addEventListener(handleState);
    }
  } catch {
    // NetInfo native module unavailable in non-native environments
  }

  return () => {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (unsubscribe) {
      unsubscribe();
      unsubscribe = null;
    }
  };
}
