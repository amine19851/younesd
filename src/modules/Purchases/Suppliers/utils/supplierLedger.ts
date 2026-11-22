import { uuid } from '../../../../lib/uuid';
// دفتر أستاذ المورد: مصدر حقيقة واحد للدين + تقادم FIFO صحيح
// كل الحساب بالسنتيم (integer) لتجنّب أخطاء العائم وضمان تسوية buckets.
import { toCents, fromCents } from '../../../../core/financial/money';

const TZ = 'Africa/Algiers';
export type LedgerKind = 'invoice' | 'payment' | 'return' | 'opening_balance';

export interface SupplierInvoiceLike {
  id: string;
  amount: number; // DZD موجب
  issueDate: string; // ISO
  dueDate?: string; // ISO (يُفضَّل للتقادم)
  label?: string;
  kind?: LedgerKind;
}

export interface SupplierCreditLike {
  id: string;
  amount: number; // DZD موجب (دفعة أو مرتجع)
  date: string; // ISO
  label?: string;
}

export interface AgingBuckets {
  d0_30: number;
  d31_60: number;
  d61_90: number;
  d90_plus: number;
}

export interface LedgerRow {
  id: string;
  kind: LedgerKind;
  date: string;
  label: string;
  amount: number; // موقّع: فاتورة + ، دفعة/مرتجع −
  runningBalance: number;
}

export interface SupplierStatement {
  rows: LedgerRow[];
  totalDebt: number;
  aging: AgingBuckets;
}

// ---- أدوات مال بالسنتيم ----
// (imported from money.ts)

// ---- عمر باليوم بتوقيت الجزائر (بلا انحراف UTC عند حدود اليوم) ----
function dayNumberInTZ(input: string | Date): number {
  const raw = typeof input === 'string' ? new Date(input) : input;
  const d = isNaN(raw.getTime()) ? new Date() : raw;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const y = +parts.find(p => p.type === 'year')!.value;
  const m = +parts.find(p => p.type === 'month')!.value;
  const day = +parts.find(p => p.type === 'day')!.value;
  return Math.floor(Date.UTC(y, m - 1, day) / 86_400_000);
}

export function ageInDays(reference: string | Date, asOf: string | Date = new Date()): number {
  return dayNumberInTZ(asOf) - dayNumberInTZ(reference);
}

function bucketForAge(age: number): keyof AgingBuckets {
  if (age <= 30) return 'd0_30'; // يشمل المستقبلي (age<0) كـ "جاري"
  if (age <= 60) return 'd31_60';
  if (age <= 90) return 'd61_90';
  return 'd90_plus';
}

const agingDate = (inv: SupplierInvoiceLike): string => inv.dueDate ?? inv.issueDate;

// ---- 1) الدين مشتق من الدفتر (مصدر واحد) ----
export function computeSupplierBalance(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[]
): number {
  const c =
    invoices.reduce((s, i) => s + toCents(i.amount), 0) -
    payments.reduce((s, p) => s + toCents(p.amount), 0) -
    returns.reduce((s, r) => s + toCents(r.amount), 0);
  return fromCents(c);
}

// ---- 2) تقادم عبر FIFO فعلي على أقدم الفواتير ----
export function computeAging(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[],
  asOf: string | Date = new Date()
): AgingBuckets {
  let creditC =
    payments.reduce((s, p) => s + toCents(p.amount), 0) +
    returns.reduce((s, r) => s + toCents(r.amount), 0);

  const sorted = [...invoices].sort((a, b) => {
    const da = new Date(agingDate(a));
    const db = new Date(agingDate(b));
    const ta = isNaN(da.getTime()) ? 0 : da.getTime();
    const tb = isNaN(db.getTime()) ? 0 : db.getTime();
    const diff = ta - tb;
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });

  const bC: Record<keyof AgingBuckets, number> = { d0_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0 };

  for (const inv of sorted) {
    let openC = toCents(inv.amount);
    const applied = Math.max(0, Math.min(creditC, openC));
    openC -= applied;
    creditC -= applied;
    if (openC <= 0) continue;
    bC[bucketForAge(ageInDays(agingDate(inv), asOf))] += openC;
  }

  return {
    d0_30: fromCents(bC.d0_30),
    d31_60: fromCents(bC.d31_60),
    d61_90: fromCents(bC.d61_90),
    d90_plus: fromCents(bC.d90_plus),
  };
}

