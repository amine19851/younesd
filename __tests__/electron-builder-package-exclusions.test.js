import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const config = fs.readFileSync(path.resolve(process.cwd(), 'electron-builder.yml'), 'utf8');

describe('electron-builder package payload exclusions', () => {
  it('excludes machine-local secrets, databases, and backup files after server/**/*', () => {
    const filesSection = config.match(/^files:\r?\n((?:[ \t]+-[^\r\n]*\r?\n?)+)/m)?.[1];
    expect(filesSection).toBeTruthy();

    const files = filesSection ?? '';
    const serverIncludeIndex = files.indexOf("- 'server/**/*'");
    expect(serverIncludeIndex).toBeGreaterThanOrEqual(0);

    const exclusions = [
      '!server/.env*',
      '!server/**/.env*',
      '!server/backups/**',
      '!server/*.db*',
      '!server/**/*.db*',
      '!server/*.sqlite*',
      '!server/**/*.sqlite*',
      '!server/*.bak-*',
      '!server/**/*.bak-*',
      '!server/__tests__/**',
      '!server/tests/**',
      '!server/**/__tests__/**',
      '!server/**/*.test.js',
      '!server/**/*.spec.js',
      '!server/vitest.config.js',
      '!server/logs/**',
      '!server/coverage/**',
      '!server/.vitest-cache/**',
      '!server/seed.js',
    ];

    for (const exclusion of exclusions) {
      const exclusionIndex = files.indexOf(`- '${exclusion}'`);
      expect(exclusionIndex, `Missing packaging exclusion: ${exclusion}`).toBeGreaterThan(
        serverIncludeIndex
      );
    }

    expect(files).toContain("- '!node_modules/**'");
    expect(config).toContain("artifactName: '${productName}-Setup-${version}.${ext}'");
  });
});
