import { StateCreator } from 'zustand';
import { AppState, ArrayUpdater, OcrInvoiceProduct } from '../storeTypes';
import { Product, ErpDocument } from '../../shared/types';
import {
  Supplier,
  PurchaseOrder,
  SupplierInvoice,
  PurchaseOrderItem,
} from '../../data/procurementTypes';
import { parseProduct } from '../../shared/utils/parseProduct';
import { safeBulkPut } from '../../core/db/repository';
import { db } from '../../db/database';
import { uuid } from '../../lib/uuid';
import { enqueue } from '../../db/outbox';
import { toCents, fromCents, addCents, mulCents } from '../../core/financial/money';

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
        | 'setDraftInvoices'
        | 'ingestOcrInvoice'
      >
    : never
> = (set, get) => ({
  products: [],
  documents: [],
  draftInvoices: [],

  setProducts: async (updater: ArrayUpdater<Product>) => {
    const nextProducts = typeof updater === 'function' ? updater(get().products) : updater;
    set({ products: nextProducts.map(parseProduct) });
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

  updateProductsDelta: async (changedProducts: Partial<Product>[]) => {
    const newProducts = [...get().products];
    const dbUpdates: Product[] = [];

    changedProducts.forEach((changed: Partial<Product>) => {
      if (!changed) return;
      const parsedProduct = parseProduct(changed) as Product;

      const index = newProducts.findIndex((p: Product) => p.id === parsedProduct.id);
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
  },

  setDocuments: async (updater: ArrayUpdater<ErpDocument>) => {
    const nextDocs = typeof updater === 'function' ? updater(get().documents) : updater;
    set({ documents: nextDocs });
    await safeBulkPut(db.documents, nextDocs, 'writing documents to Dexie');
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
    invoiceNumber?: string
  ) => {
    const state = get();

    if (!supplierId || supplierId === '') {
      throw new Error('Cannot ingest OCR invoice: supplierId is missing.');
    }
    const supplierExists = state.suppliers.some((s: Supplier) => s.id === supplierId);
    if (!supplierExists) {
      throw new Error(
        `Cannot ingest OCR invoice: Supplier with id ${supplierId} does not exist in local state.`
      );
    }

    const newPoId = `PO-tmp_${uuid()}`;
    const invoiceDate = new Date().toISOString().split('T')[0] ?? new Date().toISOString();

    const poItems: PurchaseOrderItem[] = [];
    const productsToUpdate: Product[] = [];
    ocrProducts.forEach((p: OcrInvoiceProduct) => {
      let finalBarcode = p.barcode;
      const qty = p.convertedQty ?? p.qty;
      let existingProduct = state.products.find((sp: Product) => sp.barcode === finalBarcode);

      if (!finalBarcode) {
        finalBarcode = '';
      }

      if (!existingProduct && p.isNew === false) {
        existingProduct = state.products.find((sp: Product) => sp.name === p.name);
      }

      if (existingProduct) {
        const oldQty = existingProduct.warehouseStock || 0;
        const oldPrice = existingProduct.buyPrice;
        let newBuyPrice = p.buyPrice;

        if (oldQty > 0 && oldPrice > 0) {
          const totalValueCents = addCents(
            mulCents(toCents(oldPrice), oldQty),
            mulCents(toCents(p.buyPrice), qty)
          );
          const newQty = oldQty + qty;
          newBuyPrice = fromCents(Math.round(totalValueCents / newQty));
        }

        const newBatches = [...(existingProduct.expiryBatches || [])];
        if (p.expiryDate && qty > 0) {
          newBatches.push({
            batchNo: `B-tmp_${(uuid().split('-')[0] || '').toUpperCase()}`,
            qty: qty,
            expiryDate: p.expiryDate,
          });
        }

        const updatedProduct: Product = {
          ...existingProduct,
          barcode: existingProduct.barcode || finalBarcode || '',
          buyPrice: newBuyPrice,
          sellPrice: p.sellPrice,
          warehouseStock: oldQty + qty,
          expiryBatches: newBatches,
        };
        productsToUpdate.push(updatedProduct);
      } else {
        const newBatches: NonNullable<Product['expiryBatches']> = [];
        if (p.expiryDate) {
          const batchPrefix = uuid().split('-')[0] ?? 'TMP';
          newBatches.push({
            batchNo: `B-tmp_${batchPrefix.toUpperCase()}`,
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
          sellPrice: p.sellPrice,
          wholesalePrice: fromCents(mulCents(toCents(p.sellPrice), 0.9)),
          shopStock: 0,
          warehouseStock: qty,
          minStock: 10,
          expiryBatches: newBatches,
          salesHistory: [],
        };
        productsToUpdate.push(newProduct);
      }

      const latestProduct = productsToUpdate[productsToUpdate.length - 1];

      poItems.push({
        id: `tmp_${uuid()}`,
        productId: existingProduct?.id || latestProduct?.id,
        barcode: finalBarcode,
        productName: p.name,
        qty: qty,
        unit: p.unit || 'حبة',
        unitPrice: p.buyPrice,
        total: fromCents(mulCents(toCents(p.buyPrice), qty)),
        receivedQty: qty,
      });
    });

    const newPO: PurchaseOrder = {
      id: newPoId,
      supplierId,
      date: invoiceDate,
      status: 'مستلم',
      totalAmount,
      items: poItems,
    };
    const newInvoice: SupplierInvoice = {
      id: 'INV-' + newPoId,
      invoiceNumber: invoiceNumber || '',
      supplierId,
      poId: newPoId,
      date: invoiceDate,
      totalAmount,
      paidAmount: 0,
      status: 'غير مدفوعة',
      items: poItems,
      isOCR: true,
    };

    const idempotencyKey = uuid();
    await enqueue({
      endpoint: '/purchase',
      method: 'POST',
      payload: {
        idempotencyKey,
        supplierId,
        items: poItems.map(i => ({
          productId: i.productId,
          qtyAdded: i.qty,
          buyPrice: i.unitPrice,
        })),
      },
      idempotencyKey,
    });

    await state.setPurchaseOrders([newPO, ...state.purchaseOrders]);
    await state.setSupplierInvoices([newInvoice, ...state.supplierInvoices]);
  },
});
