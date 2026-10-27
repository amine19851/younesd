import type { Customer, ErpDocument, LedgerEntry, Product } from '../types';

type UnknownRecord = Record<string, unknown>;

const isRecord = (v: unknown): v is UnknownRecord =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const toArr = (v: unknown): unknown[] => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

export const toObj = (v: unknown): Record<string, unknown> => {
  if (isRecord(v)) return v;
  if (typeof v === 'string') {
    try {
      const parsed = JSON.parse(v);
      return isRecord(parsed) ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
};

const TIER_KEYS = ['wholesalePrice', 'semiWholesalePrice', 'creditPrice'] as const;
const toSafeDinar = (v: unknown, fallback = 0): number =>
  typeof v === 'number' ? (Number.isFinite(v) ? v / 100 : fallback) : fallback;

export const parseProduct = (p: unknown): Product => {
  const base = toObj(p);
  const tierPrices: Partial<Product> = {};
  for (const key of TIER_KEYS) {
    const cents = base[`${key}Cents`];
    if (typeof cents === 'number') tierPrices[key] = Number.isFinite(cents) ? cents / 100 : 0;
  }

  return {
    ...base,
    ...tierPrices,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    barcode: typeof base.barcode === 'string' ? base.barcode : '',
    name: typeof base.name === 'string' ? base.name : '',
    category: typeof base.category === 'string' ? base.category : '',
    shopStock: typeof base.shopStock === 'number' ? base.shopStock : 0,
    warehouseStock: typeof base.warehouseStock === 'number' ? base.warehouseStock : 0,
    minStock: typeof base.minStock === 'number' ? base.minStock : 0,
    buyPrice: toSafeDinar(base.buyPriceCents),
    sellPrice: toSafeDinar(base.sellPriceCents),
    expiryBatches: toArr(base.expiryBatches) as Product['expiryBatches'],
    salesHistory: toArr(base.salesHistory) as Product['salesHistory'],
    metadata: toObj(base.metadata),
  };
};

export const parseCustomer = (c: unknown): Customer => {
  const base = toObj(c);
  const creditLimitCents = typeof base.creditLimitCents === 'number' ? base.creditLimitCents : null;

  return {
    ...base,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    name: typeof base.name === 'string' ? base.name : '',
    debt: (typeof base.currentDebtCents === 'number' ? base.currentDebtCents : 0) / 100,
    creditBalance:
      (typeof base.creditBalanceCents === 'number' ? base.creditBalanceCents : 0) / 100,
    loyaltyPoints: typeof base.loyaltyPoints === 'number' ? base.loyaltyPoints : null,
    lifetimeValue: typeof base.lifetimeValue === 'number' ? base.lifetimeValue : null,
    creditLimit: creditLimitCents !== null ? creditLimitCents / 100 : null,
    balance: (typeof base.balanceCents === 'number' ? base.balanceCents : 0) / 100,
    blacklist: Boolean(base.blacklist),
  };
};

export const parseDocument = (d: unknown): ErpDocument => {
  const base = toObj(d);
  return {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    type: typeof base.type === 'string' ? base.type : '',
    date: typeof base.date === 'string' ? base.date : '',
    amount: (typeof base.amountCents === 'number' ? base.amountCents : 0) / 100,
    details: toArr(base.details),
    metadata: toObj(base.metadata),
  };
};

export const parseLedgerEntry = (e: unknown): LedgerEntry => {
  const base = toObj(e);
  const res: Record<string, unknown> = {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    date: typeof base.date === 'string' ? base.date : '',
    account: typeof base.account === 'string' ? base.account : '',
    debit: (typeof base.debitCents === 'number' ? base.debitCents : 0) / 100,
    credit: (typeof base.creditCents === 'number' ? base.creditCents : 0) / 100,
    description: typeof base.description === 'string' ? base.description : '',
  };
  if ('details' in base) res.details = toArr(base.details);
  return res as unknown as LedgerEntry;
};
