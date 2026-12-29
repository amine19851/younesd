import type { Product } from '../../../../shared/types';
import type { LowStockProduct } from '../types';
import { DEFAULT_LOW_STOCK_THRESHOLD } from '../../constants';
import { toProductMetadata } from '../../../../shared/utils/scaleBarcode';

export function getProductThreshold(product: Partial<Product>): number {
  return typeof product.minStock === 'number' &&
    Number.isFinite(product.minStock) &&
    product.minStock >= 0
    ? product.minStock
    : DEFAULT_LOW_STOCK_THRESHOLD;
}

export function isLowStock(product: Partial<Product>): boolean {
  if (product.status === 'deleted' || product.status === 'archived') {
    return false;
  }
  if (toProductMetadata(product.metadata).isComposite === true) {
    return false;
  }
  const threshold = getProductThreshold(product);
  // Owner Decision 3: minStock === 0 explicitly disables low-stock alerts
  if (threshold === 0) {
    return false;
  }
  const shop = product.shopStock || 0;
  const warehouse = product.warehouseStock || 0;
  const totalStock = shop + warehouse;

  return totalStock <= threshold;
}

export function toLowStockRow(product: Product): LowStockProduct | null {
  if (!isLowStock(product)) return null;

  const shopStock = product.shopStock || 0;
  const warehouseStock = product.warehouseStock || 0;
  const totalStock = shopStock + warehouseStock;
  const minStock = getProductThreshold(product);
  const deficit = Math.max(0, minStock - totalStock);

  return {
    id: Number(product.id),
    name: product.name,
    barcode: product.barcode || '',
    shopStock,
    warehouseStock,
    minStock,
    totalStock,
    deficit,
  };
}
