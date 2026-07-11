const fs = require('fs');
const path = require('path');

const excludedPatterns = [
    /(^|\/)node_modules(\/|$)/,
    /(^|\/)dist(\/|$)/,
    /(^|\/)build(\/|$)/,
    /(^|\/)coverage(\/|$)/,
    /(^|\/)server\/backups(\/|$)/,
    /(^|\/)\.git(\/|$)/,
    /(^|\/)android(\/|$)/,
    /(^|\/)assets\/binaries(\/|$)/,
    /package-lock\.json$/,
    /yarn\.lock$/,
    /(^|\/)CODEBASE_EXPORT(\/|$)/,
    /superpos-backup/
];

const forbiddenPatterns = [
    /\.sqlite$/,
    /\.sqlite-wal$/,
    /\.sqlite-shm$/,
    /\.db$/,
    /\.db-wal$/,
    /\.db-shm$/,
    /(^|\/)\.env$/,
    /(^|\/)\.env\.[^/]+$/,
    /(^|\/)[^/]+\.env$/
];

function normalizePath(p) {
    return p.replaceAll('\\', '/');
}

function isExcluded(filePath) {
    const normalized = normalizePath(filePath);
    for (const ex of excludedPatterns) {
        if (ex.test(normalized)) return true;
    }
    const ext = path.extname(filePath).toLowerCase();
    if (['.png', '.jpg', '.jpeg', '.gif', '.svg', '.ico', '.zip', '.bak'].includes(ext)) return true;
    if (['knip_output.txt', 'audit-stats.json', 'knip-after.txt', 'knip-baseline.txt', 'typecheck-baseline.txt'].includes(path.basename(filePath))) return true;
    return false;
}

function isForbidden(filePath) {
    const filename = path.basename(filePath);
    if (filename === '.env.example' || filename === '.env.sample') {
        return false;
    }
    const normalized = normalizePath(filePath);
    for (const p of forbiddenPatterns) {
        if (p.test(normalized)) return true;
    }
    return false;
}

function getFilesRecursively(dir, projectRoot) {
    let results = [];
    if (!fs.existsSync(dir)) return results;
    
    const stat = fs.statSync(dir);
    if (stat.isFile()) {
        const relPath = normalizePath(path.relative(projectRoot, dir));
        if (!isExcluded(relPath)) results.push(dir);
        return results;
    }

    const list = fs.readdirSync(dir);
    for (const file of list) {
        const fullPath = path.join(dir, file);
        const relPath = normalizePath(path.relative(projectRoot, fullPath));
        if (isExcluded(relPath)) continue;
        const s = fs.statSync(fullPath);
        if (s?.isDirectory()) {
            results = results.concat(getFilesRecursively(fullPath, projectRoot));
        } else {
            results.push(fullPath);
        }
    }
    return results;
}

function processAppShellGroup(group, p, projectRoot, fileToGroup, groupToFiles) {
    const fullP = path.join(projectRoot, p);
    const dirPart = path.dirname(fullP);
    if (fs.existsSync(dirPart) && fs.statSync(dirPart).isDirectory()) {
        const files = fs.readdirSync(dirPart);
        const prefix = path.basename(p);
        for (const file of files) {
            if (file.startsWith(prefix)) {
                const fp = path.join(dirPart, file);
                const relPath = normalizePath(path.relative(projectRoot, fp));
                if (!isExcluded(relPath) && fs.existsSync(fp) && fs.statSync(fp).isFile()) {
                    if (!fileToGroup[fp]) {
                        groupToFiles[group].push(fp);
                        fileToGroup[fp] = group;
                    }
                }
            }
        }
    }
}

function processStandardGroup(group, fullP, projectRoot, fileToGroup, groupToFiles) {
    if (fs.existsSync(fullP)) {
        if (fs.statSync(fullP).isDirectory()) {
            const files = getFilesRecursively(fullP, projectRoot);
            for (const f of files) {
                if (!fileToGroup[f]) {
                    groupToFiles[group].push(f);
                    fileToGroup[f] = group;
                }
            }
        } else {
            const relPath = normalizePath(path.relative(projectRoot, fullP));
            if (!fileToGroup[fullP] && !isExcluded(relPath)) {
                groupToFiles[group].push(fullP);
                fileToGroup[fullP] = group;
            }
        }
    }
}

