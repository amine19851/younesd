import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  enqueueOutboxEvent,
  loadInventoryCountsFromSqlite,
  markOutboxEventDeadLetter,
  migrateLegacyAsyncInventoryToSqlite,
  retryDeadLetterOutboxEvent,
  syncInventoryCountsToSqlite,
} from '../db/outboxRepository';

export interface ScannedItem {
  id: string; // UUID-like event_id
  barcode: string;
  quantity: number;
  timestamp: string;
  isSynced: boolean;
  deadLetterReason?: string;
}

export function createInventoryEventId(): string {
  const g = globalThis as { crypto?: { randomUUID?: () => string } };
  if (typeof g.crypto?.randomUUID === 'function') {
    return `scan_${g.crypto.randomUUID()}`;
  }
  const partA = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  const partB = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  return `scan_${Date.now().toString(36)}_${partA}${partB}`;
}

function mirrorItemsToSqlite(items: ScannedItem[]): void {
  void syncInventoryCountsToSqlite(items).catch(() => {});
}

function enqueueInventoryCountToOutbox(item: ScannedItem): void {
  const createdAtSec =
    item.timestamp && Number.isFinite(Date.parse(item.timestamp))
      ? Math.floor(Date.parse(item.timestamp) / 1000)
      : Math.floor(Date.now() / 1000);
  void enqueueOutboxEvent({
    eventId: item.id,
    entityType: 'inventory_count',
    entityId: item.barcode,
    action: 'INSERT',
    payload: { counted: item.quantity },
    createdAtSec,
  }).catch(() => {});
}

interface InventoryState {
  scannedItems: ScannedItem[];
  addItem: (barcode: string, quantity: number) => void;
  updateQuantity: (id: string, newQuantity: number) => void;
  setQuantityExact: (id: string, newQuantity: number) => void;
  removeItem: (id: string) => void;
  markAsSynced: (ids: string[]) => void;
  markSnapshotSynced: (entries: Array<{ id: string; quantity: number }>) => void;
  markItemDeadLetter: (id: string, reason: string) => void;
  retryDeadLetterItem: (id: string) => void;
  clearSyncedItems: () => void;
  hydrateFromSqlite: () => Promise<void>;
}

