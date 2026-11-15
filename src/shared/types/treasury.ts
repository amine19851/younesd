export interface FixedAsset {
  id: string;
  name: string;
  category: string;
  purchaseDate: string;
  purchaseValue: number;
  purchaseValueCents?: number;
  salvageValue: number;
  salvageValueCents?: number;
  usefulLifeMonths: number;
  accumulatedDepreciation: number;
  accumulatedDepreciationCents?: number;
  lastDepreciationDate: string;
  status: 'active' | 'disposed';
}

export interface Loan {
  id: string;
  employeeName: string;
  issueDate: string;
  totalAmount: number;
  totalAmountCents?: number;
  paidAmount: number;
  paidAmountCents?: number;
  status: 'active' | 'paid';
  notes: string;
}

export interface LoanPayment {
  id: string;
  loan_id: string;
  date: string;
  amount: number;
  amountCents?: number;
  notes: string;
}

export interface Expense {
  id: string;
  amount: number;
  amountCents?: number;
  date: string;
  notes: string;
  category: string;
  reference: string;
  paymentSource?: 'cash' | 'safe' | 'bank';
  recipient?: string;
}

export interface ExpenseTemplate {
  id: string;
  name: string;
  amount: number;
  amountCents?: number;
  category: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'adhoc' | string;
  isFixed: boolean;
}
