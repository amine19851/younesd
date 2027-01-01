import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater, OcrInvoiceProduct, OcrIngestOptions } from '../storeTypes';
import { calculateInvoiceDueDate } from '../../modules/Purchases/Suppliers/utils/supplierInvoiceUtils';
import { Product, ErpDocument } from '../../shared/types';
import {
  Supplier,
  PurchaseOrder,
  SupplierInvoice,
  PurchaseOrderItem,
} from '../../data/procurementTypes';
import { parseProduct, parseDocument } from '../../shared/utils/parseProduct';
import { safeBulkPut } from '../../db/repositories/repository';
import { db } from '../../db/database';
import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { warehouseEnabled } from '../../shared/config/features';
import { toCents, fromCents, addCents, mulCents } from '../../core/financial/money';
import { getAllProductBarcodes } from '../../shared/utils/scaleBarcode';

export const createInventorySlice: StateCreator<
  AppState,
  [],
  [],
  AppState['setProducts'] extends unknown
    ? Pick<
        AppState,
        | 'products'
        | 'documents'
        | 'draftInvoices'
        | 'setProducts'
        | 'upsertProduct'
        | 'removeProduct'
        | 'updateProductsDelta'
        | 'setDocuments'
        | 'mergeDocumentsDelta'
        | 'setDraftInvoices'
        | 'ingestOcrInvoice'
        | 'cancelInvoice'
      >
    : never
