#!/usr/bin/env node

import { execFileSync, execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function log(msg) {
  process.stdout.write(`${msg}\n`);
}

function sweepTempTestDirs(maxAgeMs = 30 * 60 * 1000) {
  const tmpRoot = os.tmpdir();
  const now = Date.now();
  let removed = 0;
  try {
    for (const entry of fs.readdirSync(tmpRoot, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('superpos-test-')) continue;
      const fullPath = path.join(tmpRoot, entry.name);
      try {
        if (maxAgeMs > 0) {
          const stat = fs.statSync(fullPath);
          if (now - stat.mtimeMs < maxAgeMs) continue;
        }
        fs.rmSync(fullPath, { recursive: true, force: true });
        removed += 1;
      } catch {
        // ignore dirs still locked by another concurrent worker
      }
    }
  } catch {
    // non-fatal if tmpdir cannot be read
  }
  return removed;
}

// 1. Run repository guard first (guard-git push - unchanged behavior)
log('🛡️  [1/4] Checking git guard (guard-git push)...');
let gitStdin = '';
if (!process.stdin.isTTY) {
  try {
    gitStdin = fs.readFileSync(0, 'utf-8');
  } catch {
    gitStdin = '';
  }
}

try {
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'guard-git.mjs'), 'push'], {
    cwd: rootDir,
    input: gitStdin,
    stdio: ['pipe', 'inherit', 'inherit'],
  });
} catch (err) {
  process.exit(err.status ?? 1);
}

// Ensure JWT_SECRET is available for any test execution
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = crypto.randomBytes(32).toString('hex');
}

const isFullMode = process.env.PREPUSH_FULL === '1';

// 2. Identify target ref and changed files against origin/main
function getTargetRef() {
  try {
    execSync('git rev-parse --verify origin/main', { cwd: rootDir, stdio: 'ignore' });
    return 'origin/main';
  } catch {
    return 'main';
  }
}

const targetRef = process.env.PREPUSH_TARGET_REF || getTargetRef();

function getChangedFiles(ref) {
  const set = new Set();
  const commands = [
    `git diff --name-only ${ref}...HEAD`,
    `git diff --name-only ${ref}`,
    'git diff --name-only HEAD',
  ];
  for (const cmd of commands) {
    try {
      const out = execSync(cmd, { cwd: rootDir, encoding: 'utf-8' });
      for (const line of out.split('\n')) {
        const trimmed = line.trim();
        if (trimmed) set.add(trimmed.replace(/\\/g, '/'));
      }
    } catch {
      // ignore errors from specific diff ranges
    }
  }
  return Array.from(set);
}

const changedFiles = getChangedFiles(targetRef);

function requiresFullTestSuite(files) {
  for (const f of files) {
    if (f.startsWith('mobile/')) continue;
    const base = path.basename(f);
    if (base === 'package.json') return { required: true, file: f };
    if (base === 'package-lock.json') return { required: true, file: f };
    if (base.includes('vitest.config')) return { required: true, file: f };
    if (base.includes('vite.config')) return { required: true, file: f };
  }
  return { required: false };
}

const fullSuiteTrigger = isFullMode
  ? { required: true, file: 'PREPUSH_FULL=1' }
  : requiresFullTestSuite(changedFiles);

const isDocOrGovOnlyFile = f => f.startsWith('PROJECT_REFERENCE/') || f.endsWith('.md');
const hasDocOrGovChanges = changedFiles.some(isDocOrGovOnlyFile);
const coreCodeChangedFiles = changedFiles.filter(
  f => !f.startsWith('mobile/') && !isDocOrGovOnlyFile(f)
);
const hasServerChanges = changedFiles.some(f => f.startsWith('server/'));
const hasMobileChanges = changedFiles.some(f => f.startsWith('mobile/'));
const workerFlag =
  process.platform === 'win32'
    ? ' --maxWorkers=4 --testTimeout=45000 --hookTimeout=45000 --retry=1'
    : '';

log(`📋 [prepush] Target branch: ${targetRef}`);
log(`📋 [prepush] Changed files detected: ${changedFiles.length}`);

// 3. Typecheck with QUALITY_RATCHET_MODE=tsc (+ mobile typecheck when mobile/ changed)
log('\n🔍 [2/4] Running typecheck ratchet (QUALITY_RATCHET_MODE=tsc)...');
try {
  execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'typecheck-ratchet.mjs')], {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      QUALITY_RATCHET_MODE: 'tsc',
    },
  });
} catch (err) {
  console.error('\n❌ Typecheck failed.');
  process.exit(err.status ?? 1);
}

