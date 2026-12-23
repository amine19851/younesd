#!/usr/bin/env node
/**
 * Explicit dependency-audit gate for `mobile/` (ADR-PRE-RELEASE-POLISH-01).
 *
 * Why this exists:
 *   Expo's config-plugin dependency tree pulls `xcode -> simple-plist -> plist@3.1.1`
 *   (GHSA-rwwr-mcmf-whxp, iOS binary property-list parser recursion — unused in Android APK builds).
 *   `mobile/` is frozen during active shop field testing (`YounesPOS v1.3.3`), so we must not
 *   mutate `mobile/package-lock.json`, yet we also must never silence `npm audit` or ignore
 *   any OTHER high/critical advisory.
 *
 * Behaviour:
 *   - Runs `npm audit --json --audit-level=high` in `mobile/` (or parses `--report-file <path>`).
 *   - Resolves every `high` / `critical` vulnerability entry through its `via` dependency graph
 *     to the underlying root advisory objects (cycle-safe).
 *   - Allowlists a vulnerability ONLY when EVERY root advisory behind it matches an explicit
 *     entry in `ALLOWLISTED_ADVISORIES` (currently only `GHSA-rwwr-mcmf-whxp` on `plist`).
 *   - Fails closed (`exit 1`) on ANY non-allowlisted high/critical advisory, any high/critical
 *     entry whose root advisory cannot be resolved, or any unparseable/unverifiable audit run.
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export const BLOCKING_SEVERITIES = new Set(['high', 'critical']);

export const ALLOWLISTED_ADVISORIES = Object.freeze({
  'GHSA-rwwr-mcmf-whxp': {
    package: 'plist',
    source: 1253785,
    rationale:
      'iOS/Xcode binary property-list build tool transitive dep via @expo/config-plugins -> xcode -> simple-plist; unused in Android APK builds and mobile/ is frozen for v1.3.3 shop field testing.',
    reviewDate: '2026-12-23',
  },
});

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

export function parseAuditReport(raw) {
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

export function isNetworkFailure(text) {
  if (typeof text !== 'string' || text.trim() === '') return false;
  return NETWORK_PATTERNS.some(pattern => pattern.test(text));
}

export function extractGhsaId(advisory) {
  if (!advisory || typeof advisory !== 'object') return null;
  const url = typeof advisory.url === 'string' ? advisory.url : '';
  const match = url.match(/(GHSA-[0-9a-z]{4}-[0-9a-z]{4}-[0-9a-z]{4})/i);
  return match ? match[1] : null;
}

export function isAdvisoryAllowlisted(advisory, allowlist = ALLOWLISTED_ADVISORIES) {
  if (!advisory || typeof advisory !== 'object') return false;
  const ghsaId = extractGhsaId(advisory);
  if (!ghsaId || !Object.prototype.hasOwnProperty.call(allowlist, ghsaId)) {
    return false;
  }
  const rule = allowlist[ghsaId];
  const pkgName = String(advisory.name || advisory.dependency || '').trim();
  if (rule.package && pkgName && pkgName !== rule.package) {
    return false;
  }
  return true;
}

/**
 * Recursively collects leaf advisory objects for a vulnerability entry in `report.vulnerabilities`.
 */
export function resolveLeafAdvisories(pkgName, vulnerabilities, visited = new Set()) {
  if (visited.has(pkgName)) return [];
  visited.add(pkgName);

  const entry = vulnerabilities && vulnerabilities[pkgName];
  if (!entry || !Array.isArray(entry.via)) return [];

  const leaves = [];
  for (const hop of entry.via) {
    if (hop && typeof hop === 'object') {
      leaves.push(hop);
    } else if (typeof hop === 'string' && hop.trim()) {
      const childLeaves = resolveLeafAdvisories(hop, vulnerabilities, visited);
      leaves.push(...childLeaves);
    }
  }
  return leaves;
}