// ---- 3) الدفتر الزمني + الرصيد الجاري ----
export function buildSupplierStatement(
  invoices: SupplierInvoiceLike[],
  payments: SupplierCreditLike[],
  returns: SupplierCreditLike[],
  asOf: string | Date = new Date()
): SupplierStatement {
  type Raw = { id: string; kind: LedgerKind; date: string; label: string; amountC: number };
  const raws: Raw[] = [
    ...invoices.map(i => ({
      id: i.id,
      kind: (i.kind ?? 'invoice') as LedgerKind,
      date: i.issueDate,
      label: i.label ?? (i.kind === 'opening_balance' ? 'رصيد افتتاحي' : 'فاتورة'),
      amountC: toCents(i.amount),
    })),
    ...payments.map(p => ({
      id: p.id,
      kind: 'payment' as const,
      date: p.date,
      label: p.label ?? 'دفعة',
      amountC: -toCents(p.amount),
    })),
    ...returns.map(r => ({
      id: r.id,
      kind: 'return' as const,
      date: r.date,
      label: r.label ?? 'مرتجع',
      amountC: -toCents(r.amount),
    })),
  ].sort((a, b) => {
    const da = new Date(a.date);
    const db = new Date(b.date);
    const ta = isNaN(da.getTime()) ? 0 : da.getTime();
    const tb = isNaN(db.getTime()) ? 0 : db.getTime();
    const diff = ta - tb;
    return diff !== 0 ? diff : String(a.id).localeCompare(String(b.id));
  });

  let runC = 0;
  const rows: LedgerRow[] = raws.map(e => {
    runC += e.amountC;
    return {
      id: e.id,
      kind: e.kind,
      date: e.date,
      label: e.label,
      amount: fromCents(e.amountC),
      runningBalance: fromCents(runC),
    };
  });

  return {
    rows,
    totalDebt: computeSupplierBalance(invoices, payments, returns),
    aging: computeAging(invoices, payments, returns, asOf),
  };
}

// ===== إضافات نسخة المستندات (تعيد استخدام دوال المصفوفات السابقة) =====
export type DocType = 'invoice' | 'payment' | 'return' | 'opening_balance';

export function asDocType(rawType: string): DocType {
  if (rawType === 'opening' || rawType === 'opening_balance') return 'opening_balance';
  if (rawType === 'payment') return 'payment';
  if (rawType === 'return') return 'return';
  return 'invoice';
}

export interface LedgerDocument {
  id: string;
  type: DocType;
  supplierId: string;
  amount: number; // DZD موجب دائمًا
  date: string; // ISO
  dueDate?: string; // ISO (للفواتير/الرصيد الافتتاحي)
  ref?: string; // مرجع (رقم فاتورة/إيصال)
  label?: string;
}

// فهرسة كل المستندات مرّة واحدة: O(D) بدل O(S×D)
export function buildSupplierDocIndex(docs: LedgerDocument[]): Map<string, LedgerDocument[]> {
  const m = new Map<string, LedgerDocument[]>();
  for (const d of docs) {
    const key = String(d.supplierId);
    const arr = m.get(key);
    if (arr) arr.push(d);
    else m.set(key, [d]);
  }
  return m;
}

// تقسيم مستندات مورد إلى (بنود مدينة / دفعات / مرتجعات)
function partition(docs: LedgerDocument[]) {
  const openItems: SupplierInvoiceLike[] = [];
  const payments: SupplierCreditLike[] = [];
  const returns: SupplierCreditLike[] = [];

  for (const d of docs) {
    if (d.type === 'invoice' || d.type === 'opening_balance') {
      openItems.push({
        id: d.id,
        amount: d.amount,
        issueDate: d.date,
        dueDate: d.dueDate,
        label: d.label ?? (d.type === 'opening_balance' ? 'رصيد افتتاحي' : 'فاتورة'),
        kind: d.type === 'opening_balance' ? 'opening_balance' : 'invoice',
      });
    } else if (d.type === 'payment') {
      payments.push({ id: d.id, amount: d.amount, date: d.date, label: d.label ?? 'دفعة' });
    } else if (d.type === 'return') {
      returns.push({ id: d.id, amount: d.amount, date: d.date, label: d.label ?? 'مرتجع' });
    }
  }
  return { openItems, payments, returns };
}

export function computeBalanceFromDocs(docs: LedgerDocument[]): number {
  const { openItems, payments, returns } = partition(docs);
  return computeSupplierBalance(openItems, payments, returns);
}

export function computeAgingFromDocs(
  docs: LedgerDocument[],
  asOf: string | Date = new Date()
): AgingBuckets {
  const { openItems, payments, returns } = partition(docs);
  return computeAging(openItems, payments, returns, asOf);
}

export function buildStatementFromDocs(
  docs: LedgerDocument[],
  asOf: string | Date = new Date()
): SupplierStatement {
  const { openItems, payments, returns } = partition(docs);
  return buildSupplierStatement(openItems, payments, returns, asOf);
}

// مساعد لإنشاء مستند رصيد افتتاحي (للترحيل من نظام سابق)
export function makeOpeningBalance(
  supplierId: string,
  amount: number,
  atDate: string,
  ref = 'رصيد افتتاحي'
): LedgerDocument {
  return {
    id: uuid(),
    type: 'opening_balance',
    supplierId,
    amount,
    date: atDate,
    dueDate: atDate,
    ref,
  };
}
