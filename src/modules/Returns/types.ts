export type ReturnLineDraft = {
  id: number; // item id (match the real key in details.cart)
  name: string;
  soldQty: number; // sold in the original sale
  returnedQty: number; // already returned (cumulative cap)
  remaining: number; // soldQty - returnedQty
  qtyToReturn: number; // user input
  price: number; // unit selling price in original sale
};

export type RefundMethod = 'cash' | 'credit' | 'bank';

export type RestockDisposition = 'restock' | 'damaged';

export type ReturnReason = 'damaged' | 'customer_change' | 'expired' | 'wrong_item' | 'other';

export const RETURN_REASONS: Record<ReturnReason, string> = {
  customer_change: 'رغبة وتراجع الزبون',
  damaged: 'منتج معيب أو تالف',
  wrong_item: 'صنف خاطئ أو غير مطابق',
  expired: 'منتهي الصلاحية أو تالف',
  other: 'سبب آخر',
};

// Submit payload: UI sends id + qty ONLY; the server computes value/COGS
export type SubmitReturnPayload = {
  originalDocId: string;
  items: Array<{ productId: number; returnQty: number }>;
  refundMethod: RefundMethod;
  reason?: string;
  restockDisposition?: RestockDisposition;
  supervisorPin?: string;
  idempotencyKey: string;
};

// Response shape — match keys to the ACTUAL server response
export type ReturnResult = {
  success: boolean;
  document: {
    id: string;
    type: string;
    amount: number;
    date?: string;
    details: {
      originalDocId?: string;
      reason?: string;
      restockDisposition?: RestockDisposition;
      items?: Array<{
        name: string;
        productId?: number;
        returnQty: number;
        refundPrice: number;
        lineRefund: number;
      }>;
    };
    metadata?: {
      refundMethod?: RefundMethod;
      restockDisposition?: RestockDisposition;
      customerId?: string;
      customerName?: string;
      forcedCreditOverride?: boolean;
      [k: string]: unknown;
    };
    [k: string]: unknown;
  };
  products?: Array<{ id: number; shopStock: number; warehouseStock: number; [k: string]: unknown }>;
  duplicate?: boolean;
};

export type ReturnHistoryItem = {
  id: string;
  originalDocId: string;
  date: string;
  amount: number;
  customerName?: string;
  customerId?: string;
  refundMethod: RefundMethod;
  restockDisposition?: RestockDisposition;
  reason?: string;
  itemsCount: number;
  items: Array<{
    productId?: number | string;
    name: string;
    returnQty: number;
    refundPrice: number;
    lineRefund: number;
  }>;
};

export type ReturnsHistoryFilter = {
  dateRange: 'today' | 'week' | 'month' | 'all';
  search: string;
};

export type ReturnsSummaryStats = {
  totalAmount: number;
  totalCount: number;
  todayCount: number;
  todayAmount: number;
  totalItemsCount: number;
};

export type EligibleSaleSummary = {
  id: string;
  date: string;
  customerName?: string;
  customerId?: string;
  totalAmount: number;
  itemsCount: number;
  isExpired: boolean;
  hoursRemaining: number;
  shiftId?: string;
  hasPriorReturns?: boolean;
};
