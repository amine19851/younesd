export type ReturnLineDraft = {
  id: number; // item id (match the real key in details.cart)
  name: string;
  soldQty: number; // sold in the original sale
  returnedQty: number; // already returned (cumulative cap) — from server if available
  remaining: number; // soldQty - returnedQty
  qtyToReturn: number; // user input
};

export type RefundMethod = 'cash' | 'credit';

// Submit payload: UI sends id + qty ONLY; the server computes value/COGS
export type SubmitReturnPayload = {
  originalDocId: string;
  items: Array<{ productId: number; returnQty: number }>;
  refundMethod: RefundMethod;
  reason?: string;
  idempotencyKey: string;
};

// Response shape — match keys to the ACTUAL server response
export type ReturnResult = {
  success: boolean;
  document: {
    id: string;
    type: string;
    amount: number;
    details: {
      items?: Array<{ name: string; returnQty: number; refundPrice: number; lineRefund: number }>;
    };
    [k: string]: unknown;
  };
  products?: Array<{ id: number; shopStock: number; warehouseStock: number; [k: string]: unknown }>;
  duplicate?: boolean;
};