export function evaluateMobileAudit(report, allowlist = ALLOWLISTED_ADVISORIES) {
  if (!report || typeof report !== 'object') {
    return {
      outcome: 'unverifiable',
      blocking: [],
      allowlisted: [],
      advisoriesAllowlisted: [],
    };
  }

  const vulnerabilities = report.vulnerabilities || {};
  const blocking = [];
  const allowlisted = [];
  const advisoriesAllowlistedSet = new Set();

  for (const [pkgName, entry] of Object.entries(vulnerabilities)) {
    const severity = String(entry?.severity || '').toLowerCase();
    if (!BLOCKING_SEVERITIES.has(severity)) continue;

    const leaves = resolveLeafAdvisories(pkgName, vulnerabilities);
    // Fail-closed: if a high/critical vulnerability has no resolvable root advisory, block it.
    if (leaves.length === 0) {
      blocking.push({ package: pkgName, severity, reason: 'UNRESOLVABLE_ADVISORY_GRAPH' });
      continue;
    }

    const unapproved = leaves.filter(adv => !isAdvisoryAllowlisted(adv, allowlist));
    if (unapproved.length > 0) {
      blocking.push({
        package: pkgName,
        severity,
        advisories: unapproved.map(
          adv => extractGhsaId(adv) || adv.url || adv.title || String(adv.source || 'unknown')
        ),
      });
    } else {
      allowlisted.push(pkgName);
      for (const adv of leaves) {
        const id = extractGhsaId(adv);
        if (id) advisoriesAllowlistedSet.add(id);
      }
    }
  }

  // Secondary metadata guard: if report metadata claims high/critical > 0 but vulnerabilities map
  // is empty, fail closed so malformed reports cannot sneak through.
  const metaVulns = report.metadata?.vulnerabilities || {};
  const metaBlockingCount = Number(metaVulns.high || 0) + Number(metaVulns.critical || 0);
  if (metaBlockingCount > 0 && blocking.length === 0 && allowlisted.length === 0) {
    blocking.push({
      package: '(metadata-only)',
      severity: 'high',
      reason: `METADATA_REPORTS_${metaBlockingCount}_BLOCKING_WITHOUT_VULNERABILITY_MAP`,
    });
  }

  return {
    outcome: blocking.length > 0 ? 'block' : 'pass',
    blocking: blocking.sort((a, b) => a.package.localeCompare(b.package)),
    allowlisted: allowlisted.sort(),
    advisoriesAllowlisted: Array.from(advisoriesAllowlistedSet).sort(),
  };
}

function runNpmAudit({ cwd, offline = false }) {
  const args = ['audit', '--json', '--audit-level=high'];
  if (offline) args.push('--offline');
  const result = spawnSync('npm', args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  return {
    status: typeof result.status === 'number' ? result.status : 1,
    stdout: result.stdout || '',
    stderr: result.stderr || '',
  };
}

export function main(argv = []) {
  const reportIdx = argv.indexOf('--report-file');
  const reportFile = reportIdx === -1 ? null : argv[reportIdx + 1];
  const cwdIdx = argv.indexOf('--cwd');
  const auditCwd = cwdIdx === -1 ? process.cwd() : path.resolve(argv[cwdIdx + 1]);

  let report = null;
  let mode = 'online';

  if (reportFile) {
    mode = 'report-file';
    report = parseAuditReport(fs.readFileSync(reportFile, 'utf8'));
  } else {
    let run = runNpmAudit({ cwd: auditCwd, offline: false });
    report = parseAuditReport(run.stdout);
    if (!report) {
      const combined = `${run.stdout}\n${run.stderr}`;
      if (isNetworkFailure(combined)) {
        console.warn(
          '[mobile-audit-gate] WARNING - npm advisory endpoint unreachable; retrying with --offline.'
        );
      } else {
        console.warn(
          '[mobile-audit-gate] WARNING - npm audit returned no JSON verdict; retrying once with --offline.'
        );
      }
      mode = 'offline-fallback';
      run = runNpmAudit({ cwd: auditCwd, offline: true });
      report = parseAuditReport(run.stdout);
    }
  }

  const verdict = evaluateMobileAudit(report);
  if (verdict.outcome === 'unverifiable') {
    console.error('[mobile-audit-gate] ERROR - could not parse npm audit JSON verdict.');
    return 1;
  }

  if (verdict.allowlisted.length > 0) {
    console.log(
      `[mobile-audit-gate] mode=${mode} ALLOWLISTED (${verdict.advisoriesAllowlisted.join(', ')}): ${verdict.allowlisted.join(', ')}`
    );
  }

  if (verdict.outcome === 'block') {
    console.error(
      `[mobile-audit-gate] FAIL - ${verdict.blocking.length} non-allowlisted high/critical vulnerability entry(ies):`
    );
    for (const item of verdict.blocking) {
      console.error(
        `  - ${item.package} (${item.severity}): ${JSON.stringify(item.advisories || item.reason)}`
      );
    }
    return 1;
  }

  console.log(
    `[mobile-audit-gate] OK (mode=${mode}) - zero non-allowlisted high/critical advisories.`
  );
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exit(main(process.argv.slice(2)));
}
