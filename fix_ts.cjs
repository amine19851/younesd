const fs = require('fs');
let code = fs.readFileSync('src/modules/Purchases/Suppliers/index.tsx', 'utf8');

code = code.replace(/\{activeSubTab === 'list' && \(/g, "{(activeSubTab === 'list' || activeSubTab === 'statement') && (");

const paymentLogInterface = `
interface PaymentLog {
  id: string;
  date: string;
  supplierName: string;
  amountPaid: number;
  remainingDebt: number;
  method: string;
  cashier: string;
  transactionId: string;
}
`;

code = code.replace(/interface SuppliersProps \{/, paymentLogInterface + 'interface SuppliersProps {');
fs.writeFileSync('src/modules/Purchases/Suppliers/index.tsx', code);

let mock = fs.readFileSync('src/modules/Purchases/Suppliers/mockData.ts', 'utf8');
mock = mock.replace(/\.\.\/\.\.\/\.\.\/\.\.\/data\/procurementTypes/g, '../../../data/procurementTypes');
fs.writeFileSync('src/modules/Purchases/Suppliers/mockData.ts', mock);
