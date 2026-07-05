const fs = require('fs');

// 1. Update useStore.ts
let store = fs.readFileSync('src/store/useStore.ts', 'utf8');
store = store.replace(
  /supplierReturns: parsedDocuments\.filter\(d => d\.type === 'return' && d\.supplierName\),/,
  "supplierReturns: parsedDocuments.filter(d => d.type === 'return' && d.supplierName),\n        isHydrated: true,"
);
fs.writeFileSync('src/store/useStore.ts', store);

// 2. Update index.tsx
let idx = fs.readFileSync('src/modules/Purchases/Suppliers/index.tsx', 'utf8');

// Add imports
if (!idx.includes('useSeedSuppliersDev')) {
  idx = idx.replace(/import \{ formatDZD \} from '\.\.\/\.\.\/\.\.\/shared\/utils\/format';/,
  "import { formatDZD } from '../../../shared/utils/format';\nimport { computeSupplierBalance } from './utils/supplierLedger';\nimport { useSeedSuppliersDev } from './hooks/useSeedSuppliersDev';");
}

// Remove useEffect for seeding
idx = idx.replace(/React\.useEffect\(\(\) => \{[\s\S]*?\}, \[globalSuppliers\.length, setGlobalSuppliers\]\);/, "");

// Insert hook call and map derived debt
if (!idx.includes('useSeedSuppliersDev();')) {
  idx = idx.replace(/const suppliers = globalSuppliers;/, `
  useSeedSuppliersDev();
  const suppliers = React.useMemo(() => {
    return globalSuppliers.map(sup => {
      const supInvoices = globalSupplierInvoices.filter(i => String(i.supplierId) === String(sup.id)).map(i => ({
        id: i.id,
        amount: i.totalAmount,
        issueDate: i.date,
        label: "فاتورة " + i.id
      }));
      const supPayments = documents.filter(d => d.type === 'payment' && d.supplierName === sup.name).map(p => ({
        id: p.id,
        amount: p.amount,
        date: p.date,
        label: p.reference
      }));
      const supReturns = returns.filter(r => r.supplierName === sup.name).map(r => ({
        id: r.id,
        amount: r.amount,
        date: r.date,
        label: r.reference
      }));
      return {
        ...sup,
        debt: computeSupplierBalance(supInvoices, supPayments, supReturns)
      };
    });
  }, [globalSuppliers, globalSupplierInvoices, documents, returns]);
  `);
}

// Replace manual debt modification on return
idx = idx.replace(
  /const updatedSuppliers = suppliers\.map\(sup =>[\s\S]*?setGlobalSuppliers\(updatedSuppliers\);/,
  "// Removed manual debt update"
);

// Replace manual debt modification on payment
idx = idx.replace(
  /const updatedSuppliers = suppliers\.map\(sup =>[\s\S]*?setGlobalSuppliers\(updatedSuppliers\);/,
  "// Removed manual debt update"
);

// In handleNettingSubmit
idx = idx.replace(
  /setGlobalSuppliers\(suppliers\.map\(sup => sup\.id === s\.id \? \{ \.\.\.sup, debt: sup\.debt - amountNum \} : sup\)\);/,
  "// Removed manual debt update"
);

fs.writeFileSync('src/modules/Purchases/Suppliers/index.tsx', idx);
