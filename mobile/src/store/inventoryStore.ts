import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

export interface ScannedItem {
  id: string; // UUID-like event_id
  barcode: string;
  quantity: number;
  timestamp: string;
  isSynced: boolean;
}

function createEventId(): string {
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

interface InventoryState {
  scannedItems: ScannedItem[];
  addItem: (barcode: string, quantity: number) => void;
  updateQuantity: (id: string, newQuantity: number) => void;
  setQuantityExact: (id: string, newQuantity: number) => void;
  removeItem: (id: string) => void;
  markAsSynced: (ids: string[]) => void;
  markSnapshotSynced: (entries: Array<{ id: string; quantity: number }>) => void;
  clearSyncedItems: () => void;
}

export const useInventoryStore = create<InventoryState>()(
  persist(
    set => ({
      scannedItems: [],
      addItem: (barcode, quantity) =>
        set(state => {
          const cleanQty = Number.isFinite(quantity) ? Number(quantity.toFixed(3)) : 0;
          if (cleanQty < 0) return state;
          const existingIndex = state.scannedItems.findIndex(
            item => !item.isSynced && item.barcode === barcode
          );
          if (existingIndex !== -1) {
            const nextItems = state.scannedItems.map((item, idx) =>
              idx === existingIndex
                ? {
                    ...item,
                    quantity: Number((item.quantity + cleanQty).toFixed(3)),
                    timestamp: new Date().toISOString(),
                  }
                : item
            );
            return { scannedItems: nextItems };
          }
          const newItem: ScannedItem = {
            id: createEventId(),
            barcode,
            quantity: cleanQty,
            timestamp: new Date().toISOString(),
            isSynced: false,
          };
          return { scannedItems: [...state.scannedItems, newItem] };
        }),
      updateQuantity: (id, newQuantity) =>
        set(state => {
          if (newQuantity <= 0) {
            return { scannedItems: state.scannedItems.filter(item => item.id !== id) };
          }
          const cleanQty = Number(newQuantity.toFixed(3));
          return {
            scannedItems: state.scannedItems.map(item => {
              if (item.id !== id) return item;
              if (item.isSynced) {
                return {
                  ...item,
                  id: createEventId(),
                  quantity: cleanQty,
                  timestamp: new Date().toISOString(),
                  isSynced: false,
                };
              }
              return { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            }),
          };
        }),
      setQuantityExact: (id, newQuantity) =>
        set(state => {
          if (!Number.isFinite(newQuantity) || newQuantity < 0) return state;
          const cleanQty = Number(newQuantity.toFixed(3));
          return {
            scannedItems: state.scannedItems.map(item => {
              if (item.id !== id) return item;
              if (item.isSynced) {
                return {
                  ...item,
                  id: createEventId(),
                  quantity: cleanQty,
                  timestamp: new Date().toISOString(),
                  isSynced: false,
                };
              }
              return { ...item, quantity: cleanQty, timestamp: new Date().toISOString() };
            }),
          };
        }),
      removeItem: id =>
        set(state => ({
          scannedItems: state.scannedItems.filter(item => item.id !== id),
        })),
      markAsSynced: ids =>
        set(state => ({
          scannedItems: state.scannedItems.map(item =>
            ids.includes(item.id) ? { ...item, isSynced: true } : item
          ),
        })),
      markSnapshotSynced: entries =>
        set(state => {
          const snapshotMap = new Map(entries.map(e => [e.id, e.quantity]));
          return {
            scannedItems: state.scannedItems.map(item => {
              if (!snapshotMap.has(item.id)) return item;
              const sentQty = snapshotMap.get(item.id)!;
              // If the user scanned or edited this item while the HTTP push was in flight,
              // keep it unsynced so the updated quantity is never silently dropped.
              if (Math.abs(item.quantity - sentQty) > 1e-6) {
                return item;
              }
              return { ...item, isSynced: true };
            }),
          };
        }),
      clearSyncedItems: () =>
        set(state => ({
          scannedItems: state.scannedItems.filter(item => !item.isSynced),
        })),
    }),
    {
      name: 'pos-inventory-storage',
      storage: createJSONStorage(() => AsyncStorage),
    }
  )
);