function collectFiles(groups, fileToGroup, groupToFiles, projectRoot) {
    for (const [group, paths] of Object.entries(groups)) {
        for (const p of paths) {
            if (group === '12-app-shell.md' && !p.endsWith('.ts') && !p.endsWith('.cjs') && !p.endsWith('.js') && !p.endsWith('.json')) {
                processAppShellGroup(group, p, projectRoot, fileToGroup, groupToFiles);
            } else {
                const fullP = path.join(projectRoot, p);
                processStandardGroup(group, fullP, projectRoot, fileToGroup, groupToFiles);
            }
        }
    }
}

function validateForbiddenFiles(groupToFiles, projectRoot) {
    let forbiddenFilesFound = [];
    const exportedFilesRelative = [];
    
    for (const files of Object.values(groupToFiles)) {
        for (const f of files) {
            const relPath = normalizePath(path.relative(projectRoot, f));
            exportedFilesRelative.push(relPath);
            if (isForbidden(relPath)) {
                forbiddenFilesFound.push(relPath);
            }
        }
    }
    return { forbiddenFilesFound, exportedFilesRelative };
}

function buildTree(dir, projectRoot, prefix = '') {
    if (!fs.existsSync(dir)) return '';
    let res = '';
    const items = fs.readdirSync(dir);
    const validItems = items.filter(i => {
        const relPath = normalizePath(path.relative(projectRoot, path.join(dir, i)));
        return !isExcluded(relPath);
    });
    
    const sortedItems = [...validItems];
    sortedItems.sort((a, b) => a.localeCompare(b));

    for (let i = 0; i < sortedItems.length; i++) {
        const item = sortedItems[i];
        const isLast = (i === sortedItems.length - 1);
        const fullPath = path.join(dir, item);
        res += `${prefix}${isLast ? '└── ' : '├── '}${item}\n`;
        if (fs.statSync(fullPath).isDirectory()) {
            res += buildTree(fullPath, projectRoot, prefix + (isLast ? '    ' : '│   '));
        }
    }
    return res;
}

function writeExportedFiles(groupToFiles, projectRoot, exportDir) {
    const tableRows = [];
    const generatedFiles = [];
    
    for (const [group, files] of Object.entries(groupToFiles)) {
        let content = '';
        let part = 1;
        let linesInPart = 0;
        
        const sortedFiles = [...files];
        sortedFiles.sort((a, b) => a.localeCompare(b));
        
        for (const f of sortedFiles) {
            const relPath = normalizePath(path.relative(projectRoot, f));
            const text = fs.readFileSync(f, 'utf8');
            const lineCount = text.split('\n').length;
            
            let ext = path.extname(f).replaceAll('.', '') || 'text';
            if (ext === 'js' || ext === 'jsx' || ext === 'cjs') ext = 'javascript';
            if (ext === 'ts' || ext === 'tsx') ext = 'typescript';
            if (ext === 'json') ext = 'json';
            
            tableRows.push(`| ${relPath} | ${ext} | ${lineCount} | ${group.replaceAll('.md', '')} |`);
            
            const fileContent = `\n\n===== FILE: ${relPath} (${lineCount} lines) =====\n\`\`\`${ext}\n${text}\n\`\`\`\n`;
            const newLines = fileContent.split('\n').length;
            
            if (linesInPart + newLines > 1500 && linesInPart > 0) {
                const outName = `${group.replaceAll('.md', '')}-part${part}.md`;
                fs.writeFileSync(path.join(exportDir, outName), content);
                generatedFiles.push(outName);
                part++;
                content = '';
                linesInPart = 0;
            }
            
            content += fileContent;
            linesInPart += newLines;
        }
        
        if (content.length > 0) {
            const outName = part > 1 ? `${group.replaceAll('.md', '')}-part${part}.md` : group;
            fs.writeFileSync(path.join(exportDir, outName), content);
            generatedFiles.push(outName);
        }
    }
    return { tableRows, generatedFiles };
}

