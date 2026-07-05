// ─────────────────────────────────────────────────────────────
// supplierUtils.ts — Supplier KPI calculations for YounesPOS
// ─────────────────────────────────────────────────────────────

interface SupplierLike {
  id: string | number;
  debt?: number;
  outstandingBalance?: number;
  status?: string;
  isArchived?: boolean;
}

interface PurchaseOrderLike {
  supplierId?: string | number;
  total?: number;
  totalAmount?: number;
  date?: string;
  createdAt?: string;
}

interface SupplierInvoiceLike {
  supplierId?: string | number;
  total?: number;
  totalAmount?: number;
  amount?: number;
  date?: string;
  createdAt?: string;
  status?: string;
}

// eslint-disable-next-line unused-imports/no-unused-vars
interface SupplierTransactionLike {
  supplierId?: string | number;
  amount?: number;
  date?: string;
  type?: string;
}

// ─── Date helpers ─────────────────────────────────────────────
function isThisMonth(dateStr?: string): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  } catch {
    return false;
  }
}

function isOverdue(dateStr?: string): boolean {
  if (!dateStr) return false;
  try {
    const d = new Date(dateStr);
    return d < new Date();
  } catch {
    return false;
  }
}

// ─── KPI Calculations ─────────────────────────────────────────
export function calcTotalDebt(suppliers: SupplierLike[]): number {
  return suppliers
    .filter(s => !s.isArchived)
    .reduce((sum, s) => sum + (s.debt ?? s.outstandingBalance ?? 0), 0);
}

export function calcActiveSuppliers(suppliers: SupplierLike[]): { active: number; total: number } {
  const nonArchived = suppliers.filter(s => !s.isArchived);
  const active = nonArchived.filter(
    s => s.status === 'Active' || s.status === 'active' || !s.status
  ).length;
  return { active, total: nonArchived.length };
}

export function calcMonthlySpend(
  purchaseOrders: PurchaseOrderLike[],
  supplierInvoices: SupplierInvoiceLike[]
): number {
  const fromPOs = purchaseOrders
    .filter(po => isThisMonth(po.date || po.createdAt))
    .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);

  const fromInvoices = supplierInvoices
    .filter(inv => isThisMonth(inv.date || inv.createdAt))
    .reduce((sum, inv) => sum + (inv.total ?? inv.totalAmount ?? inv.amount ?? 0), 0);

  // Use POs if available, fallback to invoices
  return fromPOs > 0 ? fromPOs : fromInvoices;
}

export function calcOverdueCount(
  suppliers: SupplierLike[],
  supplierInvoices: SupplierInvoiceLike[]
): number {
  return supplierInvoices.filter(inv => {
    const supplier = suppliers.find(s => String(s.id) === String(inv.supplierId));
    if (!supplier || supplier.isArchived) return false;
    return (
      (inv.status === 'Pending' || inv.status === 'Overdue') && isOverdue(inv.date || inv.createdAt)
    );
  }).length;
}

export function calcSupplierMonthlySpend(
  supplierId: string | number,
  purchaseOrders: PurchaseOrderLike[]
): number {
  return purchaseOrders
    .filter(
      po => String(po.supplierId) === String(supplierId) && isThisMonth(po.date || po.createdAt)
    )
    .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);
}

export function calcSupplierInvoiceCount(
  supplierId: string | number,
  supplierInvoices: SupplierInvoiceLike[]
): number {
  return supplierInvoices.filter(inv => String(inv.supplierId) === String(supplierId)).length;
}

export function getSupplierStatusLabel(status: string | undefined): {
  label: string;
  color: string;
} {
  switch (status) {
    case 'Active':
      return { label: 'نشط', color: 'emerald' };
    case 'On Hold':
      return { label: 'معلق', color: 'amber' };
    case 'Inactive':
      return { label: 'غير نشط', color: 'slate' };
    default:
      return { label: 'نشط', color: 'emerald' };
  }
}

export function calcMonthlySpendTrend(purchaseOrders: PurchaseOrderLike[], months = 6): number[] {
  const now = new Date();
  return Array.from({ length: months }, (_, i) => {
    const target = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return purchaseOrders
      .filter(po => {
        if (!po.date && !po.createdAt) return false;
        const d = new Date(po.date ?? po.createdAt!);
        return d.getFullYear() === target.getFullYear() && d.getMonth() === target.getMonth();
      })
      .reduce((sum, po) => sum + (po.total ?? po.totalAmount ?? 0), 0);
  });
}
