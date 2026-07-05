const fs = require('fs');
const path = require('path');

const projectRoot = 'D:\\SuperPOS';
const exportDir = path.join(projectRoot, 'docs', 'CODEBASE_EXPORT');

// Clean and create export dir
if (fs.existsSync(exportDir)) {
    fs.rmSync(exportDir, { recursive: true, force: true });
}
fs.mkdirSync(exportDir, { recursive: true });

// Mappings
const groups = {
    '01-core-financial.md': ['src/core/financial'],
    '02-core-sync.md': ['src/core/sync', 'src/hooks/useRealtimeSync'],
    '03-store-shared.md': ['src/store', 'src/shared'],
    '04-sales-pos.md': ['src/modules/Sales/POS'],
    '05-customers.md': ['src/modules/Sales/Customers'],
    '06-inventory.md': ['src/modules/Inventory'],
    '07-reports.md': ['src/modules/Reports'],
    '08-suppliers.md': ['src/modules/Purchases'],
    '09-settings-returns.md': ['src/modules/Settings', 'src/modules/Returns'],
    '10-api-ai.md': ['src/api', 'src/ai'],
    '11-server.md': [
        'server/index.js', 'server/db.js', 'server/checkoutLogic.js',
        'server/idempotency.js', 'server/seed.js', 'server/routes'
    ],
    '12-app-shell.md': [
        'src/App', 'src/main', 'src/data/translations.ts',
        'electron-main.cjs', 'preload.js', 'package.json',
        'tsconfig', 'vite.config', 'tailwind.config', 'capacitor.config'
    ],
    '13-treasury-assets-loans-expenses.md': [
        'src/modules/Treasury', 'src/modules/Assets',
        'src/modules/Loans', 'src/modules/Expenses'
    ],
    '14-mobileapp.md': ['src/modules/MobileApp'],
    '15-core-foundation.md': [
        'src/core/auth', 'src/core/db', 'src/core/errors',
        'src/db', 'src/utils'
    ]
};

const exclusions = [
    'node_modules', 'dist', 'build', '.git', 'android', 'assets/binaries',
    'package-lock.json', '.sqlite', '-wal', '-shm', '.bak', 'knip_output.txt',
    'audit-stats.json', 'knip-after.txt', 'knip-baseline.txt', 'typecheck-baseline.txt',
    'CODEBASE_EXPORT', 'superpos-backup'
];

function isExcluded(filePath) {
    const relativePath = path.relative(projectRoot, filePath).replace(/\\/g, '/');
    for (const ex of exclusions) {
        // Exclude if path contains exclusion as a standalone directory/file
        if (relativePath.includes(ex)) return true;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.zip'].includes(ext)) return true;
    if (path.basename(filePath) === 'package-lock.json' || path.basename(filePath) === 'yarn.lock') return true;
    return false;
}

function getFilesRecursively(dir) {
    let results = [];
    if (!fs.existsSync(dir)) return results;
    
    const stat = fs.statSync(dir);
    if (stat.isFile()) {
        if (!isExcluded(dir)) results.push(dir);
        return results;
    }

    const list = fs.readdirSync(dir);
    for (const file of list) {
        const fullPath = path.join(dir, file);
        if (isExcluded(fullPath)) continue;
        const stat = fs.statSync(fullPath);
        if (stat && stat.isDirectory()) {
            results = results.concat(getFilesRecursively(fullPath));
        } else {
            results.push(fullPath);
        }
    }
    return results;
}

const fileToGroup = {};
const groupToFiles = {};
for (const key of Object.keys(groups)) {
    groupToFiles[key] = [];
}

for (const [group, paths] of Object.entries(groups)) {
    for (const p of paths) {
        const fullP = path.join(projectRoot, p);
        
        // Handle explicit prefixes in 12-app-shell (e.g. tsconfig, vite.config)
        if (group === '12-app-shell.md' && !p.endsWith('.ts') && !p.endsWith('.cjs') && !p.endsWith('.js') && !p.endsWith('.json')) {
            const dirPart = path.dirname(fullP);
            if (fs.existsSync(dirPart)) {
                const files = fs.readdirSync(dirPart);
                const prefix = path.basename(p);
                for (const file of files) {
                    if (file.startsWith(prefix)) {
                        const fp = path.join(dirPart, file);
                        if (!isExcluded(fp) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
                            if (!fileToGroup[fp]) {
                                groupToFiles[group].push(fp);
                                fileToGroup[fp] = group;
                            }
                        }
                    }
                }
            }
        } else {
             if (fs.existsSync(fullP)) {
                 if (fs.statSync(fullP).isDirectory()) {
                     const files = getFilesRecursively(fullP);
                     for (const f of files) {
                         if (!fileToGroup[f]) {
                             groupToFiles[group].push(f);
                             fileToGroup[f] = group;
                         }
                     }
                 } else {
                     if (!fileToGroup[fullP] && !isExcluded(fullP)) {
                         groupToFiles[group].push(fullP);
                         fileToGroup[fullP] = group;
                     }
                 }
             }
        }
    }
}

// Write the files out
const tableRows = [];

function buildTree(dir, prefix = '') {
    if (!fs.existsSync(dir)) return '';
    let res = '';
    const items = fs.readdirSync(dir).filter(i => !isExcluded(path.join(dir, i)));
    for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const isLast = (i === items.length - 1);
        const fullPath = path.join(dir, item);
        res += `${prefix}${isLast ? '└── ' : '├── '}${item}\n`;
        if (fs.statSync(fullPath).isDirectory()) {
            res += buildTree(fullPath, prefix + (isLast ? '    ' : '│   '));
        }
    }
    return res;
}
const tree = buildTree(projectRoot);

