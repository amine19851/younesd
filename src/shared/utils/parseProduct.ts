import type { Customer, ErpDocument, LedgerEntry, Product } from '../types';

type UnknownRecord = Record<string, unknown>;

const isRecord = (v: unknown): v is UnknownRecord => {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
};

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

export const parseProduct = (p: unknown): Product => {
  const base = toObj(p);
  const buyPriceCents = typeof base.buyPriceCents === 'number' ? base.buyPriceCents : 0;
  const sellPriceCents = typeof base.sellPriceCents === 'number' ? base.sellPriceCents : 0;
  const tierPrices: Partial<Product> = {};
  if (typeof base.wholesalePriceCents === 'number') {
    tierPrices.wholesalePrice = base.wholesalePriceCents / 100;
  }
  if (typeof base.semiWholesalePriceCents === 'number') {
    tierPrices.semiWholesalePrice = base.semiWholesalePriceCents / 100;
  }
  if (typeof base.creditPriceCents === 'number') {
    tierPrices.creditPrice = base.creditPriceCents / 100;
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
    buyPrice: buyPriceCents / 100,
    sellPrice: sellPriceCents / 100,
    expiryBatches: toArr(base.expiryBatches) as Product['expiryBatches'],
    salesHistory: toArr(base.salesHistory) as Product['salesHistory'],
    metadata: toObj(base.metadata),
  };
};

export const parseCustomer = (c: unknown): Customer => {
  const base = toObj(c);
  // Strict Cents usage
  const currentDebtCents = typeof base.currentDebtCents === 'number' ? base.currentDebtCents : 0;
  const creditLimitCents = typeof base.creditLimitCents === 'number' ? base.creditLimitCents : null;
  const balanceCents = typeof base.balanceCents === 'number' ? base.balanceCents : 0;
  const creditBalanceCents =
    typeof base.creditBalanceCents === 'number' ? base.creditBalanceCents : 0;
  const lifetimeValueCents =
    typeof base.lifetimeValueCents === 'number' ? base.lifetimeValueCents : null;

  return {
    ...base,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    name: typeof base.name === 'string' ? base.name : '',
    debt: currentDebtCents / 100,
    creditBalance: creditBalanceCents / 100,
    loyaltyPoints: typeof base.loyaltyPoints === 'number' ? base.loyaltyPoints : null,
    lifetimeValue:
      lifetimeValueCents !== null
        ? lifetimeValueCents / 100
        : typeof base.lifetimeValue === 'number'
          ? base.lifetimeValue
          : null,
    creditLimit: creditLimitCents !== null ? creditLimitCents / 100 : null,
    balance: balanceCents / 100,
    blacklist: Boolean(base.blacklist),
  };
};

export const parseDocument = (d: unknown): ErpDocument => {
  const base = toObj(d);
  const amountCents = typeof base.amountCents === 'number' ? base.amountCents : 0;
  return {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    type: typeof base.type === 'string' ? base.type : '',
    date: typeof base.date === 'string' ? base.date : '',
    amount: amountCents / 100,
    details: toArr(base.details),
    metadata: toObj(base.metadata),
  };
};

export const parseLedgerEntry = (e: unknown): LedgerEntry => {
  const base = toObj(e);
  const debitCents = typeof base.debitCents === 'number' ? base.debitCents : 0;
  const creditCents = typeof base.creditCents === 'number' ? base.creditCents : 0;

  const res: Record<string, unknown> = {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    date: typeof base.date === 'string' ? base.date : '',
    account: typeof base.account === 'string' ? base.account : '',
    debit: debitCents / 100,
    credit: creditCents / 100,
    description: typeof base.description === 'string' ? base.description : '',
  };
  if ('details' in base) {
    res.details = toArr(base.details);
  }
  return res as unknown as LedgerEntry;
};
