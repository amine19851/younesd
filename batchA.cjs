const fs = require('fs');
const path = require('path');

const srcDir = path.join(__dirname, 'src');

function getRelativeImport(filePath) {
  const rel = path.relative(path.dirname(filePath), path.join(srcDir, 'shared', 'utils', 'format'));
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function processFile(filePath, replacements) {
  if (!fs.existsSync(filePath)) {
    console.log(`File not found: ${filePath}`);
    return;
  }
  let content = fs.readFileSync(filePath, 'utf8');
  let changed = false;
  
  for (const rep of replacements) {
    if (content.includes(rep.from)) {
      content = content.replace(rep.from, rep.to);
      changed = true;
    } else {
      console.log(`Could not find snippet in ${filePath}:\n  ${rep.from.trim()}`);
    }
  }

  if (changed) {
    // add import if missing
    if (!content.includes('formatDZD')) {
      const impPath = getRelativeImport(filePath).replace(/\\/g, '/');
      const importStatement = `import { formatDZD } from '${impPath}';\n`;
      // find last import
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
    } else {
       // if it already has formatDZD but we need formatDZDPlain
       if (content.includes('formatDZDPlain') && !content.includes('import { formatDZD, formatDZDPlain }')) {
         // This is a naive check but works for our script where we manually replace import { formatDZD }
         content = content.replace(/import\s*\{\s*formatDZD\s*\}\s*from\s*(['"].*?['"])/, 'import { formatDZD, formatDZDPlain } from $1');
       }
    }
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`Updated ${filePath}`);
  }
}

const batchA = [
  {
    file: 'src/components/Dashboard.tsx',
    reps: [
      { from: '${insights.totalRevenue.toLocaleString()} دج', to: '${formatDZD(insights.totalRevenue)}' },
      { from: '${insights.totalRevenue.toLocaleString()} DA', to: '${formatDZD(insights.totalRevenue)}' },
      { from: '{todaySales.toLocaleString()} <span className="text-sm font-bold text-slate-400">دج</span>', to: '{formatDZD(todaySales)}' },
      { from: '{todayProfit.toLocaleString()} <span className="text-[10px] font-bold text-slate-400">دج</span>', to: '{formatDZD(todayProfit)}' },
      { from: '{totalDebt.toLocaleString(\'fr-DZ\')} دج', to: '{formatDZD(totalDebt)}' },
      { from: '{c.currentDebt.toLocaleString(\'fr-DZ\')} دج', to: '{formatDZD(c.currentDebt)}' },
    ]
  },
  {
    file: 'src/components/CustomerDisplay.tsx',
    reps: [
      { from: '{item.price.toLocaleString(\'fr-FR\', { minimumFractionDigits: 2 })} د.ج', to: '{formatDZD(item.price)}' },
      { from: '{(item.price * item.qty).toLocaleString(\'fr-FR\', { minimumFractionDigits: 2 })}', to: '{formatDZD(item.price * item.qty)}' },
      { from: '{discount.toLocaleString(\'fr-FR\', { minimumFractionDigits: 2 })} د.ج', to: '{formatDZD(discount)}' },
      { from: '{total.toLocaleString(\'fr-FR\', { minimumFractionDigits: 2 })}', to: '{formatDZD(total)}' }
    ]
  },
  {
    file: 'src/ai/agents/RestockAgent.ts',
    reps: [
      { from: '${totalOrderCost.toLocaleString(\'fr-DZ\')} دج', to: '${formatDZD(totalOrderCost)}' },
      { from: '${item.estimatedCost.toLocaleString(\'fr-DZ\')} دج', to: '${formatDZD(item.estimatedCost)}' }
    ]
  },
  {
    file: 'src/ai/agents/AssistantAgent.ts',
    reps: [
      { from: '${context.todaySales.toLocaleString()} دج', to: '${formatDZD(context.todaySales)}' },
      { from: '${context.totalDebt.toLocaleString()} دج', to: '${formatDZD(context.totalDebt)}' }
    ]
  },
  {
    file: 'src/modules/Expenses/index.tsx',
    reps: [
      { from: '{totalExpenses.toLocaleString()} د.ج', to: '{formatDZD(totalExpenses)}' },
      { from: '{exp.amount.toLocaleString()}', to: '{formatDZD(exp.amount)}' },
      { from: 'tpl.amount.toLocaleString() + \' د.ج\'', to: 'formatDZD(tpl.amount)' }
    ]
  },
  {
    file: 'src/modules/Treasury/index.tsx',
    reps: [
      { from: '{cashBalance.toLocaleString()} <span className="text-base text-slate-400">د.ج</span>', to: '{formatDZD(cashBalance)}' },
      { from: '{bankBalance.toLocaleString()} <span className="text-base text-slate-400">د.ج</span>', to: '{formatDZD(bankBalance)}' },
      { from: '{doc.amount.toLocaleString()} د.ج', to: '{formatDZD(doc.amount)}' }
    ]
  },
  {
    file: 'src/modules/Assets/index.tsx',
    reps: [
      { from: '${Math.round(totalDepreciationAmount).toLocaleString()} د.ج', to: '${formatDZD(totalDepreciationAmount)}' },
      { from: '{totalAssetsValue.toLocaleString()} د.ج', to: '{formatDZD(totalAssetsValue)}' },
      { from: '{(Math.round(totalDepreciation)).toLocaleString()} د.ج', to: '{formatDZD(totalDepreciation)}' },
      { from: '{(Math.round(netBookValue)).toLocaleString()} د.ج', to: '{formatDZD(netBookValue)}' },
      { from: '{asset.purchaseValue.toLocaleString()}', to: '{formatDZD(asset.purchaseValue)}' },
      { from: '{Math.round(asset.accumulatedDepreciation).toLocaleString()}', to: '{formatDZD(asset.accumulatedDepreciation)}' },
      { from: '{Math.round(bookVal).toLocaleString()}', to: '{formatDZD(bookVal)}' }
    ]
  },
  {
    file: 'src/modules/Loans/index.tsx',
    reps: [
      { from: '{totalIssued.toLocaleString()} د.ج', to: '{formatDZD(totalIssued)}' },
      { from: '{totalPaid.toLocaleString()} د.ج', to: '{formatDZD(totalPaid)}' },
      { from: '{totalOutstanding.toLocaleString()} د.ج', to: '{formatDZD(totalOutstanding)}' },
      { from: '{loan.totalAmount.toLocaleString()}', to: '{formatDZD(loan.totalAmount)}' },
      { from: '{loan.paidAmount.toLocaleString()}', to: '{formatDZD(loan.paidAmount)}' },
      { from: '{remaining.toLocaleString()}', to: '{formatDZD(remaining)}' },
      { from: '{(selectedLoan.totalAmount - selectedLoan.paidAmount).toLocaleString()} د.ج', to: '{formatDZD(selectedLoan.totalAmount - selectedLoan.paidAmount)}' }
    ]
  },
  {
    file: 'src/modules/Sales/Customers/components/DebtKPICards.tsx',
    reps: [
      { from: '${stats.totalReceivables.toLocaleString()} د.ج', to: '${formatDZD(stats.totalReceivables)}' }
    ]
  },
  {
    file: 'src/modules/Sales/POS/components/CartPanel.tsx',
    reps: [
      { from: '{globalDiscount > 0 ? `خصم: ${globalDiscount.toFixed(0)}` : \'خصم\'}', to: '{globalDiscount > 0 ? `خصم: ${formatDZD(globalDiscount)}` : \'خصم\'}' },
      { from: 'خصم -{globalDiscount.toFixed(0)}', to: 'خصم -{formatDZDPlain(globalDiscount)}' }
    ]
  },
  {
    file: 'src/modules/Sales/POS/components/CustomerSelectModal.tsx',
    reps: [
      { from: '{limit > 0 ? availableCredit.toLocaleString() : \'غير محدد\'}', to: '{limit > 0 ? formatDZD(availableCredit) : \'غير محدد\'}' }
    ]
  },
  {
    file: 'src/modules/Sales/POS/components/HoldCartModal.tsx',
    reps: [
      { from: '{total.toFixed(2)} DZD', to: '{formatDZD(total)}' }
    ]
  },
  {
    file: 'src/modules/Inventory/index.tsx',
    reps: [
      { from: '{stats.totalValuation.toLocaleString(\'en-US\')} دج', to: '{formatDZD(stats.totalValuation)}' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/OCRInvoicesTab.tsx',
    reps: [
      { from: 'totalAmount.toLocaleString() + \' دج\'', to: 'formatDZD(totalAmount)' },
      { from: '+{totalAmount.toLocaleString()} دج', to: '+{formatDZD(totalAmount)}' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/PurchaseOrdersTab.tsx',
    reps: [
      { from: '{po.totalAmount.toLocaleString()} دج', to: '{formatDZD(po.totalAmount)}' },
      { from: '${po.totalAmount.toLocaleString()} دج', to: '${formatDZD(po.totalAmount)}' },
      { from: '{item.unitPrice} دج', to: '{formatDZD(item.unitPrice)}' },
      { from: '{(item.qty * item.unitPrice).toLocaleString()} دج', to: '{formatDZD(item.qty * item.unitPrice)}' },
      { from: '{newPoItems.reduce((sum, item) => sum + (item.qty * item.unitPrice), 0).toLocaleString()} دج', to: '{formatDZD(newPoItems.reduce((sum, item) => sum + (item.qty * item.unitPrice), 0))}' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/SupplierGrid.tsx',
    reps: [
      { from: '${sup.outstandingBalance} دج', to: '${formatDZD(sup.outstandingBalance)}' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/SupplierKPIs.tsx',
    reps: [
      { from: '${metrics.totalDebt.toLocaleString()} دج', to: '${formatDZD(metrics.totalDebt)}' },
      { from: '${metrics.overdue.toLocaleString()} دج', to: '${formatDZD(metrics.overdue)}' },
      { from: '${metrics.monthlySpend.toLocaleString()} دج', to: '${formatDZD(metrics.monthlySpend)}' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/SupplierKPIStrip.tsx',
    reps: [
      { from: 'totalDebt.toLocaleString(\'ar-DZ\') + \' دج\'', to: 'formatDZD(totalDebt)' },
      { from: 'monthlySpend.toLocaleString(\'ar-DZ\') + \' دج\'', to: 'formatDZD(monthlySpend)' }
    ]
  },
  {
    file: 'src/modules/Purchases/Suppliers/SupplierSmartTable.tsx',
    reps: [
      { from: 'balance.toLocaleString(\'ar-DZ\') + \' دج\'', to: 'formatDZD(balance)' }
    ]
  },
  {
    file: 'src/modules/Reports/views/OverviewDashboard.tsx',
    reps: [
      { from: '{p.revenue.toFixed(2)}', to: '{formatDZD(p.revenue)}' }
    ]
  }
];

batchA.forEach(b => processFile(path.join(__dirname, b.file), b.reps));

