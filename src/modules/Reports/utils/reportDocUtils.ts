import type { ErpDocument } from '../../../shared/types';
import { fromCents } from '../../../core/financial/money';

export interface ParsedDocumentItem {
  id?: string | number;
  productId?: string | number;
  name?: string;
  productName?: string;
  qty?: number;
  returnQty?: number;
  price?: number;
  priceCents?: number;
  cost?: number;
  costCents?: number;
  discount?: number;
  discountCents?: number;
  discountAllocCents?: number;
  effectiveLineTotalCents?: number;
  lineRefund?: number;
  lineRefundCents?: number;
  lineCogsCents?: number;
}

export function safeParseJsonObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  if (typeof val === 'string') {
    try {
      const parsed: unknown = JSON.parse(val);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

export function isCancelledDocument(doc: ErpDocument): boolean {
  const meta = safeParseJsonObject(doc.metadata);
  return (
    doc.status === 'cancelled' ||
    doc.status === 'ملغاة' ||
    doc.isVoided === true ||
    meta.isVoided === true ||
    meta.isVoided === 1
  );
}

export function isSaleDocument(doc: ErpDocument): boolean {
  return doc.type === 'sale';
}

export function isCustomerReturnDocument(doc: ErpDocument): boolean {
  if (doc.type !== 'return') return false;
  const meta = safeParseJsonObject(doc.metadata);
  const details = safeParseJsonObject(doc.details);
  if (
    meta.supplierId != null ||
    details.supplierId != null ||
    details.source === 'Supplier Return'
  ) {
    return false;
  }
  return true;
}

export function isSalesOrCustomerReturn(doc: ErpDocument): boolean {
  return isSaleDocument(doc) || isCustomerReturnDocument(doc);
}

export function getDocumentDinarAmount(doc: ErpDocument): number {
  if (typeof doc.totalCents === 'number' && Number.isFinite(doc.totalCents)) {
    return fromCents(doc.totalCents);
  }
  if (typeof doc.amountCents === 'number' && Number.isFinite(doc.amountCents)) {
    return fromCents(doc.amountCents);
  }
  if (typeof doc.total === 'number' && Number.isFinite(doc.total)) {
    return doc.total;
  }
  return Number(doc.amount || 0);
}

export function extractDocumentItems(doc: ErpDocument): ParsedDocumentItem[] {
  const raw = doc.details;
  if (!raw) return [];
  let parsed: unknown = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (Array.isArray(parsed)) {
    return parsed as ParsedDocumentItem[];
  }
  if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.cart)) return obj.cart as ParsedDocumentItem[];
    if (Array.isArray(obj.items)) return obj.items as ParsedDocumentItem[];
  }
  return [];
}

export function extractPaymentInfo(doc: ErpDocument): {
  paymentMethod: string;
  cashAmount: number;
  cardAmount: number;
  creditAmount: number;
} {
  const meta = safeParseJsonObject(doc.metadata);
  const details = safeParseJsonObject(doc.details);
  const rawMethod = details.paymentMethod ?? meta.paymentMethod ?? 'cash';
  const method = String(rawMethod).toLowerCase();
  const total = Math.abs(getDocumentDinarAmount(doc));

  if (method === 'split') {
    const cardCents = Number(details.cardPaidCents ?? details.cardAmountCents ?? NaN);
    const cashCents = Number(
      details.amountPaidCents ?? details.cashPaidCents ?? details.cashAmountCents ?? NaN
    );
    const cardVal = Number.isFinite(cardCents)
      ? Math.max(0, fromCents(cardCents))
      : Math.max(0, Number(details.cardPaid ?? details.cardAmount ?? 0));
    const cashValRaw = Number.isFinite(cashCents)
      ? Math.max(0, fromCents(cashCents))
      : Math.max(0, Number(details.cashPaid ?? details.amountPaid ?? 0));
    // Note: in posService, amountPaidCents in split equals cash + card; separate card first
    const cashVal =
      Number.isFinite(cardCents) && cashValRaw >= cardVal ? cashValRaw - cardVal : cashValRaw;
    const paidSum = Math.min(total, cashVal + cardVal);
    const creditVal = Math.max(0, total - paidSum);
    return {
      paymentMethod: 'split',
      cashAmount: Math.min(total, cashVal),
      cardAmount: Math.min(total, cardVal),
      creditAmount: creditVal,
    };
  }

  if (method === 'card') {
    return { paymentMethod: 'card', cashAmount: 0, cardAmount: total, creditAmount: 0 };
  }
  if (method === 'credit' || method === 'debt') {
    return { paymentMethod: 'credit', cashAmount: 0, cardAmount: 0, creditAmount: total };
  }
  return { paymentMethod: 'cash', cashAmount: total, cardAmount: 0, creditAmount: 0 };
}
