import { describe, it, expect, beforeEach } from 'vitest';
import 'fake-indexeddb/auto';
import { useNewSessionStore } from '../useNewSessionStore';
import { db } from '../../../../../db/database';
import type { Product } from '../../../../../shared/types';
import type { NewSessionDraft } from '../../types';

describe('useNewSessionStore (Phase 1 Integrity)', () => {
  const sampleProduct: Product = {
    id: 101,
    barcode: '613111222333',
    name: 'حليب مبستر 1 لتر',
    category: 'ألبان',
    shopStock: 50,
    warehouseStock: 20,
    minStock: 10,
    buyPrice: 95,
    sellPrice: 120,
  };

  beforeEach(async () => {
    await db.inventorySessionDrafts.clear();
    useNewSessionStore.setState({
      draft: null,
      searchTerm: '',
      submitProgress: null,
      submitErrors: [],
    });
  });

  describe('initDraft', () => {
    it('restores existing unfinished draft from IndexedDB instead of wiping it', async () => {
      const savedDraft: NewSessionDraft = {
        sessionId: 'sess-restore-1',
        createdBy: 'أمين المخزن',
        reason: 'جرد نهاية الشهر',
        status: 'draft',
        rows: [
          {
            productId: 101,
            productName: 'حليب مبستر 1 لتر',
            barcode: '613111222333',
            oldShop: 50,
            oldWarehouse: 20,
            countedShop: 48,
            countedWarehouse: 20,
            diffShop: -2,
            diffWarehouse: 0,
            valueDiff: -190,
            unitCost: 95,
          },
        ],
      };
      await db.inventorySessionDrafts.put(savedDraft);

      await useNewSessionStore.getState().initDraft('مستخدم آخر', 'جرد دوري');

      const currentDraft = useNewSessionStore.getState().draft;
      expect(currentDraft).not.toBeNull();
      expect(currentDraft?.sessionId).toBe('sess-restore-1');
      expect(currentDraft?.createdBy).toBe('أمين المخزن');
      expect(currentDraft?.reason).toBe('جرد نهاية الشهر');
      expect(currentDraft?.rows).toHaveLength(1);
      expect(currentDraft!.rows[0]!.countedShop).toBe(48);
    });

    it('creates a fresh session if no draft exists in IndexedDB', async () => {
      await useNewSessionStore.getState().initDraft('مسؤول الفرع', 'جرد سنوي');

      const currentDraft = useNewSessionStore.getState().draft;
      expect(currentDraft).not.toBeNull();
      expect(currentDraft?.createdBy).toBe('مسؤول الفرع');
      expect(currentDraft?.reason).toBe('جرد سنوي');
      expect(currentDraft?.rows).toHaveLength(0);
      expect(currentDraft?.status).toBe('draft');
    });
  });

  describe('addProduct barcode scan vs manual pick', () => {
    beforeEach(async () => {
      await useNewSessionStore.getState().startSession('مسؤول الجرد', 'جرد دوري');
    });

    it('starts count at 1 on first scan when scanned via barcode (isScan: true)', async () => {
      // First barcode scan
      await useNewSessionStore.getState().addProduct(sampleProduct, { isScan: true });

      let draft = useNewSessionStore.getState().draft;
      expect(draft?.rows).toHaveLength(1);
      expect(draft!.rows[0]!.productId).toBe(101);
      expect(draft!.rows[0]!.oldShop).toBe(50);
      expect(draft!.rows[0]!.countedShop).toBe(1); // Crucial fix: countedShop must be 1, NOT 50!
      expect(draft!.rows[0]!.diffShop).toBe(-49); // 1 - 50 = -49

      // Second barcode scan of the same product
      await useNewSessionStore.getState().addProduct(sampleProduct, { isScan: true });

      draft = useNewSessionStore.getState().draft;
      expect(draft?.rows).toHaveLength(1); // Stays 1 row, incremented
      expect(draft!.rows[0]!.countedShop).toBe(2); // Increments to 2
      expect(draft!.rows[0]!.diffShop).toBe(-48); // 2 - 50 = -48

      // Third barcode scan
      await useNewSessionStore.getState().addProduct(sampleProduct, { isScan: true });

      draft = useNewSessionStore.getState().draft;
      expect(draft!.rows[0]!.countedShop).toBe(3);
    });

    it('defaults to oldShop (diff = 0) when picked manually from search list (isScan: false)', async () => {
      // Manually picked from search list
      await useNewSessionStore.getState().addProduct(sampleProduct, { isScan: false });

      const draft = useNewSessionStore.getState().draft;
      expect(draft?.rows).toHaveLength(1);
      expect(draft!.rows[0]!.productId).toBe(101);
      expect(draft!.rows[0]!.oldShop).toBe(50);
      expect(draft!.rows[0]!.countedShop).toBe(50);
      expect(draft!.rows[0]!.diffShop).toBe(0);
      expect(draft!.rows[0]!.valueDiff).toBe(0);
    });
  });

  describe('updateCount and removeRow', () => {
    beforeEach(async () => {
      await useNewSessionStore.getState().startSession('مسؤول الجرد', 'جرد');
      await useNewSessionStore.getState().addProduct(sampleProduct, { isScan: false });
    });

    it('updates countedShop and recalculates diffShop and valueDiff correctly', async () => {
      await useNewSessionStore.getState().updateCount(101, 'countedShop', 45);

      const draft = useNewSessionStore.getState().draft;
      expect(draft!.rows[0]!.countedShop).toBe(45);
      expect(draft!.rows[0]!.diffShop).toBe(-5); // 45 - 50 = -5
      expect(draft!.rows[0]!.valueDiff).toBe(-475); // -5 * 95 = -475
    });

    it('removes row and persists update', async () => {
      await useNewSessionStore.getState().removeRow(101);

      const draft = useNewSessionStore.getState().draft;
      expect(draft?.rows).toHaveLength(0);
    });
  });

  describe('cleanupStaleDrafts (Draft Retention)', () => {
    it('deletes empty drafts older than 7 days and completed drafts while retaining recent active drafts', async () => {
      const eightDaysAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
      const oneDayAgo = new Date(Date.now() - 1 * 24 * 60 * 60 * 1000).toISOString();

      // 1. Stale empty draft (> 7 days) -> should be deleted
      await db.inventorySessionDrafts.put({
        sessionId: 'sess-stale-empty',
        createdBy: 'test',
        reason: 'old',
        status: 'draft',
        rows: [],
        createdAt: eightDaysAgo,
      });

      // 2. Completed / submitted draft -> should be deleted
      await db.inventorySessionDrafts.put({
        sessionId: 'sess-completed',
        createdBy: 'test',
        reason: 'done',
        status: 'submitting',
        rows: [],
        createdAt: oneDayAgo,
      });

      // 3. Recent draft with rows -> should be preserved
      await db.inventorySessionDrafts.put({
        sessionId: 'sess-active-recent',
        createdBy: 'test',
        reason: 'active',
        status: 'draft',
        rows: [
          {
            productId: 101,
            productName: 'حليب',
            barcode: '613',
            oldShop: 10,
            oldWarehouse: 0,
            countedShop: 10,
            countedWarehouse: 0,
            diffShop: 0,
            diffWarehouse: 0,
            valueDiff: 0,
            unitCost: 100,
          },
        ],
        createdAt: oneDayAgo,
      });

      await useNewSessionStore.getState().cleanupStaleDrafts();

      const remainingDrafts = (await db.inventorySessionDrafts.toArray()) as NewSessionDraft[];
      expect(remainingDrafts).toHaveLength(1);
      expect(remainingDrafts[0]?.sessionId).toBe('sess-active-recent');
    });
  });
});