export const useInventoryStore = create<InventoryState>()(
  persist(
    (set, get) => ({
      scannedItems: [],
      addItem: (barcode, quantity) =>
        set(state => {
          const cleanQty = Number.isFinite(quantity) ? Number(quantity.toFixed(3)) : 0;
          if (cleanQty < 0) return state;
          const existingIndex = state.scannedItems.findIndex(
            item => !item.isSynced && !item.deadLetterReason && item.barcode === barcode
          );
          if (existingIndex !== -1) {
            let updatedItem: ScannedItem | null = null;
            const nextItems = state.scannedItems.map((item, idx) => {
              if (idx !== existingIndex) return item;
              updatedItem = {
                ...item,
                quantity: Number((item.quantity + cleanQty).toFixed(3)),
                timestamp: new Date().toISOString(),
              };
              return updatedItem;
            });
            mirrorItemsToSqlite(nextItems);
            if (updatedItem) enqueueInventoryCountToOutbox(updatedItem);
            return { scannedItems: nextItems };
          }
          const newItem: ScannedItem = {
            id: createInventoryEventId(),
            barcode,
            quantity: cleanQty,
            timestamp: new Date().toISOString(),
            isSynced: false,
          };
          const nextItems = [...state.scannedItems, newItem];
          mirrorItemsToSqlite(nextItems);
          enqueueInventoryCountToOutbox(newItem);
          return { scannedItems: nextItems };
        }),
      updateQuantity: (id, newQuantity) =>
        set(state => {
          if (newQuantity <= 0) {
            const nextItems = state.scannedItems.filter(item => item.id !== id);
            mirrorItemsToSqlite(nextItems);
            return { scannedItems: nextItems };
          }
          const cleanQty = Number(newQuantity.toFixed(3));
          let changedItem: ScannedItem | null = null;
          const nextItems = state.scannedItems.map(item => {
            if (item.id !== id) return item;
            if (item.isSynced || item.deadLetterReason) {
              changedItem = {
                ...item,
                id: createInventoryEventId(),
                quantity: cleanQty,
                timestamp: new Date().toISOString(),
                isSynced: false,
                deadLetterReason: undefined,
              };
              return changedItem;
            }
            changedItem = { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            return changedItem;
          });
          mirrorItemsToSqlite(nextItems);
          if (changedItem) enqueueInventoryCountToOutbox(changedItem);
          return { scannedItems: nextItems };
        }),
      setQuantityExact: (id, newQuantity) =>
        set(state => {
          if (!Number.isFinite(newQuantity) || newQuantity < 0) return state;
          const cleanQty = Number(newQuantity.toFixed(3));
          let changedItem: ScannedItem | null = null;
          const nextItems = state.scannedItems.map(item => {
            if (item.id !== id) return item;
            if (item.isSynced || item.deadLetterReason) {
              changedItem = {
                ...item,
                id: createInventoryEventId(),
                quantity: cleanQty,
                timestamp: new Date().toISOString(),
                isSynced: false,
                deadLetterReason: undefined,
              };
              return changedItem;
            }
            changedItem = { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            return changedItem;
          });
          mirrorItemsToSqlite(nextItems);
          if (changedItem) enqueueInventoryCountToOutbox(changedItem);
          return { scannedItems: nextItems };
        }),
      removeItem: id =>
        set(state => {
          const nextItems = state.scannedItems.filter(item => item.id !== id);
          mirrorItemsToSqlite(nextItems);
          return { scannedItems: nextItems };
        }),
      markAsSynced: ids =>
        set(state => {
          const nextItems = state.scannedItems.map(item =>
            ids.includes(item.id) ? { ...item, isSynced: true, deadLetterReason: undefined } : item
          );
          mirrorItemsToSqlite(nextItems);
          return { scannedItems: nextItems };
        }),
      markSnapshotSynced: entries =>
        set(state => {
          const snapshotMap = new Map(entries.map(e => [e.id, e.quantity]));
          const rotatedItems: ScannedItem[] = [];
          const nextItems = state.scannedItems.map(item => {
            if (!snapshotMap.has(item.id)) return item;
            const sentQty = snapshotMap.get(item.id)!;
            // If the user scanned or edited this item while the HTTP push was in flight,
            // rotate event_id immediately so the next push is NOT silently ignored by
            // server-side `INSERT OR IGNORE INTO sync_events (event_id)`.
            if (Math.abs(item.quantity - sentQty) > 1e-6) {
              const rotated: ScannedItem = {
                ...item,
                id: createInventoryEventId(),
                isSynced: false,
                deadLetterReason: undefined,
                timestamp: new Date().toISOString(),
              };
              rotatedItems.push(rotated);
              return rotated;
            }
            return { ...item, isSynced: true, deadLetterReason: undefined };
          });
          mirrorItemsToSqlite(nextItems);
          rotatedItems.forEach(enqueueInventoryCountToOutbox);
          return { scannedItems: nextItems };
        }),
      markItemDeadLetter: (id, reason) =>
        set(state => {
          const cleanReason = reason?.trim() || 'رفض الخادم هذا الحدث (INVALID_EVENT_PAYLOAD)';
          const nextItems = state.scannedItems.map(item =>
            item.id === id ? { ...item, isSynced: false, deadLetterReason: cleanReason } : item
          );
          mirrorItemsToSqlite(nextItems);
          void markOutboxEventDeadLetter(id, cleanReason).catch(() => {});
          return { scannedItems: nextItems };
        }),
      retryDeadLetterItem: id =>
        set(state => {
          const target = state.scannedItems.find(item => item.id === id);
          if (!target) return state;
          const nextEventId = createInventoryEventId();
          const retried: ScannedItem = {
            ...target,
            id: nextEventId,
            isSynced: false,
            deadLetterReason: undefined,
            timestamp: new Date().toISOString(),
          };
          const nextItems = state.scannedItems.map(item => (item.id === id ? retried : item));
          mirrorItemsToSqlite(nextItems);
          void retryDeadLetterOutboxEvent(id, nextEventId)
            .then(moved => {
              if (!moved) enqueueInventoryCountToOutbox(retried);
            })
            .catch(() => {});
          return { scannedItems: nextItems };
        }),
      clearSyncedItems: () =>
        set(state => {
          const nextItems = state.scannedItems.filter(item => !item.isSynced);
          mirrorItemsToSqlite(nextItems);
          return { scannedItems: nextItems };
        }),
      hydrateFromSqlite: async () => {
        await migrateLegacyAsyncInventoryToSqlite('pos-inventory-storage');
        const rows = await loadInventoryCountsFromSqlite();
        if (!rows || rows.length === 0) return;
        const current = get().scannedItems;
        if (current.length > 0) return;
        set({
          scannedItems: rows.map(row => ({
            id: row.id,
            barcode: row.barcode,
            quantity: Number(row.quantity) || 0,
            timestamp: row.timestamp,
            isSynced: row.is_synced === 1,
            ...(row.dead_letter_reason ? { deadLetterReason: row.dead_letter_reason } : {}),
          })),
        });
      },
    }),
    {
      name: 'pos-inventory-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
