import { renderHook, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  useCartLogic,
  loadInitialCartSnapshot,
  PRIMARY_STORAGE_KEY,
  LEGACY_STORAGE_KEY,
  BACKUP_STORAGE_KEY,
  type CartSnapshotV2,
} from '../hooks/useCartLogic';
import type { Product, CartItem } from '../../../../shared/types';

const mockProductA: Product = {
  id: 'prod_1',
  barcode: '613000001',
  name: 'حليب الصباح 1ل',
  category: 'مشروبات',
  shopStock: 20,
  warehouseStock: 50,
  minStock: 5,
  buyPrice: 80,
  buyPriceCents: 8000,
  sellPrice: 100,
  sellPriceCents: 10000,
  unitType: 'piece',
};

const mockProductB: Product = {
  id: 'prod_2',
  barcode: '613000002',
  name: 'بسكويت الشوكولاتة',
  category: 'حلويات',
  shopStock: 30,
  warehouseStock: 0,
  minStock: 2,
  buyPrice: 40,
  buyPriceCents: 4000,
  sellPrice: 60,
  sellPriceCents: 6000,
  unitType: 'piece',
};

describe('POS Modernization Wave 6 Suite (Cart Resilience & Debounced Persistence)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
  });

  describe('loadInitialCartSnapshot hydration & resilience', () => {
    it('returns empty object when localStorage is empty', () => {
      const snapshot = loadInitialCartSnapshot();
      expect(snapshot).toEqual({});
    });

    it('hydrates legacy V1 format (array of items under younespos_cart)', () => {
      const legacyItems: CartItem[] = [
        {
          ...mockProductA,
          cartItemId: 'item_1',
          qty: 2,
          price: 100,
          isScale: false,
          isWholesale: false,
          isSemiWholesale: false,
        },
      ];
      localStorage.setItem(LEGACY_STORAGE_KEY, JSON.stringify(legacyItems));

      const snapshot = loadInitialCartSnapshot();
      expect(snapshot.cart).toBeDefined();
      expect(snapshot.cart?.length).toBe(1);
      expect(snapshot.cart?.[0]?.name).toBe('حليب الصباح 1ل');
      expect(snapshot.cart?.[0]?.qty).toBe(2);
    });

    it('hydrates complete V2 snapshot (items, discount, paymentMethod, returnMode, cash/card)', () => {
      const v2Snapshot: CartSnapshotV2 = {
        version: 2,
        timestamp: 1700000000000,
        cart: [
          {
            ...mockProductB,
            cartItemId: 'item_2',
            qty: 3,
            price: 60,
            isScale: false,
            isWholesale: false,
            isSemiWholesale: false,
          },
        ],
        globalDiscount: 15,
        isReturnMode: true,
        paymentMethod: 'split',
        cashReceived: 100,
        cardReceived: 65,
      };
      localStorage.setItem(PRIMARY_STORAGE_KEY, JSON.stringify(v2Snapshot));

      const snapshot = loadInitialCartSnapshot();
      expect(snapshot.cart?.length).toBe(1);
      expect(snapshot.globalDiscount).toBe(15);
      expect(snapshot.isReturnMode).toBe(true);
      expect(snapshot.paymentMethod).toBe('split');
      expect(snapshot.cashReceived).toBe(100);
      expect(snapshot.cardReceived).toBe(65);
    });

    it('recovers from backup key when primary V2 JSON is corrupted (power-cut resilience)', () => {
      const backupSnapshot: CartSnapshotV2 = {
        version: 2,
        timestamp: 1699999999000,
        cart: [
          {
            ...mockProductA,
            cartItemId: 'item_recovered',
            qty: 5,
            price: 100,
            isScale: false,
            isWholesale: false,
            isSemiWholesale: false,
          },
        ],
        globalDiscount: 5,
        isReturnMode: false,
        paymentMethod: 'cash',
        cashReceived: 500,
        cardReceived: 0,
      };

      // Simulate partial corrupted write on primary and healthy backup
      localStorage.setItem(
        PRIMARY_STORAGE_KEY,
        '{"version":2,"timestamp":1700000000000,"cart":[{"broken'
      );
      localStorage.setItem(BACKUP_STORAGE_KEY, JSON.stringify(backupSnapshot));

      const snapshot = loadInitialCartSnapshot();
      expect(snapshot.cart?.length).toBe(1);
      expect(snapshot.cart?.[0]?.cartItemId).toBe('item_recovered');
      expect(snapshot.cart?.[0]?.qty).toBe(5);
    });
  });

  describe('useCartLogic debounced persistence & non-blocking scans', () => {
    it('does not immediately write synchronously on rapid item additions', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 1);
        result.current.addToCart(mockProductB, 2);
      });

      // Synchronous write was eliminated; localStorage remains empty until timer fires or flush
      expect(localStorage.getItem(PRIMARY_STORAGE_KEY)).toBeNull();
    });

    it('flushes full snapshot to storage when flushToStorageSync is called', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 3);
        result.current.setGlobalDiscount(20);
        result.current.setPaymentMethod('credit');
      });

      act(() => {
        result.current.flushToStorageSync();
      });

      const rawV2 = localStorage.getItem(PRIMARY_STORAGE_KEY);
      expect(rawV2).not.toBeNull();
      const parsedV2 = JSON.parse(rawV2!);
      expect(parsedV2.cart.length).toBe(1);
      expect(parsedV2.cart[0].qty).toBe(3);
      expect(parsedV2.globalDiscount).toBe(20);
      expect(parsedV2.paymentMethod).toBe('credit');

      // Legacy key is also populated for backward compatibility
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      expect(legacyRaw).not.toBeNull();
      const legacyParsed = JSON.parse(legacyRaw!);
      expect(legacyParsed.length).toBe(1);
    });

    it('clears all storage keys when clearCart() is executed', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 1);
      });

      act(() => {
        result.current.flushToStorageSync();
      });

      expect(localStorage.getItem(PRIMARY_STORAGE_KEY)).not.toBeNull();

      act(() => {
        result.current.clearCart();
      });

      expect(localStorage.getItem(PRIMARY_STORAGE_KEY)).toBeNull();
      expect(localStorage.getItem(LEGACY_STORAGE_KEY)).toBeNull();
      expect(result.current.cart.length).toBe(0);
      expect(result.current.globalDiscount).toBe(0);
    });
  });

  describe('beforeunload and visibilitychange emergency flush', () => {
    it('triggers sync flush and prevents accidental close on beforeunload when cart is not empty', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductA, 2);
      });

      // Beforeunload event simulation
      const beforeUnloadEvent = new Event('beforeunload', {
        cancelable: true,
      }) as BeforeUnloadEvent;
      window.dispatchEvent(beforeUnloadEvent);

      // Verify that flush occurred
      const stored = localStorage.getItem(PRIMARY_STORAGE_KEY);
      expect(stored).not.toBeNull();
      const parsed = JSON.parse(stored!);
      expect(parsed.cart.length).toBe(1);
      expect(parsed.cart[0].qty).toBe(2);
    });

    it('triggers sync flush on document visibilitychange to hidden', () => {
      const { result } = renderHook(() => useCartLogic());

      act(() => {
        result.current.addToCart(mockProductB, 4);
      });

      act(() => {
        Object.defineProperty(document, 'visibilityState', {
          value: 'hidden',
          configurable: true,
        });

        document.dispatchEvent(new Event('visibilitychange'));
      });

      const stored = localStorage.getItem(PRIMARY_STORAGE_KEY);
      expect(stored).not.toBeNull();
      const parsed = JSON.parse(stored!);
      expect(parsed.cart.length).toBe(1);
      expect(parsed.cart[0].qty).toBe(4);
    });
  });
});
