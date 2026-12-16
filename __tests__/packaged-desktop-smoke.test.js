import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { EventEmitter } from 'node:events';
import { spawnSync } from 'node:child_process';
import {
  validateAsarUnpackConfig,
  validatePackagePaths,
  validateBundledNodeVersion,
  isSubpath,
  scanForPayloadPollution,
  validateAssetResponse,
  fetchHttp,
  ManagedProcess,
  assertShutdownResult,
  runPackagedSmoke,
} from '../scripts/smoke-packaged-desktop.mjs';

const SMOKE_SCRIPT = path.resolve(__dirname, '../scripts/smoke-packaged-desktop.mjs');

describe('packaged-desktop-smoke comprehensive test suite', () => {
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

  describe('A. asarUnpack regression guard (meaningful section validation & mutations)', () => {
    it('validates the real electron-builder.yml contains required asarUnpack and files entries', () => {
      const ymlPath = path.resolve(__dirname, '../electron-builder.yml');
      const content = fs.readFileSync(ymlPath, 'utf8');

      const result = validateAsarUnpackConfig(content);
      expect(result.unpackEntries).toContain('server/**/*');
      expect(result.unpackEntries).toContain('dist/**/*');
      expect(result.filesEntries).toContain('dist/**/*');
    });

    it('rejects mutation when dist/**/* is removed from asarUnpack only while left in files', () => {
      const mutatedYaml = `
appId: com.superpos.app
files:
  - 'dist/**/*'
  - 'server/**/*'
  - 'package.json'
asarUnpack:
  - 'server/**/*'
extraResources:
  - from: 'bin/win-x64/node.exe'
    to: 'bin/node.exe'
`;
      expect(() => validateAsarUnpackConfig(mutatedYaml)).toThrow(
        /asarUnpack section is missing required entry: dist\/\*\*\/\*/
      );
    });

    it('rejects mutation when server/**/* is removed from asarUnpack', () => {
      const mutatedYaml = `
appId: com.superpos.app
files:
  - 'dist/**/*'
  - 'server/**/*'
asarUnpack:
  - 'dist/**/*'
`;
      expect(() => validateAsarUnpackConfig(mutatedYaml)).toThrow(
        /asarUnpack section is missing required entry: server\/\*\*\/\*/
      );
    });

    it('rejects mutation when dist/**/* is removed from files section', () => {
      const mutatedYaml = `
appId: com.superpos.app
files:
  - 'server/**/*'
asarUnpack:
  - 'server/**/*'
  - 'dist/**/*'
`;
      expect(() => validateAsarUnpackConfig(mutatedYaml)).toThrow(
        /files section is missing required entry: dist\/\*\*\/\*/
      );
    });

    it('rejects invalid or missing YAML content', () => {
      expect(() => validateAsarUnpackConfig('')).toThrow(/YAML content must be a non-empty string/);
      expect(() => validateAsarUnpackConfig('foo: bar\n')).toThrow(/Missing asarUnpack section/);
    });
  });

  describe('B. Asset MIME type and byte-for-byte content validation', () => {
    it('rejects missing or empty Content-Type header', () => {
      expect(() => validateAssetResponse('assets/app.js', '', Buffer.from('code'), null)).toThrow(
        /missing required Content-Type/
      );
      expect(() => validateAssetResponse('assets/app.js', null, Buffer.from('code'), null)).toThrow(
        /missing required Content-Type/
      );
    });

    it('normalizes Content-Type case and parameters correctly', () => {
      const diskFile = path.join(tempDir, 'test.js');
      const body = Buffer.from('console.log("ok");');
      fs.writeFileSync(diskFile, body);

      const res = validateAssetResponse(
        'assets/test.js',
        'Application/JavaScript; Charset=utf-8',
        body,
        diskFile
      );
      expect(res).toBe(true);
    });

    it('requires appropriate JavaScript MIME type and rejects text/plain, application/octet-stream, text/html', () => {
      const body = Buffer.from('let a = 1;');
      expect(() => validateAssetResponse('assets/bundle.js', 'text/plain', body, null)).toThrow(
        /Invalid Content-Type "text\/plain" for JavaScript asset/
      );

      expect(() =>
        validateAssetResponse('assets/bundle.js', 'application/octet-stream', body, null)
      ).toThrow(/Invalid Content-Type "application\/octet-stream" for JavaScript asset/);

      expect(() =>
        validateAssetResponse('assets/bundle.js', 'text/html; charset=utf-8', body, null)
      ).toThrow(/Invalid Content-Type "text\/html; charset=utf-8" for JavaScript asset/);
    });

    it('requires text/css MIME type for .css assets and rejects others', () => {
      const body = Buffer.from('body { margin: 0; }');
      expect(() => validateAssetResponse('assets/style.css', 'text/plain', body, null)).toThrow(
        /Invalid Content-Type "text\/plain" for CSS asset/
      );

      expect(() =>
        validateAssetResponse('assets/style.css', 'application/javascript', body, null)
      ).toThrow(/Invalid Content-Type "application\/javascript" for CSS asset/);

      expect(validateAssetResponse('assets/style.css', 'text/css', body, null)).toBe(true);
    });

    it('requires text/html for / or .html documents', () => {
      const body = Buffer.from('<!doctype html><html><div id="root"></div></html>');
      expect(() => validateAssetResponse('/', 'application/json', body, null)).toThrow(
        /Invalid Content-Type "application\/json" for HTML document/
      );

      expect(validateAssetResponse('/', 'text/html; charset=utf-8', body, null)).toBe(true);
      expect(validateAssetResponse('index.html', 'text/html', body, null)).toBe(true);
    });

    it('rejects asset response when body contains HTML fallback markup', () => {
      const htmlFallback = Buffer.from('<!DOCTYPE html><html><body>Error</body></html>');
      expect(() =>
        validateAssetResponse('assets/script.js', 'application/javascript', htmlFallback, null)
      ).toThrow(/returned HTML markup instead of asset content/);

      const htmlFallback2 = Buffer.from('<html><body>Error</body></html>');
      expect(() =>
        validateAssetResponse('assets/style.css', 'text/css', htmlFallback2, null)
      ).toThrow(/returned HTML markup instead of asset content/);
    });

    it('rejects asset response when disk file does not exist or bytes differ', () => {
      const diskFile = path.join(tempDir, 'file.js');
      fs.writeFileSync(diskFile, 'real content');

      expect(() =>
        validateAssetResponse(
          'assets/file.js',
          'application/javascript',
          Buffer.from('real content'),
          path.join(tempDir, 'nonexistent.js')
        )
      ).toThrow(/does not exist on disk/);

      expect(() =>
        validateAssetResponse(
          'assets/file.js',
          'application/javascript',
          Buffer.from('tampered content'),
          diskFile
        )
      ).toThrow(/does not match package file on disk/);
    });

    it('accepts byte-for-byte matching asset responses', () => {
      const diskFile = path.join(tempDir, 'app.js');
      const content = Buffer.from('console.log("matched bytes");');
      fs.writeFileSync(diskFile, content);

      expect(
        validateAssetResponse('assets/app.js', 'application/javascript', content, diskFile)
      ).toBe(true);
    });
  });

  describe('C. Process lifecycle, monitoring, shutdown and cleanup', () => {
    it('ManagedProcess tracks stdout, stderr, exitCode and closed state', async () => {
      const emitter = new EventEmitter();
      emitter.stdout = new EventEmitter();
      emitter.stderr = new EventEmitter();
      emitter.exitCode = null;

      const managed = new ManagedProcess(emitter);
      expect(managed.isAlive()).toBe(true);

      emitter.stdout.emit('data', Buffer.from('stdout chunk\n'));
      emitter.stderr.emit('data', Buffer.from('stderr chunk\n'));

      expect(managed.stdout).toContain('stdout chunk');
      expect(managed.stderr).toContain('stderr chunk');
      expect(managed.allLogs).toContain('stdout chunk');
      expect(managed.allLogs).toContain('stderr chunk');

      emitter.emit('exit', 0, null);
      emitter.emit('close', 0, null);

      await managed.closedPromise;
      expect(managed.closed).toBe(true);
      expect(managed.exitCode).toBe(0);
      expect(managed.signal).toBe(null);
    });

    it('ManagedProcess performs graceful IPC shutdown with SHUTDOWN message', async () => {
      const emitter = new EventEmitter();
      emitter.connected = true;
      emitter.exitCode = null;
      let messageSent = null;

      emitter.send = msg => {
        messageSent = msg;
        setTimeout(() => {
          emitter.exitCode = 0;
          emitter.emit('exit', 0, null);
          emitter.emit('close', 0, null);
        }, 20);
        return true;
      };

      const managed = new ManagedProcess(emitter);
      const res = await managed.shutdown(1000);

      expect(messageSent).toEqual({ type: 'SHUTDOWN' });
      expect(res.exitCode).toBe(0);
      expect(res.signal).toBe(null);
      expect(res.forcedTermination).toBe(false);
    });

    it('ManagedProcess escalates to SIGKILL upon shutdown timeout', async () => {
      const emitter = new EventEmitter();
      emitter.connected = true;
      emitter.exitCode = null;
      let killedWith = null;

      emitter.send = () => true;
      emitter.kill = sig => {
        killedWith = sig;
        setTimeout(() => {
          emitter.exitCode = null;
          emitter.emit('exit', null, 'SIGKILL');
          emitter.emit('close', null, 'SIGKILL');
        }, 10);
      };

      const managed = new ManagedProcess(emitter);
      const res = await managed.shutdown(50); // fast timeout for test

      expect(killedWith).toBe('SIGKILL');
      expect(res.forcedTermination).toBe(true);
      expect(res.signal).toBe('SIGKILL');
    });

    it('assertShutdownResult validates required parameters strictly', () => {
      expect(assertShutdownResult(0, null, false)).toBe(true);
      expect(assertShutdownResult(0, undefined, false)).toBe(true);
      expect(assertShutdownResult(0, 'null', false)).toBe(true);

      expect(() => assertShutdownResult(1, null, false)).toThrow(/non-zero exit code: 1/);
      expect(() => assertShutdownResult(0, 'SIGTERM', false)).toThrow(/unexpected signal: SIGTERM/);
      expect(() => assertShutdownResult(0, null, true)).toThrow(/Forced termination occurred/);
    });

    it('fetchHttp enforces absolute timeout for unresponsive endpoints', async () => {
      const srv = http.createServer((_req, _res) => {
        // intentionally never respond
      });

      await new Promise(r => srv.listen(0, '127.0.0.1', r));
      const port = srv.address().port;

      try {
        await expect(fetchHttp(`http://127.0.0.1:${port}/stalled`, 200)).rejects.toThrow(
          /Absolute HTTP timeout of 200ms exceeded/
        );
      } finally {
        srv.close();
      }
    });
  });

  describe('D. Path, Node version, canonical containment and pollution validation', () => {
    it('validatePackagePaths fails closed on missing files', () => {
      expect(() => validatePackagePaths(path.join(tempDir, 'empty'))).toThrow(
        /directory does not exist/
      );

      const serverDir = path.join(tempDir, 'app.asar.unpacked', 'server');
      const distDir = path.join(tempDir, 'app.asar.unpacked', 'dist');
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(serverDir, 'index.js'), '// server');
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html/>');

      expect(() => validatePackagePaths(tempDir)).toThrow(/bin\/node\.exe/);
    });

    it('validatePackagePaths rejects invalid or empty resources directory inputs', () => {
      expect(() => validatePackagePaths(null)).toThrow(
        'Resources directory must be a non-empty string path.'
      );
      expect(() => validatePackagePaths(undefined)).toThrow(
        'Resources directory must be a non-empty string path.'
      );
      expect(() => validatePackagePaths('')).toThrow(
        'Resources directory must be a non-empty string path.'
      );
      expect(() => validatePackagePaths('   ')).toThrow(
        'Resources directory must be a non-empty string path.'
      );
      expect(() => validatePackagePaths(12345)).toThrow(
        'Resources directory must be a non-empty string path.'
      );
    });

    it('validateBundledNodeVersion requires valid and non-empty .nvmrc', () => {
      const nodeExe = process.execPath;
      const nonexistentNvmrc = path.join(tempDir, '.nvmrc-missing');
      expect(() => validateBundledNodeVersion(nodeExe, nonexistentNvmrc)).toThrow(
        /Required \.nvmrc file not found/
      );

      const emptyNvmrc = path.join(tempDir, '.nvmrc-empty');
      fs.writeFileSync(emptyNvmrc, '   \n');
      expect(() => validateBundledNodeVersion(nodeExe, emptyNvmrc)).toThrow(
        /Required \.nvmrc file at .* is empty/
      );
    });

    it('isSubpath correctly calculates strict canonical containment', () => {
      const parent = path.join(tempDir, 'parent');
      const child = path.join(parent, 'sub', 'file.txt');
      const sibling = path.join(tempDir, 'sibling', 'file.txt');

      expect(isSubpath(parent, child)).toBe(true);
      expect(isSubpath(parent, sibling)).toBe(false);
      expect(isSubpath(parent, parent)).toBe(false);
    });

    it('scanForPayloadPollution flags .env and db files while ignoring .env.example and node_modules', () => {
      const unpacked = path.join(tempDir, 'app.asar.unpacked');
      const nm = path.join(unpacked, 'node_modules', 'some-pkg');
      fs.mkdirSync(nm, { recursive: true });

      fs.writeFileSync(path.join(nm, '.env'), 'LEAK=true'); // in node_modules, ignored
      fs.writeFileSync(path.join(unpacked, '.env.example'), 'SAMPLE=1'); // example, ignored

      expect(scanForPayloadPollution(tempDir)).toEqual([]);

      fs.writeFileSync(path.join(unpacked, '.env'), 'SECRET=123');
      fs.writeFileSync(path.join(unpacked, 'app.db'), 'binary');

      const violations = scanForPayloadPollution(tempDir);
      expect(violations.length).toBe(2);
    });
  });

  describe('E. runPackagedSmoke end-to-end orchestration with test doubles', () => {
    it('executes full smoke sequence successfully, validating health, root, assets, and clean shutdown', async () => {
      const fakeResources = path.join(tempDir, 'resources');
      const serverDir = path.join(fakeResources, 'app.asar.unpacked', 'server');
      const distDir = path.join(fakeResources, 'app.asar.unpacked', 'dist');
      const distAssetsDir = path.join(distDir, 'assets');
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distAssetsDir, { recursive: true });

      const distHtml = `<!doctype html><html><head><script src="/assets/app-123.js"></script><link href="/assets/style-456.css" rel="stylesheet"></head><body><div id="root"></div></body></html>`;
      const appJs = `console.log("superpos");`;
      const styleCss = `body { background: #fff; }`;

      fs.writeFileSync(path.join(distDir, 'index.html'), distHtml);
      fs.writeFileSync(path.join(distAssetsDir, 'app-123.js'), appJs);
      fs.writeFileSync(path.join(distAssetsDir, 'style-456.css'), styleCss);

      // Create fake server for HTTP responses
      const fakeServer = http.createServer((req, res) => {
        if (req.url === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(distHtml);
        } else if (req.url === '/assets/app-123.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(appJs);
        } else if (req.url === '/assets/style-456.css') {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end(styleCss);
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      });

      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const testPort = fakeServer.address().port;

      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;
      mockChild.send = msg => {
        if (msg.type === 'SHUTDOWN') {
          setTimeout(() => {
            mockChild.exitCode = 0;
            mockChild.emit('exit', 0, null);
            mockChild.emit('close', 0, null);
          }, 20);
        }
        return true;
      };

      const secretKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const auditChainKey = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';
      let capturedSpawnEnv = null;

      const result = await runPackagedSmoke(fakeResources, {
        skipPlatformCheck: true,
        validatePathsFn: () => ({
          nodeExe: process.execPath,
          serverIndex: path.join(serverDir, 'index.js'),
          distIndex: path.join(distDir, 'index.html'),
        }),
        validateNodeFn: () => 'v24.16.0',
        validateNativeFn: () => ({
          success: true,
          resolvedPkg: 'pkg',
          nativeBinding: 'addon.node',
        }),
        scanPollutionFn: () => [],
        loadSecretHelperFn: () => ({
          getOrCreateDesktopJwtSecret: () => secretKey,
          getOrCreateDesktopAuditChainKey: () => auditChainKey,
        }),
        getFreePortFn: async () => testPort,
        spawnFn: (_cmd, _args, opts) => {
          capturedSpawnEnv = opts?.env || null;
          return mockChild;
        },
      });

      fakeServer.close();

      expect(result.success).toBe(true);
      expect(capturedSpawnEnv?.JWT_SECRET).toBe(secretKey);
      expect(capturedSpawnEnv?.AUDIT_CHAIN_KEY).toBe(auditChainKey);
      expect(result.nodeVersion).toBe('v24.16.0');
      expect(result.exitCode).toBe(0);
      expect(result.signal).toBe(null);
      expect(result.forcedTermination).toBe(false);
      expect(result.keyDisclosed).toBe(false);
    });

    it('normalizes relative resources path at boundary and passes resolved absolute path to all downstream stages', async () => {
      // Create a test-owned fixture within process.cwd() so path.relative stays on the same drive on Windows
      const fixtureName = `temp_smoke_rel_fixture_${Date.now()}_${Math.random().toString(36).slice(2)}`;
      const absFixtureDir = path.resolve(process.cwd(), fixtureName);
      const relFixturePath = path.join('.', fixtureName);
      expect(path.isAbsolute(relFixturePath)).toBe(false);

      const serverDir = path.join(absFixtureDir, 'app.asar.unpacked', 'server');
      const distDir = path.join(absFixtureDir, 'app.asar.unpacked', 'dist');
      const distAssetsDir = path.join(distDir, 'assets');
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distAssetsDir, { recursive: true });

      const distHtml = `<!doctype html><html><head><script src="/assets/app-123.js"></script><link href="/assets/style-456.css" rel="stylesheet"></head><body><div id="root"></div></body></html>`;
      const appJs = `console.log("superpos-relative");`;
      const styleCss = `body { background: #eee; }`;

      fs.writeFileSync(path.join(distDir, 'index.html'), distHtml);
      fs.writeFileSync(path.join(distAssetsDir, 'app-123.js'), appJs);
      fs.writeFileSync(path.join(distAssetsDir, 'style-456.css'), styleCss);

      const fakeServer = http.createServer((req, res) => {
        if (req.url === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(distHtml);
        } else if (req.url === '/assets/app-123.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(appJs);
        } else if (req.url === '/assets/style-456.css') {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end(styleCss);
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      });

      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const testPort = fakeServer.address().port;

      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;
      mockChild.send = msg => {
        if (msg.type === 'SHUTDOWN') {
          setTimeout(() => {
            mockChild.exitCode = 0;
            mockChild.emit('exit', 0, null);
            mockChild.emit('close', 0, null);
          }, 20);
        }
        return true;
      };

      const secretKey = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
      const auditChainKey = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210';

      const capturedStagePaths = {
        validatePaths: null,
        validateNative: null,
        scanPollution: null,
        loadSecretHelper: null,
      };

      try {
        const result = await runPackagedSmoke(relFixturePath, {
          skipPlatformCheck: true,
          validatePathsFn: resDir => {
            capturedStagePaths.validatePaths = resDir;
            return {
              nodeExe: process.execPath,
              serverIndex: path.join(absFixtureDir, 'app.asar.unpacked', 'server', 'index.js'),
              distIndex: path.join(absFixtureDir, 'app.asar.unpacked', 'dist', 'index.html'),
            };
          },
          validateNodeFn: () => 'v24.16.0',
          validateNativeFn: (nodeExe, resDir) => {
            capturedStagePaths.validateNative = resDir;
            return {
              success: true,
              resolvedPkg: 'pkg',
              nativeBinding: 'addon.node',
            };
          },
          scanPollutionFn: resDir => {
            capturedStagePaths.scanPollution = resDir;
            return [];
          },
          loadSecretHelperFn: resDir => {
            capturedStagePaths.loadSecretHelper = resDir;
            return {
              getOrCreateDesktopJwtSecret: () => secretKey,
              getOrCreateDesktopAuditChainKey: () => auditChainKey,
            };
          },
          getFreePortFn: async () => testPort,
          spawnFn: () => mockChild,
        });

        expect(path.isAbsolute(capturedStagePaths.validatePaths)).toBe(true);
        expect(capturedStagePaths.validatePaths).toBe(absFixtureDir);

        expect(path.isAbsolute(capturedStagePaths.validateNative)).toBe(true);
        expect(capturedStagePaths.validateNative).toBe(absFixtureDir);

        expect(path.isAbsolute(capturedStagePaths.scanPollution)).toBe(true);
        expect(capturedStagePaths.scanPollution).toBe(absFixtureDir);

        expect(path.isAbsolute(capturedStagePaths.loadSecretHelper)).toBe(true);
        expect(capturedStagePaths.loadSecretHelper).toBe(absFixtureDir);

        expect(result.success).toBe(true);
        expect(result.exitCode).toBe(0);
        expect(result.keyDisclosed).toBe(false);
      } finally {
        fakeServer.close();
        if (fs.existsSync(absFixtureDir)) {
          fs.rmSync(absFixtureDir, { recursive: true, force: true });
        }
      }
    });

    it('rejects invalid or empty resources directory inputs at boundary', async () => {
      await expect(runPackagedSmoke(null)).rejects.toThrow(
        'Resources directory must be a non-empty string path.'
      );
      await expect(runPackagedSmoke(undefined)).rejects.toThrow(
        'Resources directory must be a non-empty string path.'
      );
      await expect(runPackagedSmoke('')).rejects.toThrow(
        'Resources directory must be a non-empty string path.'
      );
      await expect(runPackagedSmoke('   ')).rejects.toThrow(
        'Resources directory must be a non-empty string path.'
      );
      await expect(runPackagedSmoke(12345)).rejects.toThrow(
        'Resources directory must be a non-empty string path.'
      );
    });

    it('aborts promptly with sanitized metadata when child process exits prematurely before becoming healthy', async () => {
      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.exitCode = null;
      mockChild.kill = () => {};

      setTimeout(() => {
        mockChild.stderr.emit('data', Buffer.from('Error: Database corrupted on startup\n'));
        mockChild.exitCode = 1;
        mockChild.emit('exit', 1, null);
        mockChild.emit('close', 1, null);
      }, 50);

      await expect(
        runPackagedSmoke(tempDir, {
          skipPlatformCheck: true,
          validatePathsFn: () => ({
            nodeExe: process.execPath,
            serverIndex: 'server.js',
            distIndex: 'index.html',
          }),
          validateNodeFn: () => 'v24.16.0',
          validateNativeFn: () => ({ success: true }),
          scanPollutionFn: () => [],
          loadSecretHelperFn: () => ({
            getOrCreateDesktopJwtSecret: () =>
              '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            getOrCreateDesktopAuditChainKey: () =>
              'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
          }),
          getFreePortFn: async () => 54321,
          spawnFn: () => mockChild,
        })
      ).rejects.toThrow(/Backend process exited prematurely with exitCode=1/);
    });

    it('handles exitCode=0 with delayed close, collecting late output before close', async () => {
      const emitter = new EventEmitter();
      emitter.stdout = new EventEmitter();
      emitter.stderr = new EventEmitter();
      emitter.exitCode = null;

      const managed = new ManagedProcess(emitter);
      expect(managed.closed).toBe(false);

      // Emit exit event
      emitter.emit('exit', 0, null);
      expect(managed.closed).toBe(false);
      expect(managed.exitCode).toBe(0);

      // Late output arriving after exit but before close
      emitter.stdout.emit('data', Buffer.from('late output arriving before close\n'));
      expect(managed.allLogs).toContain('late output arriving before close');

      // Now emit close
      emitter.emit('close', 0, null);
      const res = await managed.awaitClose(1000);

      expect(managed.closed).toBe(true);
      expect(res.exitCode).toBe(0);
      expect(managed.allLogs).toContain('late output arriving before close');
    });

    it('ensures cleanup occurs only after process close is confirmed', async () => {
      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;

      let childClosedWhenCleaned = false;

      mockChild.send = msg => {
        if (msg.type === 'SHUTDOWN') {
          setTimeout(() => {
            mockChild.exitCode = 0;
            mockChild.emit('exit', 0, null);
            setTimeout(() => {
              mockChild.emit('close', 0, null);
            }, 50);
          }, 20);
        }
        return true;
      };

      const fakeResources = path.join(tempDir, 'clean-order-res');
      const distDir = path.join(fakeResources, 'app.asar.unpacked', 'dist');
      const distAssetsDir = path.join(distDir, 'assets');
      fs.mkdirSync(distAssetsDir, { recursive: true });
      const distHtml =
        '<!doctype html><html><head><script src="/assets/a.js"></script><link href="/assets/b.css"></head><body><div id="root"></div></body></html>';
      fs.writeFileSync(path.join(distDir, 'index.html'), distHtml);
      fs.writeFileSync(path.join(distAssetsDir, 'a.js'), 'console.log("a");');
      fs.writeFileSync(path.join(distAssetsDir, 'b.css'), 'body{}');

      const fakeServer = http.createServer((req, res) => {
        if (req.url === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(distHtml);
        } else if (req.url === '/assets/a.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end('console.log("a");');
        } else if (req.url === '/assets/b.css') {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end('body{}');
        }
      });
      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const port = fakeServer.address().port;

      const origRmSync = fs.rmSync;
      try {
        fs.rmSync = (targetPath, opts) => {
          if (targetPath.includes('superpos-packaged-smoke-')) {
            childClosedWhenCleaned = mockChild.exitCode !== null;
          }
          return origRmSync(targetPath, opts);
        };

        const res = await runPackagedSmoke(fakeResources, {
          skipPlatformCheck: true,
          validatePathsFn: () => ({
            nodeExe: process.execPath,
            serverIndex: 'server.js',
            distIndex: path.join(distDir, 'index.html'),
          }),
          validateNodeFn: () => 'v24.16.0',
          validateNativeFn: () => ({
            success: true,
            resolvedPkg: 'pkg',
            nativeBinding: 'addon.node',
          }),
          scanPollutionFn: () => [],
          loadSecretHelperFn: () => ({
            getOrCreateDesktopJwtSecret: () =>
              '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
            getOrCreateDesktopAuditChainKey: () =>
              'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
          }),
          getFreePortFn: async () => port,
          spawnFn: () => mockChild,
        });

        expect(res.success).toBe(true);
        expect(childClosedWhenCleaned).toBe(true);
      } finally {
        fs.rmSync = origRmSync;
        fakeServer.close();
      }
    });

    it('preserves temporary directories and fails within a bound when process close cannot be confirmed', async () => {
      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;
      mockChild.kill = () => {};
      // Intentionally never emits 'exit' or 'close'

      const fakeServer = http.createServer((req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      });
      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const port = fakeServer.address().port;

      const capturedErrors = [];
      const origError = console.error;
      console.error = (...args) => {
        capturedErrors.push(args.join(' '));
      };

      const preservedDirs = [];

      try {
        let thrownError = null;
        try {
          await runPackagedSmoke(tempDir, {
            skipPlatformCheck: true,
            validatePathsFn: () => ({
              nodeExe: process.execPath,
              serverIndex: 'server.js',
              distIndex: 'index.html',
            }),
            validateNodeFn: () => 'v24.16.0',
            validateNativeFn: () => ({ success: true }),
            scanPollutionFn: () => [],
            loadSecretHelperFn: () => ({
              getOrCreateDesktopJwtSecret: () =>
                '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
              getOrCreateDesktopAuditChainKey: () =>
                'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
            }),
            getFreePortFn: async () => port,
            spawnFn: () => mockChild,
          });
        } catch (err) {
          thrownError = err;
        }

        expect(thrownError).not.toBeNull();
        expect(thrownError.message).toMatch(
          /Process closure could not be confirmed within deadline/
        );

        // Verify the expected critical preservation diagnostic was logged
        const criticalLog = capturedErrors.find(msg =>
          msg.includes('[smoke-desktop CRITICAL]: Process closure could not be confirmed!')
        );
        expect(criticalLog).toBeDefined();
        expect(criticalLog).toContain('tempRunDir:');
        expect(criticalLog).toContain('tempUserData:');

        // Extract preserved directory paths and verify they were not deleted
        const runDirMatch = criticalLog.match(/tempRunDir:\s*([^\r\n]+)/);
        const userDataMatch = criticalLog.match(/tempUserData:\s*([^\r\n]+)/);
        expect(runDirMatch).not.toBeNull();
        expect(userDataMatch).not.toBeNull();

        const preservedRunDir = runDirMatch[1].trim();
        const preservedUserDataDir = userDataMatch[1].trim();
        preservedDirs.push(preservedRunDir, preservedUserDataDir);

        expect(fs.existsSync(preservedRunDir)).toBe(true);
        expect(fs.existsSync(preservedUserDataDir)).toBe(true);
      } finally {
        console.error = origError;
        fakeServer.close();

        // Safely clean up the preserved temporary test directories after assertions
        for (const dir of preservedDirs) {
          try {
            if (fs.existsSync(dir)) {
              fs.rmSync(dir, { recursive: true, force: true });
            }
          } catch {
            /* ignore test cleanup errors */
          }
        }
      }
    });

    it('prevents failure-path disclosure when premature-exit logs contain a synthetic secret', async () => {
      const syntheticSecret = 'top-secret-token-do-not-leak-987654321';
      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.exitCode = null;
      mockChild.kill = () => {};

      setTimeout(() => {
        mockChild.stderr.emit(
          'data',
          Buffer.from(
            `FATAL CRASH: dumping environment JWT_SECRET=${syntheticSecret} stack trace...\n`
          )
        );
        mockChild.exitCode = 1;
        mockChild.emit('exit', 1, null);
        mockChild.emit('close', 1, null);
      }, 30);

      const capturedConsole = [];
      const origLog = console.log;
      const origErr = console.error;
      const origWarn = console.warn;
      console.log = (...args) => capturedConsole.push(args.join(' '));
      console.error = (...args) => capturedConsole.push(args.join(' '));
      console.warn = (...args) => capturedConsole.push(args.join(' '));

      try {
        let thrownError = null;
        try {
          await runPackagedSmoke(tempDir, {
            skipPlatformCheck: true,
            validatePathsFn: () => ({
              nodeExe: process.execPath,
              serverIndex: 'server.js',
              distIndex: 'index.html',
            }),
            validateNodeFn: () => 'v24.16.0',
            validateNativeFn: () => ({ success: true }),
            scanPollutionFn: () => [],
            loadSecretHelperFn: () => ({
              getOrCreateDesktopJwtSecret: () =>
                '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
              getOrCreateDesktopAuditChainKey: () =>
                'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
            }),
            getFreePortFn: async () => 54321,
            spawnFn: () => mockChild,
          });
        } catch (e) {
          thrownError = e;
        }

        expect(thrownError).not.toBeNull();
        expect(thrownError.message).toMatch(
          /Backend process exited prematurely with exitCode=1, signal=none/
        );
        expect(thrownError.message).not.toContain(syntheticSecret);

        const allCapturedText = capturedConsole.join('\n');
        expect(allCapturedText).not.toContain(syntheticSecret);
      } finally {
        console.log = origLog;
        console.error = origErr;
        console.warn = origWarn;
      }
    });

    it('prevents overall success announcement if required cleanup fails', async () => {
      const fakeResources = path.join(tempDir, 'cleanup-fail-resources');
      const distDir = path.join(fakeResources, 'app.asar.unpacked', 'dist');
      const distAssetsDir = path.join(distDir, 'assets');
      fs.mkdirSync(distAssetsDir, { recursive: true });

      const distHtml = `<!doctype html><html><head><script src="/assets/app.js"></script><link href="/assets/style.css" rel="stylesheet"></head><body><div id="root"></div></body></html>`;
      fs.writeFileSync(path.join(distDir, 'index.html'), distHtml);
      fs.writeFileSync(path.join(distAssetsDir, 'app.js'), 'console.log(1);');
      fs.writeFileSync(path.join(distAssetsDir, 'style.css'), 'body{}');

      const fakeServer = http.createServer((req, res) => {
        if (req.url === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(distHtml);
        } else if (req.url === '/assets/app.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end('console.log(1);');
        } else if (req.url === '/assets/style.css') {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end('body{}');
        }
      });
      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const testPort = fakeServer.address().port;

      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;
      mockChild.send = msg => {
        if (msg.type === 'SHUTDOWN') {
          setTimeout(() => {
            mockChild.exitCode = 0;
            mockChild.emit('exit', 0, null);
            mockChild.emit('close', 0, null);
          }, 10);
        }
        return true;
      };

      const origRmSync = fs.rmSync;
      const capturedConsole = [];
      const origLog = console.log;
      console.log = (...args) => capturedConsole.push(args.join(' '));

      try {
        // Simulate locked directory throwing on deletion of test directories
        fs.rmSync = (p, opts) => {
          if (typeof p === 'string' && p.includes('superpos-packaged-smoke-')) {
            throw new Error('EBUSY: resource busy or locked');
          }
          return origRmSync(p, opts);
        };

        await expect(
          runPackagedSmoke(fakeResources, {
            skipPlatformCheck: true,
            validatePathsFn: () => ({
              nodeExe: process.execPath,
              serverIndex: 'server.js',
              distIndex: path.join(distDir, 'index.html'),
            }),
            validateNodeFn: () => 'v24.16.0',
            validateNativeFn: () => ({
              success: true,
              resolvedPkg: 'pkg',
              nativeBinding: 'addon.node',
            }),
            scanPollutionFn: () => [],
            loadSecretHelperFn: () => ({
              getOrCreateDesktopJwtSecret: () =>
                '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
              getOrCreateDesktopAuditChainKey: () =>
                'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
            }),
            getFreePortFn: async () => testPort,
            spawnFn: () => mockChild,
          })
        ).rejects.toThrow(/Smoke test temporary resource cleanup failed/);

        const allLogs = capturedConsole.join('\n');
        expect(allLogs).not.toContain('ALL PACKAGED DESKTOP SMOKE CHECKS PASSED');
      } finally {
        fs.rmSync = origRmSync;
        console.log = origLog;
        fakeServer.close();
      }
    });

    it('fails closed and reports security failure if secret key is disclosed in logs', async () => {
      const secretKey = 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef';

      const fakeResources = path.join(tempDir, 'leak-test-resources');
      const distDir = path.join(fakeResources, 'app.asar.unpacked', 'dist');
      const distAssetsDir = path.join(distDir, 'assets');
      fs.mkdirSync(distAssetsDir, { recursive: true });

      const distHtml = `<!doctype html><html><head><script src="/assets/test.js"></script><link href="/assets/test.css" rel="stylesheet"></head><body><div id="root"></div></body></html>`;
      const appJs = `console.log("leak-test");`;
      const styleCss = `body { margin: 0; }`;

      const distIndexPath = path.join(distDir, 'index.html');
      fs.writeFileSync(distIndexPath, distHtml);
      fs.writeFileSync(path.join(distAssetsDir, 'test.js'), appJs);
      fs.writeFileSync(path.join(distAssetsDir, 'test.css'), styleCss);

      const fakeServer = http.createServer((req, res) => {
        if (req.url === '/api/health') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ status: 'ok' }));
        } else if (req.url === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(distHtml);
        } else if (req.url === '/assets/test.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript' });
          res.end(appJs);
        } else if (req.url === '/assets/test.css') {
          res.writeHead(200, { 'Content-Type': 'text/css' });
          res.end(styleCss);
        } else {
          res.writeHead(404);
          res.end('Not Found');
        }
      });
      await new Promise(r => fakeServer.listen(0, '127.0.0.1', r));
      const testPort = fakeServer.address().port;

      const mockChild = new EventEmitter();
      mockChild.stdout = new EventEmitter();
      mockChild.stderr = new EventEmitter();
      mockChild.connected = true;
      mockChild.exitCode = null;
      mockChild.send = msg => {
        if (msg.type === 'SHUTDOWN') {
          // Disclose synthetic key in stdout before closing
          mockChild.stdout.emit('data', Buffer.from(`Config loaded with key: ${secretKey}\n`));
          setTimeout(() => {
            mockChild.exitCode = 0;
            mockChild.emit('exit', 0, null);
            mockChild.emit('close', 0, null);
          }, 20);
        }
        return true;
      };

      try {
        await expect(
          runPackagedSmoke(fakeResources, {
            skipPlatformCheck: true,
            validatePathsFn: () => ({
              nodeExe: process.execPath,
              serverIndex: 'server.js',
              distIndex: distIndexPath,
            }),
            validateNodeFn: () => 'v24.16.0',
            validateNativeFn: () => ({
              success: true,
              resolvedPkg: 'pkg',
              nativeBinding: 'addon.node',
            }),
            scanPollutionFn: () => [],
            loadSecretHelperFn: () => ({
              getOrCreateDesktopJwtSecret: () => secretKey,
              getOrCreateDesktopAuditChainKey: () =>
                'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210',
            }),
            getFreePortFn: async () => testPort,
            spawnFn: () => mockChild,
          })
        ).rejects.toThrow(/Security failure: generated JWT secret was disclosed/);
      } finally {
        fakeServer.close();
      }
    });
  });

  describe('F. CLI execution hooks smoke contract', () => {
    it('--validate-paths hook exits 0 on valid and 1 on invalid', () => {
      const resInvalid = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--validate-paths', path.join(tempDir, 'nonexistent')],
        { encoding: 'utf8' }
      );
      expect(resInvalid.status).toBe(1);

      const binDir = path.join(tempDir, 'bin');
      const serverDir = path.join(tempDir, 'app.asar.unpacked', 'server');
      const distDir = path.join(tempDir, 'app.asar.unpacked', 'dist');
      fs.mkdirSync(binDir, { recursive: true });
      fs.mkdirSync(serverDir, { recursive: true });
      fs.mkdirSync(distDir, { recursive: true });
      fs.writeFileSync(path.join(binDir, 'node.exe'), 'mock');
      fs.writeFileSync(path.join(serverDir, 'index.js'), '// server');
      fs.writeFileSync(path.join(distDir, 'index.html'), '<html/>');

      const resValid = spawnSync(process.execPath, [SMOKE_SCRIPT, '--validate-paths', tempDir], {
        encoding: 'utf8',
      });
      expect(resValid.status).toBe(0);
      expect(resValid.stdout).toContain('OK');
    });

    it('--assert-shutdown hook exits 0 on valid and 1 on forced or nonzero', () => {
      const resOk = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--assert-shutdown', '0', 'null', 'false'],
        { encoding: 'utf8' }
      );
      expect(resOk.status).toBe(0);

      const resFail = spawnSync(
        process.execPath,
        [SMOKE_SCRIPT, '--assert-shutdown', '1', 'null', 'false'],
        { encoding: 'utf8' }
      );
      expect(resFail.status).toBe(1);
    });

    it('P0-2: server/.env.example and scripts/start-superpos.bat document AUDIT_CHAIN_KEY for production boot', () => {
      const envExample = fs.readFileSync(path.resolve(__dirname, '../server/.env.example'), 'utf8');
      expect(envExample).toMatch(/^JWT_SECRET=/m);
      expect(envExample).toMatch(/^AUDIT_CHAIN_KEY=/m);
      const match = envExample.match(/^AUDIT_CHAIN_KEY=["']?([^"'\r\n]+)["']?/m);
      expect(match?.[1]?.trim().length ?? 0).toBeGreaterThanOrEqual(32);

      const batScript = fs.readFileSync(
        path.resolve(__dirname, '../scripts/start-superpos.bat'),
        'utf8'
      );
      expect(batScript).toContain('AUDIT_CHAIN_KEY');
    });
  });
});
