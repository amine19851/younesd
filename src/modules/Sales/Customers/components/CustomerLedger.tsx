export interface LedgerEntry {
  id: string;
  date: string;
  type: 'credit_sale' | 'payment' | 'return_credit';
  amount: number;
  description: string;
  balanceAfter: number;
  details?: { id: number; name: string; qty: number; price: number }[];
  documentRef?: string;
}
