import { apiFetch } from './client';

export interface LoyaltyPolicy {
  loyaltyEnabled: boolean;
  earnDzdPerPoint: number;
  redeemDzdPerPoint: number;
  minRedeemPoints: number;
}

export interface TaxPolicy {
  tvaEnabled: boolean;
  taxPercent: number;
  tvaMode: 'inclusive' | 'exclusive';
}

export interface LoyaltyLedgerEntry {
  id: string;
  customer_id: number;
  document_id?: string | null;
  points_delta: number;
  reason: string;
  idempotency_key?: string | null;
  created_at: string;
}

export interface Promotion {
  id: string;
  name: string;
  type: 'percent' | 'fixed' | 'bundle_qty';
  valueCents: number;
  valueDzd: number;
  percentBps: number;
  percent: number;
  minQty: number;
  bundleQty: number;
  freeQty: number;
  scope: 'all' | 'category' | 'product';
  targetValue?: string | null;
  startDate?: string | null;
  endDate?: string | null;
  isActive: boolean;
  stackable: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface AppliedPromotion {
  id: string;
  name: string;
  type: 'percent' | 'fixed' | 'bundle_qty';
  discountCents: number;
  discountDzd: number;
}

export const LoyaltyAPI = {
  getPolicy: () =>
    apiFetch<{ success: boolean; policy: LoyaltyPolicy; tax?: TaxPolicy }>('/api/loyalty/policy'),
  getCustomerLedger: (customerId: number | string, limit = 50) =>
    apiFetch<{
      success: boolean;
      customerId: number;
      customerName: string;
      loyaltyPoints: number;
      entries: LoyaltyLedgerEntry[];
    }>(`/api/customers/${customerId}/loyalty-ledger?limit=${limit}`),
};

export const PromotionsAPI = {
  getActive: () =>
    apiFetch<{ success: boolean; promotions: Promotion[] }>('/api/promotions/active'),
  getAll: () => apiFetch<{ success: boolean; promotions: Promotion[] }>('/api/promotions'),
  create: (body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; promotion: Promotion }>('/api/promotions', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  update: (id: string, body: Record<string, unknown>) =>
    apiFetch<{ success: boolean; promotion: Promotion }>(
      `/api/promotions/${encodeURIComponent(id)}`,
      { method: 'PUT', body: JSON.stringify(body) }
    ),
  remove: (id: string) =>
    apiFetch<{ success: boolean }>(`/api/promotions/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
};
