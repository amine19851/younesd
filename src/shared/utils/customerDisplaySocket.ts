import { io, Socket } from 'socket.io-client';
import { getApiBase, getApiToken } from '../../api/client';
import { logger } from './logger';

export type DisplayCartItem = {
  cartItemId: string;
  name: string;
  price: number;
  qty: number;
  isScale?: boolean;
};

export type CustomerDisplayExchangeSummary = {
  returnTotal: number;
  saleTotal: number;
  netDiff: number;
};

export type CustomerDisplayCompletedSale = {
  invoiceNumber: string;
  totalDzd: number;
  paidDzd: number;
  changeDueDzd: number;
  documentType: 'sale' | 'return' | 'exchange';
  timestamp: number;
};

export type CustomerDisplayPayload = {
  cart: DisplayCartItem[];
  total: number;
  isReturnMode: boolean;
  isExchangeCart?: boolean;
  exchangeSummary?: CustomerDisplayExchangeSummary | null;
  lastCompletedSale?: CustomerDisplayCompletedSale | null;
  discount: number;
  updatedAt?: number;
  terminalId?: string;
  storeName?: string;
};

export type ConnectionStatus = 'connected_lan' | 'connected_local' | 'connecting' | 'disconnected';

let sharedPosSocket: Socket | null = null;

export function getTerminalId(): string {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      const urlTid = params.get('terminalId')?.trim();
      if (urlTid) {
        const clean = urlTid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
        if (clean) {
          if (window.localStorage) {
            localStorage.setItem('pos_terminal_id', clean);
          }
          return clean;
        }
      }
    }
    if (typeof window !== 'undefined' && window.localStorage) {
      return localStorage.getItem('pos_terminal_id') || 'term_1';
    }
  } catch {
    /* ignore */
  }
  return 'term_1';
}

export function getDisplayPairToken(): string {
  try {
    if (typeof window !== 'undefined' && window.location?.search) {
      const params = new URLSearchParams(window.location.search);
      const token = params.get('pairToken')?.trim();
      if (token) {
        if (window.sessionStorage) {
          sessionStorage.setItem('pos_display_pair_token', token);
        }
        return token;
      }
    }
    if (typeof window !== 'undefined' && window.sessionStorage) {
      return sessionStorage.getItem('pos_display_pair_token') || '';
    }
  } catch {
    /* ignore */
  }
  return '';
}

export function getCustomerDisplayPosSocket(): Socket | null {
  if (typeof window === 'undefined') return null;
  if (!sharedPosSocket) {
    try {
      const apiBase = getApiBase();
      const token = getApiToken();
      const terminalId = getTerminalId();
      sharedPosSocket = io(apiBase, {
        reconnectionAttempts: 5,
        reconnectionDelay: 2000,
        withCredentials: true,
        auth: token ? { token, terminalId } : { isCustomerDisplay: false, terminalId },
        query: { terminalId },
        autoConnect: true,
      });
      sharedPosSocket.on('connect_error', err => {
        logger.debug('POS customer display socket warning:', err.message);
      });
    } catch (e) {
      logger.warn('Failed to initialize POS customer display socket:', e);
    }
  }
  return sharedPosSocket;
}

export function resetCustomerDisplaySocket(): void {
  if (sharedPosSocket) {
    try {
      sharedPosSocket.disconnect();
    } catch {
      /* ignore */
    }
    sharedPosSocket = null;
  }
}

/**
 * Broadcasts cart state both locally via BroadcastChannel (instant <5ms)
 * and over network via Socket.IO for external tablets/screens.
 */
export function broadcastCartToCustomerDisplay(payload: CustomerDisplayPayload): void {
  const terminalId = payload.terminalId || getTerminalId();
  const enrichedPayload: CustomerDisplayPayload = {
    ...payload,
    terminalId,
    updatedAt: payload.updatedAt || Date.now(),
  };

  // 1. Local BroadcastChannel (Secondary screen on same computer, isolated per terminalId)
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(`pos_cart_channel_${terminalId}`);
      bc.postMessage(enrichedPayload);
      bc.close();
    }
  } catch (err) {
    logger.warn('BroadcastChannel broadcast error:', err);
  }

  // 2. Network Socket.IO (Tablet / Wi-Fi display)
  try {
    const socket = getCustomerDisplayPosSocket();
    if (socket) {
      socket.emit('customer_display:update', enrichedPayload);
    }
  } catch (err) {
    logger.warn('Socket customer display broadcast error:', err);
  }
}

/**
 * Subscribes to customer display cart updates across both
 * local BroadcastChannel and network Socket.IO.
 */
export function subscribeToCustomerDisplay(
  onData: (data: CustomerDisplayPayload) => void,
  onStatusChange?: (status: ConnectionStatus) => void
): () => void {
  let lastReceivedTimestamp = 0;
  let socketInstance: Socket | null = null;
  let bc: BroadcastChannel | null = null;
  let hasLanConnection = false;
  let hasLocalConnection = false;

  const updateStatus = () => {
    if (onStatusChange) {
      if (hasLanConnection) {
        onStatusChange('connected_lan');
      } else if (hasLocalConnection) {
        onStatusChange('connected_local');
      } else {
        onStatusChange('disconnected');
      }
    }
  };

  const applyUpdate = (incoming: CustomerDisplayPayload, source: 'local' | 'lan') => {
    const ts = incoming.updatedAt || 0;
    // Strictly monotonic: ignore older updates that arrived out of order
    if (ts < lastReceivedTimestamp && lastReceivedTimestamp > 0) {
      return;
    }
    lastReceivedTimestamp = ts || Date.now();
    if (source === 'lan') hasLanConnection = true;
    if (source === 'local') hasLocalConnection = true;
    updateStatus();
    onData(incoming);
  };

  const terminalId = getTerminalId();
  const pairToken = getDisplayPairToken();

  // 1. Subscribe to local BroadcastChannel (isolated by terminalId)
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      bc = new BroadcastChannel(`pos_cart_channel_${terminalId}`);
      bc.onmessage = event => {
        if (event && event.data) {
          hasLocalConnection = true;
          applyUpdate(event.data, 'local');
        }
      };
    }
  } catch (err) {
    logger.warn('BroadcastChannel subscription error:', err);
  }

  // 2. Subscribe to network Socket.IO (as customer display client)
  try {
    if (onStatusChange) onStatusChange('connecting');
    const apiBase = getApiBase();
    socketInstance = io(apiBase, {
      reconnectionAttempts: 10,
      reconnectionDelay: 1500,
      withCredentials: true,
      auth: pairToken
        ? { isCustomerDisplay: true, terminalId, pairToken }
        : { isCustomerDisplay: true, terminalId },
      query: pairToken
        ? { role: 'customer_display', terminalId, pairToken }
        : { role: 'customer_display', terminalId },
    });

    socketInstance.on('connect', () => {
      hasLanConnection = true;
      updateStatus();
      socketInstance?.emit('customer_display:join', { terminalId });
    });

    socketInstance.on('disconnect', () => {
      hasLanConnection = false;
      updateStatus();
    });

    socketInstance.on('customer_display:update', (data: CustomerDisplayPayload) => {
      applyUpdate(data, 'lan');
    });
  } catch (err) {
    logger.warn('Socket.IO customer display subscription error:', err);
  }

  return () => {
    if (bc) {
      try {
        bc.close();
      } catch {
        /* ignore */
      }
    }
    if (socketInstance) {
      try {
        socketInstance.disconnect();
      } catch {
        /* ignore */
      }
    }
  };
}
