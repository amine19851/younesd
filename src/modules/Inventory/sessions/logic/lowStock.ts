import type { Product } from '../../../../shared/types';
import type { LowStockProduct } from '../types';

export function isLowStock(product: Product): boolean {
  const shop = product.shopStock || 0;
  const warehouse = product.warehouseStock || 0;
  const totalStock = shop + warehouse;
  const min = product.minStock || 0;

  return totalStock < min;
}

export function toLowStockRow(product: Product): LowStockProduct | null {
  if (!isLowStock(product)) return null;

  const shopStock = product.shopStock || 0;
  const warehouseStock = product.warehouseStock || 0;
  const totalStock = shopStock + warehouseStock;
  const minStock = product.minStock || 0;
  const deficit = minStock - totalStock;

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
