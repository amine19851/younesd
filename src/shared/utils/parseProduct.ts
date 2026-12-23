import type { Customer, ErpDocument, LedgerEntry, Product } from '../types';
import type { Expense, ExpenseTemplate, FixedAsset, Loan } from '../types/treasury';
import type { Supplier } from '../../data/procurementTypes';
import { toCents } from '../../core/financial/money';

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
    allowNegativeStock:
      base.allowNegativeStock === true ||
      base.allowNegativeStock === 1 ||
      base.allowNegativeStock === '1' ||
      (typeof base.allowNegativeStock === 'string' &&
        base.allowNegativeStock.trim().toLowerCase() === 'true'),
  };
};

export const parseCustomer = (c: unknown): Customer => {
  const base = toObj(c);
  const creditLimitCents = typeof base.creditLimitCents === 'number' ? base.creditLimitCents : null;

  return {
    ...base,
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    name: typeof base.name === 'string' ? base.name : '',
    debt: toSafeDinar(base.currentDebtCents),
    creditBalance: toSafeDinar(base.creditBalanceCents),
    loyaltyPoints: typeof base.loyaltyPoints === 'number' ? base.loyaltyPoints : null,
    lifetimeValue: typeof base.lifetimeValue === 'number' ? base.lifetimeValue : null,
    creditLimit: creditLimitCents !== null ? creditLimitCents / 100 : null,
    balance: toSafeDinar(base.balanceCents),
    blacklist: Boolean(base.blacklist),
  };
};

export const toDocumentDetails = (v: unknown): unknown => {
  if (Array.isArray(v) || isRecord(v)) return v;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return '';
    try {
      const parsed: unknown = JSON.parse(trimmed);
      if (Array.isArray(parsed) || isRecord(parsed)) return parsed;
      return v;
    } catch {
      return v;
    }
  }
  return {};
};

export const parseDocument = (d: unknown): ErpDocument => {
  const base = toObj(d);
  const amount =
    typeof base.amountCents === 'number'
      ? toSafeDinar(base.amountCents)
      : typeof base.amount === 'number' && Number.isFinite(base.amount)
        ? base.amount
        : 0;
  const amountCents = typeof base.amountCents === 'number' ? base.amountCents : toCents(amount);

  return {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    type: typeof base.type === 'string' ? base.type : '',
    date: typeof base.date === 'string' ? base.date : '',
    amount,
    amountCents,
    details: toDocumentDetails(base.details),
    metadata: toObj(base.metadata),
  };
};

export const parseSupplier = (s: unknown): Supplier => {
  const base = toObj(s);
  return {
    id: typeof base.id === 'string' || typeof base.id === 'number' ? base.id : '',
    name: typeof base.name === 'string' ? base.name : '',
    company: typeof base.company === 'string' ? base.company : '',
    category: typeof base.category === 'string' ? base.category : '',
    phone: typeof base.phone === 'string' ? base.phone : '',
    phoneSecondary: typeof base.phoneSecondary === 'string' ? base.phoneSecondary : '',
    address: typeof base.address === 'string' ? base.address : '',
    marketRegion: typeof base.marketRegion === 'string' ? base.marketRegion : '',
    nif: typeof base.nif === 'string' ? base.nif : '',
    rc: typeof base.rc === 'string' ? base.rc : '',
    nis: typeof base.nis === 'string' ? base.nis : '',
    articleNo: typeof base.articleNo === 'string' ? base.articleNo : '',
    ccp: typeof base.ccp === 'string' ? base.ccp : '',
    rib: typeof base.rib === 'string' ? base.rib : '',
    debt:
      typeof base.balanceCents === 'number'
        ? toSafeDinar(base.balanceCents)
        : typeof base.debt === 'number'
          ? base.debt
          : 0,
    creditLimit: typeof base.creditLimit === 'number' ? base.creditLimit : 0,
    status: typeof base.status === 'string' ? base.status : undefined,
    lastSupply: typeof base.lastSupply === 'string' ? base.lastSupply : '',
    regDate: typeof base.regDate === 'string' ? base.regDate : '',
    paymentTerms: typeof base.paymentTerms === 'string' ? base.paymentTerms : '',
    driverName: typeof base.driverName === 'string' ? base.driverName : '',
    driverPlate: typeof base.driverPlate === 'string' ? base.driverPlate : '',
    internalNotes: typeof base.internalNotes === 'string' ? base.internalNotes : '',
    communicationMethod:
      typeof base.communicationMethod === 'string' ? base.communicationMethod : '',
    email: typeof base.email === 'string' ? base.email : undefined,
    outstandingBalance:
      typeof base.balanceCents === 'number'
        ? toSafeDinar(base.balanceCents)
        : typeof base.outstandingBalance === 'number'
          ? base.outstandingBalance
          : 0,
    balanceCents: typeof base.balanceCents === 'number' ? base.balanceCents : undefined,
    tags: Array.isArray(base.tags) ? (base.tags as string[]) : undefined,
    isArchived: Boolean(base.isArchived),
  };
};

