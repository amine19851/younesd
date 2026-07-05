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
    const impPath = getRelativeImport(filePath).replace(/\\/g, '/');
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
    }
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`Updated ${filePath}`);
  }
}

const batchB = [
  {
    file: 'src/modules/Sales/POS/index.tsx',
    reps: [
      { from: 'text += `🔹 ${item.name}: ${item.qty} x ${item.price} دج\\n`;', to: 'text += `🔹 ${item.name}: ${item.qty} x ${formatDZD(item.price)}\\n`;' },
      { from: 'text += `\\n*🧾 المجموع:* ${finalAmount} دج`;', to: 'text += `\\n*🧾 المجموع:* ${formatDZD(finalAmount)}`;' },
      { from: 'text += `\\n*🎁 الخصم:* ${cartLogic.globalDiscount} دج`;', to: 'text += `\\n*🎁 الخصم:* ${formatDZD(cartLogic.globalDiscount)}`;' }
    ]
  },
  {
    file: 'src/modules/Sales/Customers/index.tsx',
    reps: [
      { from: 'alert(`تم بنجاح تسجيل دفعة بقيمة ${amount.toLocaleString()} دج من الزبون ${customer.name} وتخفيض الدين.`);', to: 'alert(`تم بنجاح تسجيل دفعة بقيمة ${formatDZD(amount)} من الزبون ${customer.name} وتخفيض الدين.`);' }
    ]
  }
];

batchB.forEach(b => processFile(path.join(__dirname, b.file), b.reps));

