import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

let baseline;
try {
  const content = readFileSync('quality-baseline.json', 'utf-8');
  const parsed = JSON.parse(content);
  baseline = parsed.tscErrors;
  if (typeof baseline !== 'number' || Number.isNaN(baseline)) {
    process.exit(1);
  }
} catch (e) {
  process.exit(1);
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
  console.log('RATCHET_UNMEASURABLE: tsc failed without emitting any ": error TS" line');
  console.log(output.split('\n').slice(0, 40).join('\n'));
  process.exit(1);
}

if (!failed && n > 0) {
  console.log('RATCHET_INCONSISTENT: tsc exited 0 while error lines were counted');
  process.exit(1);
}

console.log(`TSC_ERRORS=${n} BASELINE=${baseline}`);

if (n > baseline) {
  process.exit(1);
} else if (n < baseline) {
  console.log(`RATCHET_TIGHTEN_REQUIRED: update quality-baseline.json to ${n}`);
}
process.exit(0);
