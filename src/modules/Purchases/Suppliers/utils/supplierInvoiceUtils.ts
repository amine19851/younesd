import type { SupplierInvoice } from '../../../../data/procurementTypes';
import { toCents, fromCents } from '../../../../core/financial/money';

export type DueStatusType = 'paid' | 'overdue' | 'due_today' | 'due_soon' | 'current';

export interface InvoiceDueStatus {
  status: DueStatusType;
  label: string;
  daysDiff: number;
  colorClass: string;
  bgClass: string;
  borderClass: string;
}

export interface SupplierInvoicesSummary {
  totalInvoices: number;
  unpaidInvoices: number;
  overdueInvoices: number;
  totalUnpaidAmount: number;
  totalOverdueAmount: number;
  nextDueDate: string | null;
}

export interface InvoiceAllocationResult {
  invoiceId: string;
  allocatedAmount: number;
  previousPaid: number;
  newPaid: number;
  newStatus: 'غير مدفوعة' | 'دفع جزئي' | 'مدفوعة';
}

/**
 * استخراج عدد الأيام من نص شروط الدفع (paymentTerms).
 * أمثلة:
 * - "نقدي" / "فوري" / "عند الاستلام" / "comptant" -> 0
 * - "15 يوم" / "مؤجل 15 يوماً" -> 15
 * - "30 يوم" / "شيك 30 يوم" -> 30
 * - "60 يوم" -> 60
 * - غير محدد -> 30 (المهلة التجارية الافتراضية)
 */
export function extractTermDays(paymentTerms?: string): number {
  if (!paymentTerms || typeof paymentTerms !== 'string') {
    return 30; // افتراضي تجاري
  }

  const terms = paymentTerms.trim().toLowerCase();
  if (
    terms.includes('نقدي') ||
    terms.includes('فوري') ||
    terms.includes('استلام') ||
    terms.includes('comptant') ||
    terms.includes('cash')
  ) {
    return 0;
  }

  const match = terms.match(/(\d+)/);
  if (match && match[1]) {
    const days = parseInt(match[1], 10);
    return isNaN(days) ? 30 : Math.max(0, days);
  }

  return 30;
}

/**
 * حساب تاريخ استحقاق الفاتورة بناءً على تاريخ إصدارها وشروط دفع المورد.
 */
export function calculateInvoiceDueDate(invoiceDate: string, paymentTerms?: string): string {
  const days = extractTermDays(paymentTerms);
  const baseDate = invoiceDate ? new Date(invoiceDate) : new Date();
  const validBase = isNaN(baseDate.getTime()) ? new Date() : baseDate;

  if (days === 0) {
    return validBase.toISOString().split('T')[0] ?? validBase.toISOString();
  }

  const due = new Date(validBase.getTime() + days * 24 * 60 * 60 * 1000);
  return due.toISOString().split('T')[0] ?? due.toISOString();
}

/**
 * حساب المبلغ المتبقي غير المسدد من الفاتورة.
 */
export function getInvoiceRemainingAmount(invoice: {
  totalAmount: number;
  paidAmount?: number;
}): number {
  const total = Number(invoice.totalAmount) || 0;
  const paid = Number(invoice.paidAmount) || 0;
  return Math.max(0, fromCents(toCents(total) - toCents(paid)));
}

/**
 * تقييم الحالة الزمنية والمالية لاستحقاق الفاتورة.
 */
export function getInvoiceDueStatus(
  invoice: {
    status?: string;
    dueDate?: string;
    totalAmount: number;
    paidAmount?: number;
  },
  asOfDate: Date = new Date()
): InvoiceDueStatus {
  const remaining = getInvoiceRemainingAmount(invoice);
  const isPaid = invoice.status === 'مدفوعة' || (invoice.totalAmount > 0 && remaining <= 0);

  if (isPaid) {
    return {
      status: 'paid',
      label: 'مسددة بالكامل',
      daysDiff: 0,
      colorClass: 'text-emerald-700 dark:text-emerald-300',
      bgClass: 'bg-emerald-50 dark:bg-emerald-950/40',
      borderClass: 'border-emerald-200 dark:border-emerald-800/60',
    };
  }

  if (!invoice.dueDate) {
    return {
      status: 'current',
      label: 'سارية المفعول',
      daysDiff: 0,
      colorClass: 'text-slate-600 dark:text-slate-300',
      bgClass: 'bg-slate-50 dark:bg-slate-800/60',
      borderClass: 'border-slate-200 dark:border-slate-700',
    };
  }

  const due = new Date(invoice.dueDate);
  if (isNaN(due.getTime())) {
    return {
      status: 'current',
      label: 'سارية المفعول',
      daysDiff: 0,
      colorClass: 'text-slate-600 dark:text-slate-300',
      bgClass: 'bg-slate-50 dark:bg-slate-800/60',
      borderClass: 'border-slate-200 dark:border-slate-700',
    };
  }

  // مقارنة التواريخ دون مراعاة الساعات والدقائق
  const dueMidnight = new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime();
  const nowMidnight = new Date(
    asOfDate.getFullYear(),
    asOfDate.getMonth(),
    asOfDate.getDate()
  ).getTime();

  const diffTime = dueMidnight - nowMidnight;
  const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays);
    return {
      status: 'overdue',
      label: `متأخرة ${overdueDays} يوم`,
      daysDiff: overdueDays,
      colorClass: 'text-rose-700 dark:text-rose-300',
      bgClass: 'bg-rose-50 dark:bg-rose-950/40',
      borderClass: 'border-rose-200 dark:border-rose-800/60',
    };
  }

  if (diffDays === 0) {
    return {
      status: 'due_today',
      label: 'مستحقة اليوم',
      daysDiff: 0,
      colorClass: 'text-amber-800 dark:text-amber-200',
      bgClass: 'bg-amber-100/80 dark:bg-amber-950/50',
      borderClass: 'border-amber-300 dark:border-amber-800/60',
    };
  }

  if (diffDays <= 7) {
    return {
      status: 'due_soon',
      label: `تستحق خلال ${diffDays} ${diffDays === 1 ? 'يوم' : diffDays === 2 ? 'يومين' : 'أيام'}`,
      daysDiff: diffDays,
      colorClass: 'text-amber-700 dark:text-amber-300',
      bgClass: 'bg-amber-50 dark:bg-amber-950/40',
      borderClass: 'border-amber-200 dark:border-amber-800/60',
    };
  }

  return {
    status: 'current',
    label: `سارية (${diffDays} يوم متبقي)`,
    daysDiff: diffDays,
    colorClass: 'text-slate-600 dark:text-slate-300',
    bgClass: 'bg-slate-50 dark:bg-slate-800/60',
    borderClass: 'border-slate-200 dark:border-slate-700',
  };
}

