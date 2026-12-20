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

export function isEffectivelyOnline(
  state: Pick<NetworkStatusState, 'isConnected' | 'isInternetReachable'>
): boolean {
  if (!state.isConnected) return false;
  if (state.isInternetReachable === false) return false;
  return true;
}
