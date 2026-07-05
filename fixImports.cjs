const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, 'src');

function getRelativeImport(filePath) {
  const rel = path.relative(path.dirname(filePath), path.join(srcDir, 'shared', 'utils', 'format'));
  return rel.startsWith('.') ? rel : `./${rel}`;
}

const batchA = [
  'src/components/Dashboard.tsx',
  'src/components/CustomerDisplay.tsx',
  'src/ai/agents/RestockAgent.ts',
  'src/ai/agents/AssistantAgent.ts',
  'src/modules/Expenses/index.tsx',
  'src/modules/Treasury/index.tsx',
  'src/modules/Assets/index.tsx',
  'src/modules/Loans/index.tsx',
  'src/modules/Sales/Customers/components/DebtKPICards.tsx',
  'src/modules/Sales/POS/components/CartPanel.tsx',
  'src/modules/Sales/POS/components/CustomerSelectModal.tsx',
  'src/modules/Sales/POS/components/HoldCartModal.tsx',
  'src/modules/Inventory/index.tsx',
  'src/modules/Purchases/Suppliers/OCRInvoicesTab.tsx',
  'src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx',
  'src/modules/Purchases/Suppliers/SupplierGrid.tsx',
  'src/modules/Purchases/Suppliers/SupplierKPIs.tsx',
  'src/modules/Purchases/Suppliers/SupplierKPIStrip.tsx',
  'src/modules/Purchases/Suppliers/SupplierSmartTable.tsx',
  'src/modules/Reports/views/OverviewDashboard.tsx'
];

for (const p of batchA) {
  const filePath = path.join(__dirname, p);
  if (!fs.existsSync(filePath)) continue;
  let content = fs.readFileSync(filePath, 'utf8');
  const impPath = getRelativeImport(filePath).replace(/\\/g, '/');

  let changed = false;
  
  if (!content.includes("from '" + impPath + "'") && !content.match(/import\s*\{[^}]*formatDZD[^}]*\}\s*from/)) {
    const importStatement = `import { formatDZD } from '${impPath}';\n`;
    const importRegex = /^import\s+.*?from\s+['"].*?['"];?\r?\n/gm;
    let lastMatch = null;
    let match;
    while ((match = importRegex.exec(content)) !== null) {
      lastMatch = match;
    }
    if (lastMatch) {
      const idx = lastMatch.index + lastMatch[0].length;
      content = content.slice(0, idx) + importStatement + content.slice(idx);
    } else {
      content = importStatement + content;
    }
    changed = true;
  }
  
  // CartPanel.tsx special case
  if (p.includes('CartPanel.tsx')) {
    if (content.includes('formatDZDPlain') && !content.includes('formatDZDPlain,')) {
      content = content.replace(/import\s*\{\s*formatDZD\s*\}\s*from\s*(['"].*?['"])/, 'import { formatDZD, formatDZDPlain } from $1');
      changed = true;
    }
  }

  if (changed) {
    fs.writeFileSync(filePath, content, 'utf8');
    console.log('Added import to', p);
  }
}
