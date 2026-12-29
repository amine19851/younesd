export interface InventorySession {
  sessionId: string;
  created_by: string;
  started_at: string;
  itemCount: number;
  totalValueDiff: number;
}

export interface Adjustment {
  id: number;
  productId: number;
  productName: string | null;
  oldShop: number;
  oldWarehouse: number;
  countedShop: number;
  countedWarehouse: number;
  diffShop: number;
  diffWarehouse: number;
  valueDiff: number;
  reason: string;
  created_by: string;
  idempotencyKey: string;
  created_at: string;
  sessionId: string;
}

export interface SessionDetail {
  sessionId: string;
  count: number;
  totalValueDiff: number;
  adjustments: Adjustment[];
}

export interface LowStockProduct {
  id: number;
  name: string;
  barcode: string;
  category?: string;
  shopStock: number;
  warehouseStock: number;
  minStock: number;
  totalStock: number;
  deficit: number;
}

export interface CountRow {
  productId: number | string;
  productName: string;
  barcode: string;
  oldShop: number;
  oldWarehouse: number;
  countedShop: number;
  countedWarehouse: number;
  diffShop: number;
  diffWarehouse: number;
  valueDiff: number;
  unitCost: number;
}

export type InventoryLocationScope = 'shop' | 'warehouse' | 'both';

export interface NewSessionDraft {
  sessionId: string;
  reason: string;
  createdBy: string;
  locationScope?: InventoryLocationScope;
  rows: CountRow[];
  status: 'draft' | 'submitting' | 'done';
  createdAt?: string;
  updatedAt?: string;
}

export interface SubmitSessionConflictInfo {
  message: string;
  code?: string;
  conflicts?: Array<{
    productId?: number | string;
    name?: string;
    baseShop?: number;
    currentShop?: number;
    baseWarehouse?: number;
    currentWarehouse?: number;
  }>;
}

export interface SubmitSessionError {
  row: CountRow;
  error: unknown;
}
