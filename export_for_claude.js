const fs = require('fs');
const path = require('path');

const IGNORED_DIRS = ['node_modules', 'dist', 'build', 'coverage', '.git', '.temp', 'public'];
const IGNORED_EXTS = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.ico',
  '.sqlite',
  '.db',
  '.pdf',
  '.lock',
  '.log',
];
const IGNORED_FILES = [
  'package-lock.json',
  'lint-results.json',
  'lint-clean.json',
  'audit-stats.json',
];
const INCLUDED_ROOT_FILES = [
  'AGENTS.md',
  'package.json',
  'vite.config.ts',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'eslint.config.js',
  'quality-baseline.json',
];
const INCLUDED_DIRS = ['src', 'server', 'scripts', 'PROJECT_REFERENCE'];

function shouldIgnore(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const base = path.basename(filePath);
  if (IGNORED_EXTS.includes(ext) || IGNORED_FILES.includes(base)) return true;
  return false;
}

function traverseDir(dir, fileList = []) {
  if (!fs.existsSync(dir)) return fileList;
  const files = fs.readdirSync(dir);
  for (const file of files) {
    const filePath = path.join(dir, file);
    if (fs.statSync(filePath).isDirectory()) {
      if (!IGNORED_DIRS.includes(file)) {
        traverseDir(filePath, fileList);
      }
    } else {
      if (!shouldIgnore(filePath)) {
        fileList.push(filePath);
      }
    }
  }
  return fileList;
}

let allFiles = [];
for (const dir of INCLUDED_DIRS) {
  allFiles = traverseDir(path.join(__dirname, dir), allFiles);
}
for (const file of INCLUDED_ROOT_FILES) {
  const filePath = path.join(__dirname, file);
  if (fs.existsSync(filePath) && !shouldIgnore(filePath)) {
    allFiles.push(filePath);
  }
}

let output = '# SuperPOS Project Export for Claude\n\n';

const summaryPath =
  'C:/Users/amine/.gemini/antigravity/brain/ef76a4e2-1127-4279-b41a-f3b4c0893b67/walkthrough.md';
if (fs.existsSync(summaryPath)) {
  output += '# Summary of Recent Accomplishments\n\n';
  output += fs.readFileSync(summaryPath, 'utf8') + '\n\n';
}

for (const filePath of allFiles) {
  const relativePath = path.relative(__dirname, filePath).replace(/\\/g, '/');
  output += `## File: ${relativePath}\n`;
  output += '```' + (path.extname(filePath).substring(1) || 'text') + '\n';
  output += fs.readFileSync(filePath, 'utf8') + '\n';
  output += '```\n\n';
}

fs.writeFileSync(path.join(__dirname, 'SuperPOS_Claude_Export.md'), output);
console.log('Export created: SuperPOS_Claude_Export.md');
