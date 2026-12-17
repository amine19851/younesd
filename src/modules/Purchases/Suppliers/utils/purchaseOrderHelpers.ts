import type { Product } from '../../../../shared/types';
import type { PurchaseOrder, PurchaseOrderItem } from '../../../../data/procurementTypes';

export interface PurchaseLineInput {
  productId?: string | number;
  barcode?: string;
  productName: string;
  qty: number;
  unitPrice: number;
  expiryDate?: string;
  batchNo?: string;
}

export interface PurchasePayloadLine {
  productId: string | number;
  buyPrice: number;
  qtyAdded: number;
  batchNumber?: string;
  expiryDate?: string;
  location: 'warehouse' | 'shop';
}

export function resolveOrderTargetLocation(
  explicitLocation?: 'shop' | 'warehouse',
  fallbackWarehouseEnabled = false
): 'shop' | 'warehouse' {
  if (explicitLocation === 'warehouse' || explicitLocation === 'shop') {
    return explicitLocation;
  }
  return fallbackWarehouseEnabled ? 'warehouse' : 'shop';
}

function findMatchingCatalogProduct(
  item: PurchaseLineInput,
  productsCatalog: Product[]
): Product | undefined {
  return productsCatalog.find(
    (p: Product) =>
      (item.productId !== undefined && String(p.id) === String(item.productId)) ||
      (item.barcode && (p.barcode === item.barcode || p.wholesaleBarcode === item.barcode)) ||
      p.name === item.productName
  );
}

/**
 * Aggregates PO receipt items into optimistic product stock/batch updates and /api/purchase lines.
 * Preserves distinct expiry batches on the same product instead of overwriting earlier batch keys.
 */
export function buildPurchaseProductsPayload(
  items: PurchaseLineInput[],
  productsCatalog: Product[],
  targetLocation: 'warehouse' | 'shop',
  generateBatchNo: () => string
): {
  productsToUpdate: Product[];
  purchaseProductsPayload: PurchasePayloadLine[];
} {
  const productsMap = new Map<string, Product>();
  const payloadMap = new Map<string, PurchasePayloadLine>();

  for (const item of items) {
    if (!Number.isFinite(item.qty) || item.qty <= 0) continue;
    const existingProduct = findMatchingCatalogProduct(item, productsCatalog);
    if (!existingProduct) continue;

    const productKey = String(existingProduct.id);
    const base = productsMap.get(productKey) ?? existingProduct;
    const newBatches = [...(base.expiryBatches || [])];
    const cleanExpiry = item.expiryDate?.trim() || undefined;
    let batchNo = item.batchNo?.trim() || undefined;

    if (cleanExpiry) {
      if (!batchNo) {
        batchNo = generateBatchNo();
      }
      newBatches.push({
        batchNo,
        qty: item.qty,
        expiryDate: cleanExpiry,
        location: targetLocation,
      });
    }

    productsMap.set(productKey, {
      ...base,
      ...(targetLocation === 'warehouse'
        ? { warehouseStock: (base.warehouseStock || 0) + item.qty }
        : { shopStock: (base.shopStock || 0) + item.qty }),
      buyPrice: item.unitPrice,
      expiryBatches: newBatches,
    });

    const payloadKey = `${productKey}::${batchNo || ''}::${cleanExpiry || ''}::${targetLocation}`;
    const prevPayload = payloadMap.get(payloadKey);
    payloadMap.set(payloadKey, {
      productId: existingProduct.id,
      buyPrice: item.unitPrice,
      qtyAdded: (prevPayload?.qtyAdded || 0) + item.qty,
      ...(batchNo ? { batchNumber: batchNo } : {}),
      ...(cleanExpiry ? { expiryDate: cleanExpiry } : {}),
      location: targetLocation,
    });
  }

  return {
    productsToUpdate: Array.from(productsMap.values()),
    purchaseProductsPayload: Array.from(payloadMap.values()),
  };
}

/**
 * Applies incremental received quantities to a PurchaseOrder and computes the new status.
 */
export function applyPartialReceiptToOrder(
  order: PurchaseOrder,
  receivedQuantitiesByIndex: Record<number, number>
): {
  updatedOrder: PurchaseOrder;
  receiptLines: Array<{ itemIndex: number; item: PurchaseOrderItem; receivedNow: number }>;
} {
  const receiptLines: Array<{ itemIndex: number; item: PurchaseOrderItem; receivedNow: number }> =
    [];

  const updatedItems = order.items.map((item, idx) => {
    const prevReceived = Number(item.receivedQty) || 0;
    const remaining = Math.max(0, (Number(item.qty) || 0) - prevReceived);
    const rawIncrement = Number(receivedQuantitiesByIndex[idx] ?? 0);
    const safeIncrement =
      Number.isFinite(rawIncrement) && rawIncrement > 0 ? Math.min(remaining, rawIncrement) : 0;

    if (safeIncrement > 0) {
      receiptLines.push({ itemIndex: idx, item, receivedNow: safeIncrement });
    }

    return {
      ...item,
      receivedQty: prevReceived + safeIncrement,
    };
  });

  const allReceived =
    updatedItems.length > 0 &&
    updatedItems.every(it => (Number(it.receivedQty) || 0) >= (Number(it.qty) || 0));
  const anyReceived = updatedItems.some(it => (Number(it.receivedQty) || 0) > 0);

  const nextStatus: PurchaseOrder['status'] = allReceived
    ? 'مستلم'
    : anyReceived
      ? 'استلام جزئي'
      : order.status;

  return {
    updatedOrder: {
      ...order,
      status: nextStatus,
      items: updatedItems,
    },
    receiptLines,
  };
}

/**
 * Serializes a frontend PurchaseOrder into the payload expected by /api/purchase-orders.
 */
export function serializePurchaseOrderForServer(
  po: PurchaseOrder,
  supplierName?: string
): Record<string, unknown> {
  return {
    id: po.id,
    orderNumber: po.id,
    supplierId: po.supplierId,
    supplierName: supplierName || '',
    date: po.date,
    expectedDelivery: po.expectedDate || null,
    status: po.status,
    totalAmount: po.totalAmount,
    notes: po.notes || '',
    items: po.items.map(item => ({
      id: item.id,
      ...(item.productId !== undefined ? { productId: item.productId } : {}),
      ...(item.barcode ? { barcode: item.barcode } : {}),
      productName: item.productName,
      qty: item.qty,
      unit: item.unit || 'حبة',
      unitPrice: item.unitPrice,
      unitCost: item.unitPrice,
      total: item.total,
      receivedQty: item.receivedQty || 0,
      ...(item.expiryDate ? { expiryDate: item.expiryDate } : {}),
      ...(item.batchNo ? { batchNo: item.batchNo } : {}),
    })),
  };
}
