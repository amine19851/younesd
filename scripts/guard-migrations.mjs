#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

// Historical frozen prefix pair that already ran on production DBs before this guard.
// New migrations MUST NEVER share any numeric prefix.
const LEGACY_DUPLICATE_PREFIXES = new Map([
  ['0040', ['0040_phase3_mobile_count_barcodes.sql', '0040_return_document_indexes.sql']],
]);

export function validateMigrationsDirectory(
  migrationsDir = path.join(rootDir, 'server', 'migrations')
) {
  if (!fs.existsSync(migrationsDir)) {
    return { ok: false, errors: [`Migrations directory missing: ${migrationsDir}`], files: [] };
  }

  const files = fs
    .readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  const errors = [];
  const byPrefix = new Map();

  for (const file of files) {
    const m = file.match(/^(\d{4})_([a-z0-9_]+)\.sql$/);
    if (!m) {
      errors.push(`Invalid migration filename (expected NNNN_snake_case.sql): ${file}`);
      continue;
    }
    const prefix = m[1];
    if (!byPrefix.has(prefix)) byPrefix.set(prefix, []);
    byPrefix.get(prefix).push(file);

    const content = fs.readFileSync(path.join(migrationsDir, file), 'utf8').trim();
    if (!content) {
      errors.push(`Migration file is empty: ${file}`);
    }
  }

  for (const [prefix, list] of byPrefix.entries()) {
    if (list.length > 1) {
      const legacyAllowed = LEGACY_DUPLICATE_PREFIXES.get(prefix);
      const isExactLegacyFreeze =
        legacyAllowed &&
        legacyAllowed.length === list.length &&
        legacyAllowed.every((name, idx) => name === list[idx]);

      if (!isExactLegacyFreeze) {
        errors.push(`Duplicate migration prefix ${prefix}: ${list.join(', ')}`);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    files,
  };
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const result = validateMigrationsDirectory();
  if (!result.ok) {
    console.error('❌ Migration naming/prefix guard failed:');
    for (const err of result.errors) {
      console.error(`   - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `✅ Migrations verified (${result.files.length} files, zero new duplicate prefixes).`
  );
}
