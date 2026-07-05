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
  return {
    ...base,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    barcode: typeof base.barcode === 'string' ? base.barcode : '',
    name: typeof base.name === 'string' ? base.name : '',
    category: typeof base.category === 'string' ? base.category : '',
    shopStock: typeof base.shopStock === 'number' ? base.shopStock : 0,
    warehouseStock: typeof base.warehouseStock === 'number' ? base.warehouseStock : 0,
    minStock: typeof base.minStock === 'number' ? base.minStock : 0,
    buyPrice: typeof base.buyPrice === 'number' ? base.buyPrice : 0,
    sellPrice: typeof base.sellPrice === 'number' ? base.sellPrice : 0,
    expiryBatches: toArr(base.expiryBatches) as Product['expiryBatches'],
    salesHistory: toArr(base.salesHistory) as Product['salesHistory'],
    metadata: toObj(base.metadata),
  };
};

export const parseCustomer = (c: unknown): Customer => {
  const base = toObj(c);
  const debt =
    typeof base.debt === 'number'
      ? base.debt
      : typeof base.currentDebt === 'number'
        ? base.currentDebt
        : 0;
  return {
    ...base,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    name: typeof base.name === 'string' ? base.name : '',
    debt,
    creditBalance: typeof base.creditBalance === 'number' ? base.creditBalance : 0,
    loyaltyPoints: typeof base.loyaltyPoints === 'number' ? base.loyaltyPoints : null,
    lifetimeValue: typeof base.lifetimeValue === 'number' ? base.lifetimeValue : null,
    creditLimit: typeof base.creditLimit === 'number' ? base.creditLimit : null,
    balance: typeof base.balance === 'number' ? base.balance : 0,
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
    amount: typeof base.amount === 'number' ? base.amount : 0,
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
    debit: typeof base.debit === 'number' ? base.debit : 0,
    credit: typeof base.credit === 'number' ? base.credit : 0,
    description: typeof base.description === 'string' ? base.description : '',
  };
  if ('details' in base) {
    res.details = toArr(base.details);
  }
  return res as unknown as LedgerEntry;
};
