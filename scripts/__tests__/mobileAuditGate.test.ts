// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALLOWLISTED_ADVISORIES,
  evaluateMobileAudit,
  extractGhsaId,
  main,
} from '../mobile-audit-gate.mjs';

describe('mobile-audit-gate (ADR-PRE-RELEASE-POLISH-01)', () => {
  const tempDirs: string[] = [];

  function writeTempReport(payload: unknown): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-audit-gate-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'audit.json');
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
    return filePath;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      const d = tempDirs.pop();
      if (d && fs.existsSync(d)) {
        fs.rmSync(d, { recursive: true, force: true });
      }
    }
  });

  it('passes cleanly on a report with zero high/critical advisories', () => {
    const verdict = evaluateMobileAudit({
      vulnerabilities: {
        'some-low': {
          severity: 'moderate',
          via: [{ name: 'some-low', url: 'https://github.com/advisories/GHSA-1111-2222-3333' }],
        },
      },
      metadata: { vulnerabilities: { moderate: 1, high: 0, critical: 0 } },
    });
    expect(verdict.outcome).toBe('pass');
    expect(verdict.blocking).toEqual([]);
    expect(verdict.allowlisted).toEqual([]);
  });

  it('passes when the only high chain resolves exclusively to allowlisted GHSA-rwwr-mcmf-whxp (plist)', () => {
    const report = {
      vulnerabilities: {
        plist: {
          severity: 'high',
          via: [
            {
              source: 1253785,
              name: 'plist',
              dependency: 'plist',
              url: 'https://github.com/advisories/GHSA-rwwr-mcmf-whxp',
              severity: 'high',
            },
          ],
        },
        'simple-plist': { severity: 'high', via: ['plist'] },
        xcode: { severity: 'high', via: ['simple-plist'] },
        '@expo/config-plugins': { severity: 'high', via: ['xcode'] },
        expo: { severity: 'high', via: ['@expo/config-plugins'] },
      },
      metadata: { vulnerabilities: { high: 5, critical: 0 } },
    };

    expect(extractGhsaId(report.vulnerabilities.plist.via[0])).toBe('GHSA-rwwr-mcmf-whxp');
    expect(ALLOWLISTED_ADVISORIES['GHSA-rwwr-mcmf-whxp']?.package).toBe('plist');

    const verdict = evaluateMobileAudit(report);
    expect(verdict.outcome).toBe('pass');
    expect(verdict.blocking).toEqual([]);
    expect(verdict.advisoriesAllowlisted).toEqual(['GHSA-rwwr-mcmf-whxp']);
    expect(verdict.allowlisted).toContain('plist');
    expect(verdict.allowlisted).toContain('expo');

    const filePath = writeTempReport(report);
    expect(main(['--report-file', filePath])).toBe(0);
  });

  it('fails closed when ANY non-allowlisted high or critical advisory is present alongside plist', () => {
    const report = {
      vulnerabilities: {
        plist: {
          severity: 'high',
          via: [
            {
              source: 1253785,
              name: 'plist',
              url: 'https://github.com/advisories/GHSA-rwwr-mcmf-whxp',
              severity: 'high',
            },
          ],
        },
        'real-vuln': {
          severity: 'critical',
          via: [
            {
              source: 9999999,
              name: 'real-vuln',
              url: 'https://github.com/advisories/GHSA-aaaa-bbbb-cccc',
              severity: 'critical',
            },
          ],
        },
      },
      metadata: { vulnerabilities: { high: 1, critical: 1 } },
    };

    const verdict = evaluateMobileAudit(report);
    expect(verdict.outcome).toBe('block');
    expect(verdict.blocking).toHaveLength(1);
    expect(verdict.blocking[0]?.package).toBe('real-vuln');

    const filePath = writeTempReport(report);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(main(['--report-file', filePath])).toBe(1);
      expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('non-allowlisted high/critical'));
    } finally {
      errSpy.mockRestore();
    }
  });

  it('fails closed when a high vulnerability has an unresolvable via graph or metadata mismatch', () => {
    const unresolvable = evaluateMobileAudit({
      vulnerabilities: {
        mystery: { severity: 'high', via: ['missing-node'] },
      },
      metadata: { vulnerabilities: { high: 1, critical: 0 } },
    });
    expect(unresolvable.outcome).toBe('block');
    expect(unresolvable.blocking[0]?.reason).toBe('UNRESOLVABLE_ADVISORY_GRAPH');

    const metadataOnly = evaluateMobileAudit({
      vulnerabilities: {},
      metadata: { vulnerabilities: { high: 2, critical: 0 } },
    });
    expect(metadataOnly.outcome).toBe('block');
  });
});