const lineCountsPerFile = {};
let totalExportedLines = 0;
const generatedFiles = [];

for (const [group, files] of Object.entries(groupToFiles)) {
    let content = '';
    let part = 1;
    let linesInPart = 0;
    
    // Sort files alphabetically for consistency
    files.sort();
    
    for (const f of files) {
        const relPath = path.relative(projectRoot, f).replace(/\\/g, '/');
        const text = fs.readFileSync(f, 'utf8');
        const lines = text.split('\n');
        const lineCount = lines.length;
        lineCountsPerFile[f] = lineCount;
        
        let ext = path.extname(f).replace('.', '') || 'text';
        if (ext === 'js' || ext === 'jsx' || ext === 'cjs') ext = 'javascript';
        if (ext === 'ts' || ext === 'tsx') ext = 'typescript';
        if (ext === 'json') ext = 'json';
        
        tableRows.push(`| ${relPath} | ${ext} | ${lineCount} | ${group.replace('.md', '')} |`);
        
        const fileContent = `\n\n===== FILE: ${relPath} (${lineCount} lines) =====\n\`\`\`${ext}\n${text}\n\`\`\`\n`;
        const newLines = fileContent.split('\n').length;
        
        if (linesInPart + newLines > 1500 && linesInPart > 0) {
            const outName = `${group.replace('.md', '')}-part${part}.md`;
            fs.writeFileSync(path.join(exportDir, outName), content);
            generatedFiles.push(outName);
            part++;
            content = '';
            linesInPart = 0;
        }
        
        content += fileContent;
        linesInPart += newLines;
        totalExportedLines += lineCount;
    }
    
    if (content.length > 0) {
        const outName = part > 1 ? `${group.replace('.md', '')}-part${part}.md` : group;
        fs.writeFileSync(path.join(exportDir, outName), content);
        generatedFiles.push(outName);
    }
}

// Generate INDEX.md
const indexContent = `# SuperPOS Codebase Export

## CHANGES SINCE LAST EXPORT
- new/modified files (src/core/financial/money.ts, money.test.ts, cartMath/checkoutMath/customerMath/ledgerBuilder + tests)
- src/modules/Sales/POS/index.tsx, CartPanel.tsx, HoldCartModal.tsx, posMoneyPrecision test
- src/modules/Returns/* + POS return-entry changes

## Export Files Created
${generatedFiles.sort().map(f => `- ${f}`).join('\n')}

## Repository Tree
\`\`\`
SuperPOS/
${tree}
\`\`\`

## File Table
| File Path | Language | Line Count | Module Group |
| --- | --- | --- | --- |
${tableRows.sort().join('\n')}
`;

fs.writeFileSync(path.join(exportDir, 'INDEX.md'), indexContent);
console.log("Export generated in docs/CODEBASE_EXPORT!");
