import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASELINE_FILE = 'quality-baseline.json';

function unmeasurable(reason, detail) {
  console.log(`RATCHET_UNMEASURABLE: ${reason}`);
  if (detail) console.log(detail);
  process.exit(1);
}

let baseline;
try {
  baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf-8')).tscErrors;
} catch (e) {
  unmeasurable(`cannot read or parse ${BASELINE_FILE}`, e && e.message ? e.message : String(e));
}

if (!Number.isInteger(baseline) || baseline < 0) {
  unmeasurable(
    `${BASELINE_FILE} has no valid integer "tscErrors" field (got: ${JSON.stringify(baseline)})`
  );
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

const n = output.split('\n').filter(line => line.includes(': error TS')).length;

if (failed && n === 0) {
  unmeasurable(
    'tsc failed without emitting any ": error TS" line',
    output.split('\n').slice(0, 40).join('\n')
  );
}

if (!failed && n > 0) {
  console.log('RATCHET_INCONSISTENT: tsc exited 0 while error lines were counted');
  process.exit(1);
}

console.log(`TSC_ERRORS=${n} BASELINE=${baseline}`);

if (n > baseline) {
  console.log(`RATCHET_REGRESSION: ${n} > ${baseline}`);
  process.exit(1);
} else if (n < baseline) {
  console.log(`RATCHET_TIGHTEN_REQUIRED: update ${BASELINE_FILE} to ${n}`);
  process.exit(1);
}

process.exit(0);
