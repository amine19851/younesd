import { execSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

const BASELINE_FILE = 'quality-baseline.json';

function unmeasurable(reason, detail) {
  console.log(`RATCHET_UNMEASURABLE: ${reason}`);
  if (detail) console.log(detail);
  process.exit(1);
}

let baselineFull;
try {
  baselineFull = JSON.parse(readFileSync(BASELINE_FILE, 'utf-8'));
} catch (e) {
  unmeasurable(`cannot read or parse ${BASELINE_FILE}`, e && e.message ? e.message : String(e));
}

const baselineTsc = baselineFull.tscErrors;

if (!Number.isInteger(baselineTsc) || baselineTsc < 0) {
  unmeasurable(
    `${BASELINE_FILE} has no valid integer "tscErrors" field (got: ${JSON.stringify(baselineTsc)})`
  );
}

const summaryExists = existsSync('coverage/coverage-summary.json');
const mode = process.env.QUALITY_RATCHET_MODE || (summaryExists ? 'full' : 'tsc');
console.log(`RATCHET_MODE=${mode}`);

if (process.env.QUALITY_RATCHET_MODE === 'full' && !summaryExists) {
  unmeasurable(
    'QUALITY_RATCHET_MODE explicitly full but coverage/coverage-summary.json is missing'
  );
}

if (mode === 'full' || (baselineFull.schemaVersion === 2 && mode === 'full')) {
  const reqFields = ['testFiles', 'tests', 'coverage'];
  for (const f of reqFields) {
    if (baselineFull[f] === undefined) unmeasurable(`Missing required field in baseline: ${f}`);
  }
  const covFields = ['lines', 'statements', 'functions', 'branches'];
  for (const f of covFields) {
    if (baselineFull.coverage[f] === undefined)
      unmeasurable(`Missing required field in baseline.coverage: ${f}`);
  }
}

let output = '';
let failed = false;
try {
  output = execSync('npx tsc -b --force', {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
    maxBuffer: 10 * 1024 * 1024,
  });
} catch (e) {
  failed = true;
  output = (e.stdout || '') + '\n' + (e.stderr || '');
}

const lines = output.split('\n');
const errorLines = lines.filter(line => line.includes(': error TS'));
const n = errorLines.length;

if (failed && n === 0) {
  unmeasurable('tsc failed without emitting any ": error TS" line', lines.slice(0, 40).join('\n'));
}

if (!failed && n > 0) {
  console.log('RATCHET_INCONSISTENT: tsc exited 0 while error lines were counted');
  process.exit(1);
}

let exitCode = 0;

if (n > baselineTsc) {
  console.log(`RATCHET_REGRESSION: ${n} > ${baselineTsc}`);
  console.log('--- TSC OFFENDING LINES (up to 20) ---');
  console.log(errorLines.slice(0, 20).join('\n'));
  console.log('--------------------------------------');
  exitCode = 1;
} else if (n < baselineTsc) {
  console.log(`RATCHET_TIGHTEN_REQUIRED: update ${BASELINE_FILE} to ${n}`);
  exitCode = 1;
}

let testFiles = 'NOT_CHECKED';
let testsPassed = 'NOT_CHECKED';
let covLines = 'NOT_CHECKED';
let covStmts = 'NOT_CHECKED';
let covFuncs = 'NOT_CHECKED';
let covBranches = 'NOT_CHECKED';

if (mode === 'full') {
  // Read test counts
  if (!existsSync('coverage/vitest-report.json')) {
    unmeasurable('coverage/vitest-report.json missing');
  }
  let vitestReport;
  try {
    vitestReport = JSON.parse(readFileSync('coverage/vitest-report.json', 'utf-8'));
  } catch (e) {
    unmeasurable('cannot parse coverage/vitest-report.json');
  }

  testsPassed = vitestReport.numPassedTests;
  testFiles = Array.isArray(vitestReport.testResults) ? vitestReport.testResults.length : null;

  if (!Number.isInteger(testsPassed) || !Number.isInteger(testFiles)) {
    unmeasurable('vitest-report.json missing valid numPassedTests or testResults array');
  }

  if (testFiles !== baselineFull.testFiles) {
    if (testFiles > baselineFull.testFiles) {
      console.log(`RATCHET_TIGHTEN_REQUIRED: testFiles ${testFiles} > ${baselineFull.testFiles}`);
      exitCode = 1;
    } else {
      console.log(`RATCHET_REGRESSION: testFiles ${testFiles} < ${baselineFull.testFiles}`);
      exitCode = 1;
    }
  }

  if (testsPassed !== baselineFull.tests) {
    if (testsPassed > baselineFull.tests) {
      console.log(`RATCHET_TIGHTEN_REQUIRED: tests ${testsPassed} > ${baselineFull.tests}`);
      exitCode = 1;
    } else {
      console.log(`RATCHET_REGRESSION: tests ${testsPassed} < ${baselineFull.tests}`);
      exitCode = 1;
    }
  }

  // Read coverage
  let covSummary;
  try {
    covSummary = JSON.parse(readFileSync('coverage/coverage-summary.json', 'utf-8'));
  } catch (e) {
    unmeasurable('cannot parse coverage/coverage-summary.json');
  }

  const totals = covSummary.total || covSummary;
  covLines = totals.lines?.pct;
  covStmts = totals.statements?.pct;
  covFuncs = totals.functions?.pct;
  covBranches = totals.branches?.pct;

  const tol = baselineFull.coverageTolerance !== undefined ? baselineFull.coverageTolerance : 0.05;
  const metrics = [
    { name: 'lines', actual: covLines, base: baselineFull.coverage.lines },
    { name: 'statements', actual: covStmts, base: baselineFull.coverage.statements },
    { name: 'functions', actual: covFuncs, base: baselineFull.coverage.functions },
    { name: 'branches', actual: covBranches, base: baselineFull.coverage.branches },
  ];

  for (const m of metrics) {
    if (m.actual === undefined) unmeasurable(`Coverage summary missing pct for ${m.name}`);

    // Fix JS float precision
    const actual = Number(m.actual);
    const base = Number(m.base);

    if (actual + tol < base - 0.0001) {
      console.log(
        `RATCHET_REGRESSION: ${m.name} coverage ${actual} is lower than base ${base} - tolerance ${tol}`
      );
      exitCode = 1;
    } else if (actual - tol > base + 0.0001) {
      console.log(
        `RATCHET_TIGHTEN_REQUIRED: ${m.name} coverage ${actual} is significantly higher than base ${base}`
      );
      exitCode = 1;
    }
  }
}

console.log(`TSC_ERRORS=${n} BASELINE=${baselineTsc}`);
if (mode === 'full') {
  console.log(`TEST_FILES=${testFiles} BASELINE_TEST_FILES=${baselineFull.testFiles}`);
  console.log(`TESTS=${testsPassed} BASELINE_TESTS=${baselineFull.tests}`);
  console.log(`COV_LINES=${covLines} BASELINE_LINES=${baselineFull.coverage.lines}`);
  console.log(`COV_STMTS=${covStmts} BASELINE_STMTS=${baselineFull.coverage.statements}`);
  console.log(`COV_FUNCS=${covFuncs} BASELINE_FUNCS=${baselineFull.coverage.functions}`);
  console.log(`COV_BRANCH=${covBranches} BASELINE_BRANCH=${baselineFull.coverage.branches}`);
} else {
  console.log(`TEST_FILES=${testFiles} BASELINE_TEST_FILES=NOT_CHECKED`);
  console.log(`TESTS=${testsPassed} BASELINE_TESTS=NOT_CHECKED`);
  console.log(`COV_LINES=${covLines} BASELINE_LINES=NOT_CHECKED`);
  console.log(`COV_STMTS=${covStmts} BASELINE_STMTS=NOT_CHECKED`);
  console.log(`COV_FUNCS=${covFuncs} BASELINE_FUNCS=NOT_CHECKED`);
  console.log(`COV_BRANCH=${covBranches} BASELINE_BRANCH=NOT_CHECKED`);
}

process.exit(exitCode);