function runExport(options = {}) {
    const projectRoot = options.projectRoot || path.resolve(__dirname);
    const exportDir = options.exportDir || path.join(projectRoot, 'docs', 'CODEBASE_EXPORT');
    
    const groups = options.groups || {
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

    const fileToGroup = {};
    const groupToFiles = {};
    for (const key of Object.keys(groups)) {
        groupToFiles[key] = [];
    }

    // Phase 1: Collect files
    collectFiles(groups, fileToGroup, groupToFiles, projectRoot);

    // Phase 2: Validate for forbidden files
    const { forbiddenFilesFound, exportedFilesRelative } = validateForbiddenFiles(groupToFiles, projectRoot);

    // Fail early if forbidden files are found
    if (forbiddenFilesFound.length > 0) {
        const report = {
            status: 'failed',
            message: 'Export failed due to forbidden sensitive files detected.',
            exportedFiles: [],
            excludedPatternsChecked: excludedPatterns.map(p => p.toString()),
            forbiddenPatternsChecked: forbiddenPatterns.map(p => p.toString()),
            forbiddenFilesFound: forbiddenFilesFound,
            redactionSummary: 'Failed validation. No files exported.'
        };
        throw new Error(JSON.stringify(report, null, 2));
    }

    // Phase 3: Prepare export dir
    if (fs.existsSync(exportDir)) {
        fs.rmSync(exportDir, { recursive: true, force: true });
    }
    fs.mkdirSync(exportDir, { recursive: true });

    // Build repository tree string
    const tree = buildTree(projectRoot, projectRoot);

    // Write files
    const { tableRows, generatedFiles } = writeExportedFiles(groupToFiles, projectRoot, exportDir);

    // Generate validation report
    const sortedExportedFiles = [...exportedFilesRelative];
    sortedExportedFiles.sort((a, b) => a.localeCompare(b));

    const validationReport = {
        status: 'success',
        message: 'Export completed successfully.',
        exportedFiles: sortedExportedFiles,
        excludedPatternsChecked: excludedPatterns.map(p => p.toString()),
        forbiddenPatternsChecked: forbiddenPatterns.map(p => p.toString()),
        forbiddenFilesFound: [],
        redactionSummary: 'All files passed forbidden-pattern checks.'
    };
    fs.writeFileSync(path.join(exportDir, 'export_validation_report.json'), JSON.stringify(validationReport, null, 2));
    generatedFiles.push('export_validation_report.json');

    // Generate INDEX.md
    const sortedGeneratedFiles = [...generatedFiles];
    sortedGeneratedFiles.sort((a, b) => a.localeCompare(b));
    
    const sortedTableRows = [...tableRows];
    sortedTableRows.sort((a, b) => a.localeCompare(b));

    const indexContent = `# SuperPOS Codebase Export

## Validation Report
Status: **SUCCESS**
Forbidden files checked and safely excluded/rejected. See \`export_validation_report.json\` for details.

## CHANGES SINCE LAST EXPORT
- new/modified files (src/core/financial/money.ts, money.test.ts, cartMath/checkoutMath/customerMath/ledgerBuilder + tests)
- src/modules/Sales/POS/index.tsx, CartPanel.tsx, HoldCartModal.tsx, posMoneyPrecision test
- src/modules/Returns/* + POS return-entry changes

## Export Files Created
${sortedGeneratedFiles.map(f => `- ${f}`).join('\n')}

## Repository Tree
\`\`\`
SuperPOS/
${tree}
\`\`\`

## File Table
| File Path | Language | Line Count | Module Group |
| --- | --- | --- | --- |
${sortedTableRows.join('\n')}
`;

    fs.writeFileSync(path.join(exportDir, 'INDEX.md'), indexContent);
    return validationReport;
}

// CLI Execution
if (require.main === module) {
    try {
        const report = runExport({
            projectRoot: __dirname,
            exportDir: path.join(__dirname, 'docs', 'CODEBASE_EXPORT')
        });
        console.log("Export generated in docs/CODEBASE_EXPORT!");
        console.log("Validation passed:", report.status);
    } catch (err) {
        let report;
        try {
            report = JSON.parse(err.message);
        } catch(e) {
            // Not a JSON error, normal error
            console.error("FATAL ERROR during export:", err, e.message);
            process.exit(1);
        }
        console.error("\n[SECURITY FAIL] Export aborted. Forbidden files detected in the export selection.");
        console.error("Forbidden files found:", report.forbiddenFilesFound);
        console.error("\nPlease review and adjust the export mapping. Forbidden files cannot be exported.");
        process.exit(1);
    }
}

module.exports = {
    runExport,
    isExcluded,
    isForbidden,
    excludedPatterns,
    forbiddenPatterns
};
