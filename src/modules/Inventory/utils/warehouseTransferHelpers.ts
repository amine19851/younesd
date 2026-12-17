import type { Product } from '../../../shared/types';

export type StockLocation = 'shop' | 'warehouse';

export function resolveBatchLocationLabel(location?: string): StockLocation {
  return location === 'warehouse' ? 'warehouse' : 'shop';
}

export function validateStockTransferRequest(params: {
  product?: Product | null;
  fromLocation: StockLocation;
  quantity: number;
}): { valid: true } | { valid: false; message: string } {
  const { product, fromLocation, quantity } = params;
  if (!product) {
    return { valid: false, message: 'الرجاء اختيار المنتج أولاً' };
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { valid: false, message: 'يجب أن تكون كمية التحويل أكبر من الصفر' };
  }
  const availableSource =
    fromLocation === 'warehouse'
      ? Number(product.warehouseStock) || 0
      : Number(product.shopStock) || 0;
  if (availableSource < quantity) {
    return {
      valid: false,
      message: `الرصيد المتاح في ${fromLocation === 'warehouse' ? 'المستودع' : 'المحل'} (${availableSource}) غير كافٍ لتحويل ${quantity}`,
    };
  }
  return { valid: true };
}

export function buildStockTransferPayload(params: {
  productId: string | number;
  fromLocation: StockLocation;
  quantity: number;
  batchNumber?: string;
  reason?: string;
  idempotencyKey: string;
}): Record<string, unknown> {
  const { productId, fromLocation, quantity, batchNumber, reason, idempotencyKey } = params;
  const shopDelta = fromLocation === 'warehouse' ? quantity : -quantity;
  const warehouseDelta = fromLocation === 'warehouse' ? -quantity : quantity;

  return {
    productId,
    shopDelta,
    warehouseDelta,
    voucherType: 'Stock Transfer',
    ...(batchNumber?.trim() ? { batchNumber: batchNumber.trim() } : {}),
    reason:
      reason?.trim() ||
      (fromLocation === 'warehouse'
        ? 'تحويل مخزون داخلي (المستودع ← المحل)'
        : 'تحويل مخزون داخلي (المحل ← المستودع)'),
    idempotencyKey,
  };
}