> = (set, get) => ({
  products: [],
  documents: [],
  draftInvoices: [],

  setProducts: async (updater: ArrayUpdater<Product>, opts?: { persist?: boolean }) => {
    const nextProducts = typeof updater === 'function' ? updater(get().products) : updater;
    const parsedProducts = nextProducts.map(parseProduct);
    set({ products: parsedProducts });
    if (opts?.persist !== false) {
      await safeBulkPut(db.products, parsedProducts, 'writing products to Dexie');
    }
  },

  upsertProduct: async (product: Product) => {
    const parsedProduct = parseProduct(product);
    set((state: AppState) => {
      const exists = state.products.some((p: Product) => p.id === parsedProduct.id);
      return {
        products: exists
          ? state.products.map((p: Product) => (p.id === parsedProduct.id ? parsedProduct : p))
          : [...state.products, parsedProduct],
      };
    });
    await db.products.put(parsedProduct);
  },

  removeProduct: async (id: string | number) => {
    set((state: AppState) => ({
      products: state.products.filter((p: Product) => p.id !== id && p.id !== Number(id)),
    }));
    await db.products.delete(id as never);
  },

  updateProductsDelta: async (
    changedProducts: Partial<Product>[],
    deletedIds: Array<string | number> = []
  ) => {
    const delSet = new Set(deletedIds.map(String));
    const newProducts = get().products.filter(p => !delSet.has(String(p.id)));
    const dbUpdates: Product[] = [];

    changedProducts.forEach((changed: Partial<Product>) => {
      if (!changed || changed.id === undefined || changed.id === null) return;
      const changedId = String(changed.id);
      if (delSet.has(changedId)) return;

      const index = newProducts.findIndex((p: Product) => String(p.id) === changedId);
      const existing = index !== -1 ? newProducts[index] : undefined;
      // Preserve existing product fields when callers (e.g. rollbacks/deltas) pass partial patches
      const mergedInput = existing
        ? {
            ...existing,
            ...Object.fromEntries(
              Object.entries(changed).filter(([, value]) => value !== undefined)
            ),
          }
        : changed;
      const parsedProduct = parseProduct(mergedInput) as Product;

      if (index !== -1) {
        newProducts[index] = parsedProduct;
      } else {
        newProducts.push(parsedProduct);
      }
      dbUpdates.push(parsedProduct);
    });

    set({ products: newProducts });

    if (dbUpdates.length > 0) {
      await safeBulkPut(db.products, dbUpdates, 'updating delta to Dexie');
    }
    if (deletedIds.length > 0 && typeof db.products.delete === 'function') {
      await Promise.all(
        deletedIds.map(id => {
          const numId = Number(id);
          return db.products.delete((Number.isInteger(numId) ? numId : id) as never);
        })
      );
    }
  },

  setDocuments: async (updater: ArrayUpdater<ErpDocument>) => {
    const rawDocs = typeof updater === 'function' ? updater(get().documents) : updater;
    const nextDocs = Array.isArray(rawDocs) ? rawDocs : [];
    set({ documents: nextDocs });
    await safeBulkPut(db.documents, nextDocs, 'writing documents to Dexie');
  },

  mergeDocumentsDelta: async (changedDocs: Partial<ErpDocument>[]) => {
    const parsed = changedDocs.filter(Boolean).map(d => {
      const rawClientDocId =
        typeof (d as { clientDocId?: unknown }).clientDocId === 'string'
          ? String((d as { clientDocId?: unknown }).clientDocId)
          : undefined;
      return { doc: { ...parseDocument(d), pendingSync: false }, clientDocId: rawClientDocId };
    });
    if (parsed.length === 0) return;

    const obsoleteClientIds = new Set<string>();
    parsed.forEach(({ doc, clientDocId }) => {
      if (clientDocId && clientDocId !== String(doc.id)) {
        obsoleteClientIds.add(clientDocId);
      }
    });

    set((state: AppState) => {
      const next = state.documents.filter(d => !obsoleteClientIds.has(String(d.id)));
      for (const { doc } of parsed) {
        const idx = next.findIndex(d => String(d.id) === String(doc.id));
        if (idx !== -1) next[idx] = doc;
        else next.unshift(doc);
      }
      // Sort newest first so capping at 2000 preserves most recent local & server documents
      next.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
      return { documents: next.length > 2000 ? next.slice(0, 2000) : next };
    });
    if (obsoleteClientIds.size > 0 && db.documents && typeof db.documents.delete === 'function') {
      await Promise.all(
        Array.from(obsoleteClientIds).map(cid => db.documents.delete(cid as never))
      );
    }
    await safeBulkPut(
      db.documents,
      parsed.map(p => p.doc),
      'merging documents delta to Dexie'
    );
  },

  setDraftInvoices: async (updater: ArrayUpdater<ErpDocument>) => {
    const nextDrafts = typeof updater === 'function' ? updater(get().draftInvoices) : updater;
    set({ draftInvoices: nextDrafts });
    // @ts-expect-error // draft_invoices may be absent in some db versions
    if (db.draft_invoices) {
      // @ts-expect-error // draft_invoices may be absent in some db versions
      await safeBulkPut(db.draft_invoices, nextDrafts, 'writing draft_invoices to Dexie');
    }
  },

  ingestOcrInvoice: async (
    ocrProducts: OcrInvoiceProduct[],
    supplierId: string | number,
    totalAmount: number,
    invoiceNumber?: string,
    options?: OcrIngestOptions
  ) => {
    const state = get();

    if (!supplierId || supplierId === '') {
      throw new Error('Cannot ingest OCR invoice: supplierId is missing.');
    }
    const supplierObj = state.suppliers.find((s: Supplier) => s.id === supplierId);
    if (!supplierObj) {
      throw new Error(
        `Cannot ingest OCR invoice: Supplier with id ${supplierId} does not exist in local state.`
      );
    }

    const newPoId = `PO-${uuid()}`;
    const newInvoiceId = `INV-${newPoId}`;
    const rawDate = options?.invoiceDate ? String(options.invoiceDate).trim() : '';
    const invoiceDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
      ? rawDate.slice(0, 10)
      : (new Date().toISOString().split('T')[0] ?? new Date().toISOString());
    const dueDate = calculateInvoiceDueDate(invoiceDate, supplierObj.paymentTerms);
    const discountAmount = Math.max(0, Number(options?.discountAmount) || 0);
    const taxAmount = Math.max(0, Number(options?.taxAmount) || 0);
    const stampDuty = Math.max(0, Number(options?.stampDuty) || 0);

    const poItems: PurchaseOrderItem[] = [];
    const updatedProductsMap = new Map<string, Product>();
    const newProductsToCreate: Product[] = [];
    const targetLocation: 'warehouse' | 'shop' =
      options?.targetLocation === 'warehouse' || options?.targetLocation === 'shop'
        ? options.targetLocation
        : warehouseEnabled || Boolean(state.settings?.enableWarehouse)
          ? 'warehouse'
          : 'shop';
    const isAdminActor = (() => {
      const rawRole = state.currentUser?.role;
      if (!rawRole) return true;
      const name = typeof rawRole === 'string' ? rawRole : rawRole.name;
      return !name || name === 'admin';
    })();
    const purchaseProductsPayload: Array<{
      productId: string | number;
      qtyAdded: number;
      buyPrice: number;
      sellPrice?: number;
      barcode?: string;
      forcePrice?: boolean;
      location: 'warehouse' | 'shop';
      batchNumber?: string;
      expiryDate?: string;
    }> = [];

    const isActiveProduct = (sp: Product) => sp.status !== 'deleted' && sp.status !== 'archived';
    const matchesBarcode = (sp: Product, code: string) => getAllProductBarcodes(sp).includes(code);

    ocrProducts.forEach((p: OcrInvoiceProduct) => {
      const finalBarcode = p.barcode ? String(p.barcode).trim() : '';
      const qty = p.convertedQty ?? p.qty;

      let existingProduct: Product | undefined;
      if (p.productId !== undefined && p.productId !== null && String(p.productId).trim() !== '') {
        existingProduct =
          updatedProductsMap.get(String(p.productId)) ||
          state.products.find((sp: Product) => String(sp.id) === String(p.productId));
      }

      if (!existingProduct && finalBarcode) {
        existingProduct =
          Array.from(updatedProductsMap.values()).find(sp => matchesBarcode(sp, finalBarcode)) ||
          state.products.find(
            (sp: Product) => isActiveProduct(sp) && matchesBarcode(sp, finalBarcode)
          );
      }

      if (!existingProduct && p.isNew === false) {
        existingProduct =
          Array.from(updatedProductsMap.values()).find(sp => sp.name === p.name) ||
          state.products.find((sp: Product) => isActiveProduct(sp) && sp.name === p.name);
      }

      let assignedBatchNo: string | undefined;

      if (existingProduct) {
        const oldShop = existingProduct.shopStock || 0;
        const oldWarehouse = existingProduct.warehouseStock || 0;
        const totalOldQty = oldShop + oldWarehouse;
        const oldPrice = existingProduct.buyPrice;
        let newBuyPrice = p.buyPrice;

        if (totalOldQty > 0 && oldPrice > 0) {
          const totalValueCents = addCents(
            mulCents(toCents(oldPrice), totalOldQty),
            mulCents(toCents(p.buyPrice), qty)
          );
          const newTotalQty = totalOldQty + qty;
          newBuyPrice = fromCents(Math.round(totalValueCents / newTotalQty));
        }

        const newBatches = [...(existingProduct.expiryBatches || [])];
        if (p.expiryDate && qty > 0) {
          assignedBatchNo = `B-tmp_${(uuid().split('-')[0] || 'TMP').toUpperCase()}`;
          newBatches.push({
            batchNo: assignedBatchNo,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        const updatedProduct: Product = {
          ...existingProduct,
          barcode: existingProduct.barcode || finalBarcode || '',
          buyPrice: newBuyPrice,
          buyPriceCents: toCents(newBuyPrice),
          sellPrice: p.sellPrice,
          sellPriceCents: toCents(p.sellPrice),
          ...(targetLocation === 'warehouse'
            ? { warehouseStock: oldWarehouse + qty }
            : { shopStock: oldShop + qty }),
          expiryBatches: newBatches,
        };
        updatedProductsMap.set(String(updatedProduct.id), updatedProduct);
      } else {
        const newBatches: NonNullable<Product['expiryBatches']> = [];
        if (p.expiryDate) {
          const batchPrefix = uuid().split('-')[0] ?? 'TMP';
          assignedBatchNo = `B-tmp_${batchPrefix.toUpperCase()}`;
          newBatches.push({
            batchNo: assignedBatchNo,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        const newProduct: Product = {
          id: `tmp_${uuid()}`,
          barcode: finalBarcode,
          name: p.name,
          category: p.category || 'غير مصنف',
          buyPrice: p.buyPrice,
          buyPriceCents: toCents(p.buyPrice),
          sellPrice: p.sellPrice,
          sellPriceCents: toCents(p.sellPrice),
          wholesalePrice: 0,
          wholesalePriceCents: 0,
          shopStock: targetLocation === 'warehouse' ? 0 : qty,
          warehouseStock: targetLocation === 'warehouse' ? qty : 0,
          minStock: 10,
          expiryBatches: newBatches,
          salesHistory: [],
        };
        updatedProductsMap.set(String(newProduct.id), newProduct);
        newProductsToCreate.push(newProduct);
      }

      const resolvedProductId =
        existingProduct?.id || newProductsToCreate[newProductsToCreate.length - 1]?.id;

      poItems.push({
        id: `tmp_${uuid()}`,
        productId: resolvedProductId,
        barcode: finalBarcode,
        productName: p.name,
        qty: qty,
        unit: p.unit || 'حبة',
        unitPrice: p.buyPrice,
        total: fromCents(mulCents(toCents(p.buyPrice), qty)),
        receivedQty: qty,
        ...(assignedBatchNo ? { batchNo: assignedBatchNo } : {}),
        ...(p.expiryDate ? { expiryDate: p.expiryDate } : {}),
      });

      if (resolvedProductId) {
        const allowBelowCostForce = p.sellPrice > 0 && p.sellPrice <= p.buyPrice && isAdminActor;
        purchaseProductsPayload.push({
          productId: resolvedProductId,
          qtyAdded: qty,
          buyPrice: p.buyPrice,
          ...(p.sellPrice > 0 ? { sellPrice: p.sellPrice } : {}),
          ...(finalBarcode ? { barcode: finalBarcode } : {}),
          ...(allowBelowCostForce ? { forcePrice: true } : {}),
          location: targetLocation,
          ...(assignedBatchNo ? { batchNumber: assignedBatchNo } : {}),
          ...(p.expiryDate ? { expiryDate: p.expiryDate } : {}),
        });
      }
    });

    const productsToUpdate = Array.from(updatedProductsMap.values());

    const subtotalAmount =
      options?.subtotalAmount !== undefined
        ? Number(options.subtotalAmount) || 0
        : fromCents(poItems.reduce((sumCents, it) => sumCents + toCents(Number(it.total) || 0), 0));

    const newPO: PurchaseOrder = {
      id: newPoId,
      supplierId,
      date: invoiceDate,
      status: 'مستلم',
      totalAmount,
      items: poItems,
    };
    const newInvoice: SupplierInvoice = {
      id: newInvoiceId,
      invoiceNumber: invoiceNumber || '',
      supplierId,
      poId: newPoId,
      date: invoiceDate,
      dueDate,
      totalAmount,
      paidAmount: 0,
      status: 'غير مدفوعة',
      items: poItems,
      isOCR: true,
    };

    // Update local Dexie + Zustand products immediately
    if (productsToUpdate.length > 0) {
      await state.updateProductsDelta(productsToUpdate);
    }

    // Queue Purchase Order FIRST so supplier_invoices can link purchaseOrderId and PO survives reload
    await enqueue({
      endpoint: '/api/purchase-orders',
      method: 'POST',
      payload: {
        ...newPO,
        orderNumber: invoiceNumber || newPoId,
        supplierName: supplierObj.name,
        idempotencyKey: `PO-CREATE-${newPoId}`,
      },
      idempotencyKey: `PO-CREATE-${newPoId}`,
    });

    // Queue brand-new products BEFORE /api/purchase so reconcileIds maps tmp_ -> real ID
    // Keep server initial stocks at 0 so the subsequent /api/purchase adds warehouseStock once without 2x duplication
    for (const newProd of newProductsToCreate) {
      await enqueue({
        endpoint: '/api/products',
        method: 'POST',
        payload: {
          ...newProd,
          shopStock: 0,
          warehouseStock: 0,
          expiryBatches: [],
          ...(newProd.sellPrice <= newProd.buyPrice && isAdminActor ? { forcePrice: true } : {}),
          idempotencyKey: newProd.id,
        },
        idempotencyKey: `OCR-PROD-${newProd.id}`,
      });
    }

    const idempotencyKey = uuid();
    await enqueue({
      endpoint: '/api/purchase',
      method: 'POST',
      payload: {
        idempotencyKey,
        supplierId,
        poId: newPoId,
        supplierInvoiceId: newInvoice.id,
        location: targetLocation,
        discountAmount,
        taxAmount,
        stampDuty,
        products: purchaseProductsPayload,
      },
      idempotencyKey,
    });

    await enqueue({
      endpoint: '/api/supplier-invoices',
      method: 'POST',
      payload: {
        ...newInvoice,
        subtotalAmount,
        discountAmount,
        taxAmount,
        stampDuty,
      },
      idempotencyKey: `SUP-INV-${newInvoice.id}`,
    });

    const invoiceAmountCents = toCents(totalAmount);
    if (invoiceAmountCents > 0) {
      await state.setSuppliers((prevSuppliers: Supplier[]) =>
        prevSuppliers.map((sup: Supplier) => {
          if (String(sup.id) !== String(supplierId)) return sup;
          const prevCents =
            typeof sup.balanceCents === 'number'
              ? sup.balanceCents
              : toCents(sup.debt ?? sup.outstandingBalance ?? 0);
          const nextCents = prevCents + invoiceAmountCents;
          const nextBalance = fromCents(nextCents);
          return {
            ...sup,
            debt: nextBalance,
            outstandingBalance: nextBalance,
            balanceCents: nextCents,
          };
        })
      );
    }

    await state.setPurchaseOrders([newPO, ...state.purchaseOrders]);
    await state.setSupplierInvoices([newInvoice, ...state.supplierInvoices]);
    return { newPO, newInvoice };
  },

  cancelInvoice: async (invoiceId: string, body: import('../../api/client').CancelInvoiceBody) => {
    if (!body.idempotencyKey || typeof body.idempotencyKey !== 'string') {
      throw new Error('idempotencyKey required');
    }

    const idempotencyKey = body.idempotencyKey;
    const now = new Date().toISOString();
    const previousDocuments = get().documents;
    const target = previousDocuments.find(d => String(d.id) === String(invoiceId));

    if (!target) {
      throw new Error('Invoice not found in local state');
    }

    if (target.type !== 'sale') {
      throw new Error('Only sale invoices can be cancelled');
    }

    if (target.status === 'cancelled') {
      return { queued: false, idempotencyKey };
    }

    const optimisticDoc = {
      ...target,
      status: 'cancelled',
      cancelledAt: now,
      cancelReason: body.reason || '',
      cancelIdempotencyKey: idempotencyKey,
      _syncStatus: 'pending_cancel',
    } as typeof target & Record<string, unknown>;

    set({
      documents: previousDocuments.map(d =>
        String(d.id) === String(invoiceId) ? (optimisticDoc as typeof d) : d
      ),
    });

    await safeBulkPut(
      db.documents,
      [optimisticDoc as typeof target],
      'optimistic cancel invoice document write'
    );

    try {
      await enqueue({
        endpoint: `/api/invoices/${encodeURIComponent(invoiceId)}/cancel`,
        method: 'POST',
        payload: body,
        idempotencyKey,
        rollback: {
          type: 'cancel_invoice',
          invoiceId,
          previousDocument: target,
        },
      });

      return { queued: true, idempotencyKey };
    } catch (error) {
      set({ documents: previousDocuments });
      await safeBulkPut(db.documents, [target], 'rollback cancel invoice document write');
      throw error;
    }
  },
});
