#!/usr/bin/env node
/**
 * P0-1 — explicit dependency-audit gate.
 *
 * Historical problem (server/package.json `check`): `(npm audit --audit-level=high || npm audit
 * --offline)` swallowed the real verdict. Any failure — a genuine high/critical advisory or a
 * registry hiccup — fell through to the `||` branch, and the exit code CI saw was that branch's.
 * Moderate advisories were never visible at all.
 *
 * Behaviour of this gate:
 *   - runs `npm audit --json --audit-level=high` once and reads the JSON verdict;
 *   - exits 1 when at least one `high` or `critical` advisory is present (a real red gate);
 *   - only when the advisory endpoint is UNREACHABLE does it fall back to `npm audit --offline`,
 *     printing a loud WARNING so the degradation is never silent;
 *   - if no verdict can be obtained at all it exits 1 with an explicit ERROR (never a silent pass);
 *   - always prints the moderate/low advisories, so they are visible without failing the job.
 *
 * `--report-file <path>` injects a saved `npm audit --json` payload; the unit test uses it to prove
 * that a high advisory turns the gate red and that a moderate-only report stays green.
 */
'use strict';

const { spawnSync } = require('node:child_process');
const { readFileSync } = require('node:fs');

const SEVERITIES = ['info', 'low', 'moderate', 'high', 'critical'];
const BLOCKING_SEVERITIES = ['high', 'critical'];

const NETWORK_PATTERNS = [
  /ENOTFOUND/i,
  /EAI_AGAIN/i,
  /ECONNREFUSED/i,
  /ECONNRESET/i,
  /ETIMEDOUT/i,
  /ERR_SOCKET_TIMEOUT/i,
  /ENETUNREACH/i,
  /EHOSTUNREACH/i,
  /getaddrinfo/i,
  /socket hang up/i,
  /fetch failed/i,
  /network/i,
  /audit endpoint returned an error/i,
];

