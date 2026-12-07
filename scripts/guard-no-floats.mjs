import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const migrationsDir = path.join(__dirname, '../server/migrations');
const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql'));

const MONEY_NAME_PATTERN = /(price|cost|amount|total|balance|debt|credit|paid|due)/i;
const QUANTITY_SAFE_PATTERN = /(quantity|qty|stock|weight|volume)/i;
// SQLite allows types like REAL, FLOAT, DOUBLE
const FLOAT_TYPE_PATTERN = /\b(REAL|FLOAT|DOUBLE)\b/i;

// Exclude historical files that we cannot change without breaking the hash chain
const EXCLUDED_FILES = [
  '0002_full_schema.sql',
  '0017_product_daily_sales.sql',
  '0020_document_items_shadow_ledger.sql',
  '0029_cents_not_null.sql',
];

let hasViolation = false;

for (const file of files) {
  if (EXCLUDED_FILES.includes(file)) continue;

  const filePath = path.join(migrationsDir, file);
  const content = fs.readFileSync(filePath, 'utf8');
  const lines = content.split('\n');

  lines.forEach((line, index) => {
    if (FLOAT_TYPE_PATTERN.test(line)) {
      // Very basic heuristic to extract column name before the type
      // Matches: `columnName REAL` or `"columnName" REAL`
      const tokens = line.trim().split(/\s+/);
      const typeIndex = tokens.findIndex(t => FLOAT_TYPE_PATTERN.test(t));

      if (typeIndex > 0) {
        let columnName = tokens[typeIndex - 1].replace(/["'`,]/g, '');

        // If it's a known safe quantity column, we allow it.
        // If it's a known money column, or we aren't sure but it's not quantity, we fail it.
        if (QUANTITY_SAFE_PATTERN.test(columnName)) {
          // It's safe!
          return;
        }

        if (MONEY_NAME_PATTERN.test(columnName) || !QUANTITY_SAFE_PATTERN.test(columnName)) {
          console.error(
            `❌ CRITICAL VIOLATION: Floating point column detected in ${file}:${index + 1}`
          );
          console.error(`   Line: ${line.trim()}`);
          console.error(
            `   Column "${columnName}" looks like it could be money, or is not explicitly a quantity. Use INTEGER (cents) instead.`
          );
          console.error(`   See AGENTS.md #Financial invariants`);
          hasViolation = true;
        }
      }
    }
  });
}

if (hasViolation) {
  process.exit(1);
} else {
  console.log('✅ Database Schema complies with integer-cents rule.');
}
