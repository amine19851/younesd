import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';

const SMOKE_SCRIPT = path.resolve(__dirname, '../scripts/smoke-packaged-desktop.mjs');

describe('packaged-desktop-smoke contract tests', () => {
  let tempDir;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-test-pkg-smoke-'));
  });

  afterEach(() => {
    if (tempDir && fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  describe('Fail-closed validation of missing package paths', () => {
    it('fails closed when resources directory is nonexistent', () => {
      const res = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--validate-paths', path.join(tempDir, 'nonexistent')],
        {
          encoding: 'utf8',
        }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('does not exist');
    });

    it('fails closed when bin/node.exe is missing from package', () => {
      const serverDir = path.join(tempDir, 'app.asar.unpacked', 'server');
      const distDir = path.join(tempDir, 'app.asar.unpacked', 'dist');
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(serverDir, 'index.js'), '// server');
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html/>');

      const res = spawnSync(process.execPath, [SMOKE_SCRIPT, '--validate-paths', tempDir], {
        encoding: 'utf8',
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('bin/node.exe');
    });

    it('fails closed when server/index.js is missing from package', () => {
      const binDir = path.join(tempDir, 'bin');
      const distDir = path.join(tempDir, 'app.asar.unpacked', 'dist');
      fs.mkdirSync(binDir, { recursive: true });
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, 'node.exe'), 'mock');
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html/>');

      const res = spawnSync(process.execPath, [SMOKE_SCRIPT, '--validate-paths', tempDir], {
        encoding: 'utf8',
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('server/index.js');
    });

    it('fails closed when dist/index.html is missing from package', () => {
      const binDir = path.join(tempDir, 'bin');
      const serverDir = path.join(tempDir, 'app.asar.unpacked', 'server');
      fs.mkdirSync(binDir, { recursive: true });
      fs.mkdirSync(serverDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, 'node.exe'), 'mock');
      fs.writeFileSync(path.join(serverDir, 'index.js'), '// server');

      const res = spawnSync(process.execPath, [SMOKE_SCRIPT, '--validate-paths', tempDir], {
        encoding: 'utf8',
      });
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('dist/index.html');
    });

    it('succeeds when all required package paths exist', () => {
      const binDir = path.join(tempDir, 'bin');
      const serverDir = path.join(tempDir, 'app.asar.unpacked', 'server');
      const distDir = path.join(tempDir, 'app.asar.unpacked', 'dist');
      fs.mkdirSync(binDir, { recursive: true });
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, 'node.exe'), 'mock');
      fs.writeFileSync(path.join(serverDir, 'index.js'), '// server');
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html/>');

      const res = spawnSync(process.execPath, [SMOKE_SCRIPT, '--validate-paths', tempDir], {
        encoding: 'utf8',
      });
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('OK');
    });
  });

  describe('Response validation rejects HTTP 200 SPA fallback for a JS/CSS asset', () => {
    it('rejects asset response when Content-Type is text/html (SPA fallback)', () => {
      const res = spawnSync(
        process.execPath,
        [
          SMOKE_SCRIPT,
          '--validate-asset-response',
          'assets/app.js',
          'text/html; charset=utf-8',
          '<!doctype html><html>SPA fallback</html>',
        ],
        { encoding: 'utf8' }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('SPA fallback detected');
    });

    it('rejects asset response when body starts with HTML markup', () => {
      const res = spawnSync(
        process.execPath,
        [
          SMOKE_SCRIPT,
          '--validate-asset-response',
          'assets/style.css',
          'text/css',
          '<!DOCTYPE html><html><body>Error</body></html>',
        ],
        { encoding: 'utf8' }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('HTML markup instead of asset content');
    });

    it('rejects asset response when body differs from package file on disk', () => {
      const diskFile = path.join(tempDir, 'app.js');
      fs.writeFileSync(diskFile, 'console.log("disk-version");');

      const res = spawnSync(
        process.execPath,
        [
          SMOKE_SCRIPT,
          '--validate-asset-response',
          'assets/app.js',
          'application/javascript',
          'console.log("wrong-version");',
          diskFile,
        ],
        { encoding: 'utf8' }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('does not match package file on disk');
    });

    it('accepts valid asset response matching disk content and content type', () => {
      const diskFile = path.join(tempDir, 'style.css');
      const cssBody = 'body { margin: 0; }';
      fs.writeFileSync(diskFile, cssBody);

      const res = spawnSync(
        process.execPath,
        [
          SMOKE_SCRIPT,
          '--validate-asset-response',
          'assets/style.css',
          'text/css',
          cssBody,
          diskFile,
        ],
        { encoding: 'utf8' }
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('OK');
    });
  });

  describe('Nonzero exit or forced shutdown cannot produce success', () => {
    it('fails when exitCode is non-zero', () => {
      const res = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--assert-shutdown', '1', 'null', 'false'],
        {
          encoding: 'utf8',
        }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('non-zero exit code: 1');
    });

    it('fails when forcedTermination is true', () => {
      const res = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--assert-shutdown', '0', 'null', 'true'],
        {
          encoding: 'utf8',
        }
      );
      expect(res.status).toBe(1);
      expect(res.stderr).toContain('Forced termination occurred');
    });

    it('succeeds when process exited cleanly with code 0 and no force', () => {
      const res = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--assert-shutdown', '0', 'null', 'false'],
        {
          encoding: 'utf8',
        }
      );
      expect(res.status).toBe(0);
      expect(res.stdout).toContain('OK');
    });
  });

  describe('Regression guard for the required dist unpack entry', () => {
    it('ensures electron-builder.yml unpacks dist/**/* alongside server/**/*', () => {
      const builderYmlPath = path.resolve(__dirname, '../electron-builder.yml');
      expect(fs.existsSync(builderYmlPath)).toBe(true);

      const content = fs.readFileSync(builderYmlPath, 'utf8');

      // Assert asarUnpack section exists
      expect(content.includes('asarUnpack:')).toBe(true);

      // Assert both server and dist are unpacked
      const hasServerUnpack = /-\s*['"]server\/\*\*\/\*['"]/.test(content);
      const hasDistUnpack = /-\s*['"]dist\/\*\*\/\*['"]/.test(content);

      expect(hasServerUnpack).toBe(true);
      expect(hasDistUnpack).toBe(true);

      // Assert dist is also included in files
      const hasDistInFiles = /files:[\s\S]*?-\s*['"]dist\/\*\*\/\*['"]/.test(content);
      expect(hasDistInFiles).toBe(true);
    });
  });
});