/** Parse an `npm audit --json` payload. Returns null when no verdict can be read. */
function parseAuditReport(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const first = raw.indexOf('{');
  if (first === -1) return null;
  try {
    const parsed = JSON.parse(raw.slice(first));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

/** Severity counts from the report metadata (zeros when metadata is missing). */
function summarize(report) {
  const raw = (report && report.metadata && report.metadata.vulnerabilities) || {};
  const counts = {};
  for (const severity of SEVERITIES) counts[severity] = Number(raw[severity] || 0);
  const blocking = BLOCKING_SEVERITIES.reduce((total, severity) => total + counts[severity], 0);
  const total = SEVERITIES.reduce((sum, severity) => sum + counts[severity], 0);
  return { counts, blocking, total };
}

/** Package names carrying one of the given severities, sorted for stable output. */
function packagesBySeverity(report, severities) {
  const wanted = new Set(severities);
  const vulnerabilities = (report && report.vulnerabilities) || {};
  return Object.keys(vulnerabilities)
    .filter(name => wanted.has(String(vulnerabilities[name] && vulnerabilities[name].severity)))
    .sort();
}

/** True when the run failed because the advisory endpoint could not be reached. */
function isNetworkFailure(text) {
  if (typeof text !== 'string' || text.trim() === '') return false;
  return NETWORK_PATTERNS.some(pattern => pattern.test(text));
}

/**
 * Pure verdict for a finished audit run.
 * outcome: 'pass' | 'block' | 'unreachable' | 'unverifiable'
 */
function decide(run) {
  const { stdout = '', stderr = '' } = run || {};
  const report = parseAuditReport(stdout);
  if (!report) {
    const outcome = isNetworkFailure(`${stdout}\n${stderr}`) ? 'unreachable' : 'unverifiable';
    return {
      outcome,
      report: null,
      summary: null,
      blockingPackages: [],
      visiblePackages: [],
    };
  }
  const summary = summarize(report);
  const blockingPackages = packagesBySeverity(report, BLOCKING_SEVERITIES);
  const visiblePackages = packagesBySeverity(report, ['moderate', 'low', 'info']);
  const outcome = summary.blocking > 0 || blockingPackages.length > 0 ? 'block' : 'pass';
  return { outcome, report, summary, blockingPackages, visiblePackages };
}

function runNpmAudit(options) {
  const offline = Boolean(options && options.offline);
  const args = ['audit', '--json', '--audit-level=high'];
  if (offline) args.push('--offline');
  const result = spawnSync('npm', args, { encoding: 'utf8', shell: process.platform === 'win32' });
  return {
    status: typeof result.status === 'number' ? result.status : 1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

function printSummary(verdict, mode) {
  const { counts } = verdict.summary;
  console.log(
    '[audit-gate] mode=' +
      mode +
      ' counts: ' +
      SEVERITIES.map(severity => severity + '=' + counts[severity]).join(' ')
  );
  if (verdict.visiblePackages.length > 0) {
    console.log(
      '[audit-gate] REPORT-ONLY (never fails this gate): ' + verdict.visiblePackages.join(', ')
    );
  }
}

function main(argv) {
  const reportFileIndex = argv.indexOf('--report-file');
  const reportFile = reportFileIndex === -1 ? null : argv[reportFileIndex + 1];

  if (reportFile) {
    const verdict = decide({ stdout: readFileSync(reportFile, 'utf8') });
    if (verdict.outcome === 'pass') {
      printSummary(verdict, 'report-file');
      console.log('[audit-gate] OK - no high/critical advisories in the supplied report.');
      return 0;
    }
    if (verdict.outcome === 'block') {
      printSummary(verdict, 'report-file');
      console.error(
        '[audit-gate] FAIL - ' +
          verdict.summary.blocking +
          ' high/critical advisories: ' +
          verdict.blockingPackages.join(', ')
      );
      return 1;
    }
    console.error('[audit-gate] ERROR - the supplied report could not be parsed.');
    return 1;
  }

  let verdict = decide(runNpmAudit({ offline: false }));
  let mode = 'online';

  if (verdict.outcome === 'unreachable') {
    console.warn(
      '[audit-gate] WARNING - the npm advisory endpoint is unreachable. Falling back to ' +
        '`npm audit --offline`; the verdict below is degraded, it is not a clean pass.'
    );
    verdict = decide(runNpmAudit({ offline: true }));
    mode = 'offline-fallback';
    if (verdict.outcome === 'pass' || verdict.outcome === 'block') {
      console.warn('[audit-gate] WARNING - degraded verdict produced by the --offline fallback.');
    }
  } else if (verdict.outcome === 'unverifiable') {
    console.warn(
      '[audit-gate] WARNING - `npm audit` produced no JSON verdict and no network signature. ' +
        'Retrying once with `npm audit --offline`.'
    );
    verdict = decide(runNpmAudit({ offline: true }));
    mode = 'offline-fallback';
  }

  if (verdict.outcome === 'pass') {
    printSummary(verdict, mode);
    console.log('[audit-gate] OK - no high/critical advisories.');
    return 0;
  }

  if (verdict.outcome === 'block') {
    printSummary(verdict, mode);
    console.error(
      '[audit-gate] FAIL - ' +
        verdict.summary.blocking +
        ' high/critical advisories: ' +
        verdict.blockingPackages.join(', ')
    );
    return 1;
  }

  console.error(
    '[audit-gate] ERROR - no audit verdict could be obtained (online and --offline both failed). ' +
      'Refusing to report a pass.'
  );
  return 1;
}

const invokedDirectly =
  process.argv[1] && process.argv[1].replace(/\\/g, '/').endsWith('scripts/audit-gate.js');

if (invokedDirectly) {
  process.exit(main(process.argv.slice(2)));
}

module.exports = {
  SEVERITIES,
  BLOCKING_SEVERITIES,
  parseAuditReport,
  summarize,
  packagesBySeverity,
  isNetworkFailure,
  decide,
  main,
};