export const parseLedgerEntry = (e: unknown): LedgerEntry => {
  const base = toObj(e);
  const debit =
    typeof base.debitCents === 'number'
      ? toSafeDinar(base.debitCents)
      : typeof base.debit === 'number' && Number.isFinite(base.debit)
        ? base.debit
        : 0;
  const credit =
    typeof base.creditCents === 'number'
      ? toSafeDinar(base.creditCents)
      : typeof base.credit === 'number' && Number.isFinite(base.credit)
        ? base.credit
        : 0;
  const debitCents = typeof base.debitCents === 'number' ? base.debitCents : toCents(debit);
  const creditCents = typeof base.creditCents === 'number' ? base.creditCents : toCents(credit);

  const res: Record<string, unknown> = {
    ...base,
    id: typeof base.id === 'string' ? base.id : '',
    date: typeof base.date === 'string' ? base.date : '',
    account: typeof base.account === 'string' ? base.account : '',
    debit,
    debitCents,
    credit,
    creditCents,
    description: typeof base.description === 'string' ? base.description : '',
  };
  if ('details' in base) res.details = toDocumentDetails(base.details);
  return res as unknown as LedgerEntry;
};

export const parseLoan = (l: unknown): Loan => {
  const base = toObj(l);
  const totalAmount =
    typeof base.totalAmountCents === 'number'
      ? toSafeDinar(base.totalAmountCents)
      : typeof base.totalAmount === 'number' && Number.isFinite(base.totalAmount)
        ? base.totalAmount
        : Number(base.totalAmount) || 0;
  const paidAmount =
    typeof base.paidAmountCents === 'number'
      ? toSafeDinar(base.paidAmountCents)
      : typeof base.paidAmount === 'number' && Number.isFinite(base.paidAmount)
        ? base.paidAmount
        : Number(base.paidAmount) || 0;
  const totalAmountCents =
    typeof base.totalAmountCents === 'number' ? base.totalAmountCents : toCents(totalAmount);
  const paidAmountCents =
    typeof base.paidAmountCents === 'number' ? base.paidAmountCents : toCents(paidAmount);

  return {
    id: typeof base.id === 'string' ? base.id : String(base.id ?? ''),
    employeeName: typeof base.employeeName === 'string' ? base.employeeName : '',
    issueDate: typeof base.issueDate === 'string' ? base.issueDate : '',
    totalAmount,
    totalAmountCents,
    paidAmount,
    paidAmountCents,
    status:
      base.status === 'paid' || (paidAmountCents >= totalAmountCents && totalAmountCents > 0)
        ? 'paid'
        : 'active',
    notes: typeof base.notes === 'string' ? base.notes : '',
  };
};

