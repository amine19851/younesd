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

const batchC = [
  {
    file: 'src/components/Dashboard.tsx',
    reps: [
      { from: 'formatter={(value: any) => [`${Number(value).toLocaleString()} دج`, \'\']}', to: 'formatter={(value: any) => [formatDZD(Number(value)), \'\']}' },
      // Might have DA if they changed it
      { from: 'formatter={(value: any) => [`${Number(value).toLocaleString()} DA`, \'\']}', to: 'formatter={(value: any) => [formatDZD(Number(value)), \'\']}' }
    ]
  },
  {
    file: 'src/modules/Sales/Customers/components/CustomerProfile.tsx',
    reps: [
      { from: 'tickFormatter={(val) => !hideNumbers ? val.toLocaleString() : \'•••\'}', to: 'tickFormatter={(val) => !hideNumbers ? formatDZD(val) : \'•••\'}' }
    ]
  }
];

batchC.forEach(b => processFile(path.join(__dirname, b.file), b.reps));

