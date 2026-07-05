export interface FixedAsset {
  id: string;
  name: string;
  category: string;
  purchaseDate: string;
  purchaseValue: number;
  salvageValue: number;
  usefulLifeMonths: number;
  accumulatedDepreciation: number;
  lastDepreciationDate: string;
  status: 'active' | 'disposed';
}

export interface Loan {
  id: string;
  employeeName: string;
  issueDate: string;
  totalAmount: number;
  paidAmount: number;
  status: 'active' | 'paid';
  notes: string;
}

export interface LoanPayment {
  id: string;
  loan_id: string;
  date: string;
  amount: number;
  notes: string;
}

export interface Expense {
  id: string;
  amount: number;
  date: string;
  notes: string;
  category: string;
  reference: string;
}

export interface ExpenseTemplate {
  id: string;
  name: string;
  amount: number;
  category: string;
  frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | 'adhoc' | string;
  isFixed: boolean;
}