/**
 * حساب ملخص إحصائي شامل لفواتير المورد وآجال استحقاقها.
 */
export function computeSupplierInvoicesSummary(
  invoices: SupplierInvoice[],
  supplierId?: string | number,
  asOfDate: Date = new Date()
): SupplierInvoicesSummary {
  const filtered = supplierId
    ? invoices.filter(inv => String(inv.supplierId) === String(supplierId))
    : invoices;

  let totalInvoices = 0;
  let unpaidInvoices = 0;
  let overdueInvoices = 0;
  let totalUnpaidAmount = 0;
  let totalOverdueAmount = 0;
  let nearestUpcomingDue: number | null = null;
  let nextDueDate: string | null = null;

  const nowMidnight = new Date(
    asOfDate.getFullYear(),
    asOfDate.getMonth(),
    asOfDate.getDate()
  ).getTime();

  for (const inv of filtered) {
    totalInvoices += 1;
    const remaining = getInvoiceRemainingAmount(inv);
    const dueStatus = getInvoiceDueStatus(inv, asOfDate);

    if (dueStatus.status !== 'paid' && remaining > 0) {
      unpaidInvoices += 1;
      totalUnpaidAmount += remaining;

      if (dueStatus.status === 'overdue') {
        overdueInvoices += 1;
        totalOverdueAmount += remaining;
      }

      if (inv.dueDate) {
        const d = new Date(inv.dueDate);
        const dueTime = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
        if (dueTime >= nowMidnight) {
          if (nearestUpcomingDue === null || dueTime < nearestUpcomingDue) {
            nearestUpcomingDue = dueTime;
            nextDueDate = inv.dueDate;
          }
        }
      }
    }
  }

  return {
    totalInvoices,
    unpaidInvoices,
    overdueInvoices,
    totalUnpaidAmount,
    totalOverdueAmount,
    nextDueDate,
  };
}

/**
 * تخصيص سداد على فواتير محددة مع تحديث مبالغ السداد والحالات.
 */
export function allocatePaymentToSpecificInvoices(
  allocations: Array<{ invoiceId: string; amount: number }>,
  allInvoices: SupplierInvoice[]
): {
  updatedInvoices: SupplierInvoice[];
  allocationResults: InvoiceAllocationResult[];
  totalAllocated: number;
} {
  const allocationMap = new Map<string, number>();
  let totalAllocated = 0;

  for (const alloc of allocations) {
    if (alloc.amount > 0) {
      allocationMap.set(String(alloc.invoiceId), alloc.amount);
      totalAllocated += alloc.amount;
    }
  }

  const allocationResults: InvoiceAllocationResult[] = [];

  const updatedInvoices = allInvoices.map(inv => {
    const allocated = allocationMap.get(String(inv.id));
    if (allocated === undefined || allocated <= 0) {
      return inv;
    }

    const previousPaid = Number(inv.paidAmount) || 0;
    const newPaidCents = Math.min(
      toCents(inv.totalAmount),
      toCents(previousPaid) + toCents(allocated)
    );
    const newPaid = fromCents(newPaidCents);
    const newStatus: 'غير مدفوعة' | 'دفع جزئي' | 'مدفوعة' =
      newPaidCents >= toCents(inv.totalAmount)
        ? 'مدفوعة'
        : newPaidCents > 0
          ? 'دفع جزئي'
          : 'غير مدفوعة';

    allocationResults.push({
      invoiceId: String(inv.id),
      allocatedAmount: allocated,
      previousPaid,
      newPaid,
      newStatus,
    });

    return {
      ...inv,
      paidAmount: newPaid,
      status: newStatus,
    };
  });

  return {
    updatedInvoices,
    allocationResults,
    totalAllocated,
  };
}
