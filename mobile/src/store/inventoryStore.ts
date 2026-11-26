import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import AsyncStorage from '@react-native-async-storage/async-storage';

interface ScannedItem {
  id: string; // UUID
  barcode: string;
  quantity: number;
  timestamp: string;
  isSynced: boolean;
}

interface InventoryState {
  scannedItems: ScannedItem[];
  addItem: (barcode: string, quantity: number) => void;
  updateQuantity: (id: string, newQuantity: number) => void;
  removeItem: (id: string) => void;
  markAsSynced: (ids: string[]) => void;
  clearSyncedItems: () => void;
}

export const useInventoryStore = create<InventoryState>()(
  persist(
    set => ({
      scannedItems: [],
      addItem: (barcode, quantity) =>
        set(state => {
          const existingIndex = state.scannedItems.findIndex(
            item => !item.isSynced && item.barcode === barcode
          );
          if (existingIndex !== -1) {
            const nextItems = state.scannedItems.map((item, idx) =>
              idx === existingIndex
                ? {
                    ...item,
                    quantity: item.quantity + quantity,
                    timestamp: new Date().toISOString(),
                  }
                : item
            );
            return { scannedItems: nextItems };
          }
          const newItem: ScannedItem = {
            id: 'scan_' + Date.now() + '_' + Math.random().toString(36).substring(7),
            barcode,
            quantity,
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
          return {
            scannedItems: state.scannedItems.map(item => {
              if (item.id !== id) return item;
              if (item.isSynced) {
                return {
                  ...item,
                  id: 'scan_' + Date.now() + '_' + Math.random().toString(36).substring(7),
                  quantity: newQuantity,
                  timestamp: new Date().toISOString(),
                  isSynced: false,
                };
              }
              return { ...item, quantity: newQuantity, timestamp: new Date().toISOString() };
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