if (hasMobileChanges || isFullMode) {
  log('\n📱 [2b/4] Running mobile TypeScript check (npm run typecheck:mobile)...');
  try {
    execSync('npm run typecheck:mobile', {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
  } catch (err) {
    console.error('\n❌ Mobile typecheck failed.');
    process.exit(err.status ?? 1);
  }
}

// 4. Vitest execution
sweepTempTestDirs(30 * 60 * 1000);
const sharedTestUploadsDir = path.join(os.tmpdir(), 'superpos_test_uploads');
try {
  fs.rmSync(sharedTestUploadsDir, { recursive: true, force: true });
  fs.mkdirSync(sharedTestUploadsDir, { recursive: true });
} catch {
  // ignore if locked
}

log('\n🧪 [3/4] Running tests...');
if (fullSuiteTrigger.required) {
  log(`⚡ Running full test suite (triggered by ${fullSuiteTrigger.file})...`);
  try {
    execSync(`npx vitest run${workerFlag}`, {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
  } catch (err) {
    sweepTempTestDirs(0);
    console.error('\n❌ Full test suite failed.');
    process.exit(err.status ?? 1);
  }
} else if (coreCodeChangedFiles.length === 0) {
  if (hasDocOrGovChanges) {
    log('📄 Docs/governance-only changes detected: running targeted governance contracts...');
    try {
      execSync(
        `npx vitest run server/__tests__/bundle5HardeningAndHygiene.test.js scripts/__tests__/wave5GovernanceAndPackaging.test.ts${workerFlag}`,
        {
          cwd: rootDir,
          stdio: 'inherit',
          env: process.env,
        }
      );
    } catch (err) {
      sweepTempTestDirs(0);
      console.error('\n❌ Governance contract tests failed.');
      process.exit(err.status ?? 1);
    }
  } else {
    log('⏭️  Only mobile/ changes detected; skipping desktop/server Vitest.');
  }
} else {
  log(
    `⚡ Running affected tests: vitest run --changed ${targetRef} --passWithNoTests${workerFlag}...`
  );
  try {
    execSync(`npx vitest run --changed ${targetRef} --passWithNoTests${workerFlag}`, {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
  } catch (err) {
    sweepTempTestDirs(0);
    console.error('\n❌ Affected tests failed.');
    process.exit(err.status ?? 1);
  }
}
sweepTempTestDirs(0);

if (hasMobileChanges || isFullMode) {
  log(
    '\n📱 [3b/4] Mobile files modified: running mobile unit suite & audit gate (npm run test:mobile + scripts/mobile-audit-gate.mjs)...'
  );
  try {
    execSync('npm run test:mobile', {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
    execFileSync(process.execPath, [path.join(rootDir, 'scripts', 'mobile-audit-gate.mjs')], {
      cwd: rootDir,
      stdio: 'inherit',
      env: process.env,
    });
  } catch (err) {
    console.error('\n❌ Mobile tests or audit gate failed.');
    process.exit(err.status ?? 1);
  }
}

// 5. Server check if any file under server/ changed
if (hasServerChanges || isFullMode) {
  if (isFullMode || fullSuiteTrigger.required) {
    log('\n🖥️  [4/4] Full server gate: running server check (npm --prefix server run check)...');
    try {
      execSync('npm --prefix server run check', {
        cwd: rootDir,
        stdio: 'inherit',
        env: process.env,
      });
    } catch (err) {
      console.error('\n❌ Server check failed.');
      process.exit(err.status ?? 1);
    }
  } else {
    log(
      '\n🖥️  [4/4] Fast server gate (affected server tests already ran in [3/4]): syntax + security audit...'
    );
    try {
      execFileSync(process.execPath, ['--check', path.join(rootDir, 'server', 'index.js')], {
        cwd: rootDir,
        stdio: 'inherit',
        env: process.env,
      });
      execFileSync(process.execPath, [path.join(rootDir, 'server', 'scripts', 'audit-gate.js')], {
        cwd: rootDir,
        stdio: 'inherit',
        env: process.env,
      });
    } catch (err) {
      console.error('\n❌ Fast server syntax/audit gate failed.');
      process.exit(err.status ?? 1);
    }
  }
} else {
  log('\n⏭️  [4/4] No server/ changes detected; skipping server check.');
}

log('\n✨ Pre-push verification passed successfully!\n');