export const parseFixedAsset = (a: unknown): FixedAsset => {
  const base = toObj(a);
  const purchaseValue =
    typeof base.purchaseValueCents === 'number'
      ? toSafeDinar(base.purchaseValueCents)
      : typeof base.purchaseValue === 'number' && Number.isFinite(base.purchaseValue)
        ? base.purchaseValue
        : Number(base.purchaseValue) || 0;
  const salvageValue =
    typeof base.salvageValueCents === 'number'
      ? toSafeDinar(base.salvageValueCents)
      : typeof base.salvageValue === 'number' && Number.isFinite(base.salvageValue)
        ? base.salvageValue
        : Number(base.salvageValue) || 0;
  const accumulatedDepreciation =
    typeof base.accumulatedDepreciationCents === 'number'
      ? toSafeDinar(base.accumulatedDepreciationCents)
      : typeof base.accumulatedDepreciation === 'number' &&
          Number.isFinite(base.accumulatedDepreciation)
        ? base.accumulatedDepreciation
        : Number(base.accumulatedDepreciation) || 0;

  return {
    id: typeof base.id === 'string' ? base.id : String(base.id ?? ''),
    name: typeof base.name === 'string' ? base.name : '',
    category: typeof base.category === 'string' ? base.category : 'معدات وأجهزة',
    purchaseDate: typeof base.purchaseDate === 'string' ? base.purchaseDate : '',
    purchaseValue,
    purchaseValueCents:
      typeof base.purchaseValueCents === 'number'
        ? base.purchaseValueCents
        : toCents(purchaseValue),
    salvageValue,
    salvageValueCents:
      typeof base.salvageValueCents === 'number' ? base.salvageValueCents : toCents(salvageValue),
    usefulLifeMonths:
      typeof base.usefulLifeMonths === 'number' && Number.isFinite(base.usefulLifeMonths)
        ? base.usefulLifeMonths
        : Number(base.usefulLifeMonths) || 60,
    accumulatedDepreciation,
    accumulatedDepreciationCents:
      typeof base.accumulatedDepreciationCents === 'number'
        ? base.accumulatedDepreciationCents
        : toCents(accumulatedDepreciation),
    lastDepreciationDate:
      typeof base.lastDepreciationDate === 'string'
        ? base.lastDepreciationDate
        : typeof base.purchaseDate === 'string'
          ? base.purchaseDate
          : '',
    status: base.status === 'disposed' ? 'disposed' : 'active',
  };
};

export const parseExpense = (e: unknown): Expense => {
  const base = toObj(e);
  const amount =
    typeof base.amountCents === 'number'
      ? toSafeDinar(base.amountCents)
      : typeof base.amount === 'number' && Number.isFinite(base.amount)
        ? base.amount
        : Number(base.amount) || 0;
  const amountCents = typeof base.amountCents === 'number' ? base.amountCents : toCents(amount);

  return {
    id: typeof base.id === 'string' ? base.id : String(base.id ?? ''),
    amount,
    amountCents,
    date: typeof base.date === 'string' ? base.date : '',
    notes: typeof base.notes === 'string' ? base.notes : '',
    category: typeof base.category === 'string' ? base.category : '',
    reference: typeof base.reference === 'string' ? base.reference : '',
    paymentSource:
      base.paymentSource === 'safe' || base.paymentSource === 'bank' ? base.paymentSource : 'cash',
    recipient: typeof base.recipient === 'string' ? base.recipient : undefined,
  };
};

export const parseExpenseTemplate = (t: unknown): ExpenseTemplate => {
  const base = toObj(t);
  const amount =
    typeof base.amountCents === 'number'
      ? toSafeDinar(base.amountCents)
      : typeof base.amount === 'number' && Number.isFinite(base.amount)
        ? base.amount
        : Number(base.amount) || 0;
  const amountCents = typeof base.amountCents === 'number' ? base.amountCents : toCents(amount);

  return {
    id: typeof base.id === 'string' ? base.id : String(base.id ?? ''),
    name: typeof base.name === 'string' ? base.name : '',
    amount,
    amountCents,
    category: typeof base.category === 'string' ? base.category : '',
    frequency: typeof base.frequency === 'string' ? base.frequency : 'adhoc',
    isFixed: Boolean(base.isFixed),
  };
};
