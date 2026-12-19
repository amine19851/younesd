import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import vm from 'vm';
import { Writable } from 'stream';
import { execFileSync } from 'child_process';
import {
  getSecretPath,
  getAuditChainKeyPath,
  getEncryptedAuditChainKeyPath,
  validateSecret,
  getOrCreateDesktopJwtSecret,
  getOrCreateDesktopAuditChainKey,
} from '../electron-secret-helper.cjs';

describe('electron-secret-helper', () => {
  let tempBaseDir;

  beforeEach(() => {
    tempBaseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-secret-test-'));
  });

  afterEach(() => {
    if (tempBaseDir && fs.existsSync(tempBaseDir)) {
      try {
        fs.rmSync(tempBaseDir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    vi.restoreAllMocks();
  });

  describe('getSecretPath', () => {
    it('resolves <userData>/secrets/jwt.key and never <userData>/data/secrets/jwt.key', () => {
      const resolved = getSecretPath(tempBaseDir);
      const expected = path.join(tempBaseDir, 'secrets', 'jwt.key');
      expect(resolved === expected).toBe(true);
      expect(resolved.includes(path.join('data', 'secrets'))).toBe(false);
    });

    it('fails closed when userDataDir is invalid or empty', () => {
      expect(() => getSecretPath('')).toThrow();
      expect(() => getSecretPath(null)).toThrow();
      expect(() => getSecretPath(undefined)).toThrow();
    });
  });

  describe('validateSecret', () => {
    it('accepts valid 64-character lowercase hex secret with surrounding whitespace', () => {
      const hex64 = 'a'.repeat(64);
      const result = validateSecret(`  \n${hex64}\r\n  `);
      expect(result.length === 64).toBe(true);
      expect(result === hex64).toBe(true);
    });

    it('rejects empty secret', () => {
      expect(() => validateSecret('')).toThrow(/malformed/);
      expect(() => validateSecret('   \n  ')).toThrow(/malformed/);
    });

    it('rejects short or long hex secrets', () => {
      expect(() => validateSecret('a'.repeat(63))).toThrow(/malformed/);
      expect(() => validateSecret('a'.repeat(65))).toThrow(/malformed/);
    });

    it('rejects non-hexadecimal characters', () => {
      const nonHex = 'z'.repeat(64);
      expect(() => validateSecret(nonHex)).toThrow(/malformed/);
    });
  });

  describe('getOrCreateDesktopJwtSecret persistence and lifecycle', () => {
    it('1. First call creates the expected path and a 64-character hex key', () => {
      const expectedPath = getSecretPath(tempBaseDir);
      expect(fs.existsSync(expectedPath)).toBe(false);

      const secret = getOrCreateDesktopJwtSecret(tempBaseDir);

      expect(typeof secret === 'string').toBe(true);
      expect(secret.length === 64).toBe(true);
      expect(/^[0-9a-fA-F]{64}$/.test(secret)).toBe(true);
      expect(fs.existsSync(expectedPath)).toBe(true);

      const fileContent = fs.readFileSync(expectedPath, 'utf8').trim();
      expect(fileContent === secret).toBe(true);
    });

    it('2. Later calls reuse exactly the same key without overwriting it', () => {
      const expectedPath = getSecretPath(tempBaseDir);

      const secret1 = getOrCreateDesktopJwtSecret(tempBaseDir);
      const stat1 = fs.statSync(expectedPath);

      const secret2 = getOrCreateDesktopJwtSecret(tempBaseDir);
      const stat2 = fs.statSync(expectedPath);

      expect(secret1 === secret2).toBe(true);
      expect(stat1.mtimeMs === stat2.mtimeMs).toBe(true);
    });

    it('3. An independently invoked helper process reuses that key', () => {
      const secret1 = getOrCreateDesktopJwtSecret(tempBaseDir);

      const helperPath = path.resolve(__dirname, '..', 'electron-secret-helper.cjs');
      const script = `
        const { getOrCreateDesktopJwtSecret } = require(${JSON.stringify(helperPath)});
        const secret = getOrCreateDesktopJwtSecret(${JSON.stringify(tempBaseDir)});
        process.stdout.write(secret);
      `;

      const output = execFileSync(process.execPath, ['-e', script], {
        encoding: 'utf8',
      }).trim();

      expect(output.length === 64).toBe(true);
      expect(output === secret1).toBe(true);
    });

    it('4. An existing valid key is preserved without rotation', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const secretsDir = path.dirname(keyPath);
      fs.mkdirSync(secretsDir, { recursive: true });

      const customHex = 'f'.repeat(64);
      fs.writeFileSync(keyPath, `  ${customHex}\n  `, { flag: 'w' });

      const secret = getOrCreateDesktopJwtSecret(tempBaseDir);
      expect(secret === customHex).toBe(true);

      const persisted = fs.readFileSync(keyPath, 'utf8').trim();
      expect(persisted === customHex).toBe(true);
    });

    it('5. Empty/malformed existing keys fail without replacement or silent rotation', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const secretsDir = path.dirname(keyPath);
      fs.mkdirSync(secretsDir, { recursive: true });

      fs.writeFileSync(keyPath, 'bad-secret-data', { flag: 'w' });

      expect(() => getOrCreateDesktopJwtSecret(tempBaseDir)).toThrow(/malformed/);

      const stillBad = fs.readFileSync(keyPath, 'utf8');
      expect(stillBad === 'bad-secret-data').toBe(true);
    });

    it('6. Read failures propagate rather than producing a fallback', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const secretsDir = path.dirname(keyPath);
      fs.mkdirSync(secretsDir, { recursive: true });
      fs.writeFileSync(keyPath, 'e'.repeat(64));

      const originalReadFileSync = fs.readFileSync;
      const readSpy = vi.spyOn(fs, 'readFileSync').mockImplementation((p, ...args) => {
        if (p === keyPath) {
          const err = new Error('Permission denied');
          err.code = 'EACCES';
          throw err;
        }
        return originalReadFileSync(p, ...args);
      });

      expect(() => getOrCreateDesktopJwtSecret(tempBaseDir)).toThrow(/Failed to read/);
      readSpy.mockRestore();
    });

    it('7. Non-EEXIST write errors fail closed and throw rather than returning an ephemeral secret', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const originalWriteFileSync = fs.writeFileSync;
      const writeSpy = vi.spyOn(fs, 'writeFileSync').mockImplementation((p, content, options) => {
        if (p === keyPath) {
          const err = new Error('Disk write I/O failure');
          err.code = 'EIO';
          throw err;
        }
        return originalWriteFileSync(p, content, options);
      });

      expect(() => getOrCreateDesktopJwtSecret(tempBaseDir)).toThrow(
        /Failed to persist desktop JWT secret/
      );
      expect(fs.existsSync(keyPath)).toBe(false);
      writeSpy.mockRestore();
    });

    it('8. Exclusive-create collision reuses the existing valid key', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const validSecret = 'c'.repeat(64);

      const originalWriteFileSync = fs.writeFileSync;
      vi.spyOn(fs, 'writeFileSync').mockImplementation((p, content, options) => {
        if (p === keyPath) {
          originalWriteFileSync(p, validSecret + '\n', { flag: 'w' });
          const err = new Error('File already exists');
          err.code = 'EEXIST';
          throw err;
        }
        return originalWriteFileSync(p, content, options);
      });

      const secret = getOrCreateDesktopJwtSecret(tempBaseDir);
      expect(secret === validSecret).toBe(true);
    });

    it('9. Requested permissions: directory requested with mode 0700 and file with mode 0600 and flag wx', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const secretsDir = path.dirname(keyPath);

      let capturedMkdirOptions;
      const originalMkdirSync = fs.mkdirSync;
      const mkdirSpy = vi.spyOn(fs, 'mkdirSync').mockImplementation((p, options) => {
        if (p === secretsDir) {
          capturedMkdirOptions = options;
        }
        return originalMkdirSync(p, options);
      });

      let capturedWriteOptions;
      const originalWriteFileSync = fs.writeFileSync;
      const writeSpy = vi.spyOn(fs, 'writeFileSync').mockImplementation((p, content, options) => {
        if (p === keyPath) {
          capturedWriteOptions = options;
        }
        return originalWriteFileSync(p, content, options);
      });

      getOrCreateDesktopJwtSecret(tempBaseDir);

      // Verify explicit requested options on all platforms
      expect(Boolean(capturedMkdirOptions)).toBe(true);
      expect(capturedMkdirOptions.recursive).toBe(true);
      expect(capturedMkdirOptions.mode).toBe(0o700);

      expect(Boolean(capturedWriteOptions)).toBe(true);
      expect(capturedWriteOptions.flag).toBe('wx');
      expect(capturedWriteOptions.mode).toBe(0o600);

      // Actual POSIX stat assertions are platform-conditional.
      // Note: POSIX mode bits are not enforced by Windows filesystem ACLs.
      if (process.platform !== 'win32') {
        const fileStat = fs.statSync(keyPath);
        const dirStat = fs.statSync(secretsDir);
        expect((fileStat.mode & 0o777) === 0o600).toBe(true);
        expect((dirStat.mode & 0o777) === 0o700).toBe(true);
      } else {
        expect(fs.existsSync(keyPath)).toBe(true);
        expect(fs.existsSync(secretsDir)).toBe(true);
      }

      mkdirSpy.mockRestore();
      writeSpy.mockRestore();
    });
  });

  describe('getOrCreateDesktopAuditChainKey persistence and isolation', () => {
    it('creates an independent persistent 64-hex key at <userData>/secrets/audit_chain.key', () => {
      const jwtPath = getSecretPath(tempBaseDir);
      const auditPath = getAuditChainKeyPath(tempBaseDir);
      const encAuditPath = getEncryptedAuditChainKeyPath(tempBaseDir);

      expect(auditPath).toBe(path.join(tempBaseDir, 'secrets', 'audit_chain.key'));
      expect(encAuditPath).toBe(path.join(tempBaseDir, 'secrets', 'audit_chain.key.enc'));
      expect(fs.existsSync(jwtPath)).toBe(false);
      expect(fs.existsSync(auditPath)).toBe(false);

      const jwtSecret = getOrCreateDesktopJwtSecret(tempBaseDir);
      const auditKey1 = getOrCreateDesktopAuditChainKey(tempBaseDir);
      const auditKey2 = getOrCreateDesktopAuditChainKey(tempBaseDir);

      expect(auditKey1).toMatch(/^[0-9a-fA-F]{64}$/);
      expect(auditKey1).toBe(auditKey2);
      expect(auditKey1).not.toBe(jwtSecret);
      expect(fs.existsSync(auditPath)).toBe(true);
    });
  });

  describe('electron-main.cjs startup path integration (VM execution)', () => {
    function executeElectronMain({
      isPackaged,
      inheritedEnv = {},
      mockHelperImpl = null,
      mockAuditHelperImpl = null,
    }) {
      return new Promise(resolve => {
        const electronMainPath = path.resolve(__dirname, '..', 'electron-main.cjs');
        const code = fs.readFileSync(electronMainPath, 'utf8');

        let secretHelperCallArg = null;
        let secretHelperCalled = false;
        let auditHelperCallArg = null;
        let auditHelperCalled = false;
        const defaultSecret = 'b'.repeat(64);
        const defaultAuditChainKey = 'e'.repeat(64);

        const helperMock = {
          getOrCreateDesktopJwtSecret: vi.fn(arg => {
            secretHelperCalled = true;
            secretHelperCallArg = arg;
            if (mockHelperImpl) {
              return mockHelperImpl(arg);
            }
            return defaultSecret;
          }),
          getOrCreateDesktopAuditChainKey: vi.fn(arg => {
            auditHelperCalled = true;
            auditHelperCallArg = arg;
            if (mockAuditHelperImpl) {
              return mockAuditHelperImpl(arg);
            }
            return defaultAuditChainKey;
          }),
        };

        const spawnCalls = [];
        const mockChild = {
          stdout: { pipe: vi.fn() },
          stderr: { pipe: vi.fn() },
          on: vi.fn(),
          kill: vi.fn(),
          once: vi.fn(),
          connected: false,
        };

        const mockSpawn = vi.fn((cmd, args, opts) => {
          spawnCalls.push({ cmd, args, opts });
          return mockChild;
        });

        const mockApp = {
          isPackaged,
          getPath: vi.fn(name => {
            if (name === 'userData') return tempBaseDir;
            return path.join(tempBaseDir, name);
          }),
          requestSingleInstanceLock: vi.fn(() => true),
          whenReady: vi.fn(() => Promise.resolve()),
          on: vi.fn(),
          quit: vi.fn(),
        };

        class MockBrowserWindow {
          constructor() {
            this.webContents = { openDevTools: vi.fn() };
          }
          loadURL = vi.fn();
          once = vi.fn();
          on = vi.fn();
          show = vi.fn();
          maximize = vi.fn();
          static getAllWindows() {
            return [];
          }
        }

        const mockHttp = {
          get: vi.fn((url, cb) => {
            cb({ statusCode: 200 });
            return {
              on: vi.fn(),
              setTimeout: vi.fn(),
              destroy: vi.fn(),
            };
          }),
        };

        const capturedConsole = {
          log: vi.fn(),
          warn: vi.fn(),
          error: vi.fn(),
        };

        const capturedLogChunks = [];
        const mockLogStream = new Writable({
          write(chunk, encoding, callback) {
            capturedLogChunks.push(chunk.toString());
            callback();
          },
        });

        const mockedFs = {
          ...fs,
          createWriteStream: vi.fn((filePath, opts) => {
            if (typeof filePath === 'string' && filePath.endsWith('backend.log')) {
              return mockLogStream;
            }
            return fs.createWriteStream(filePath, opts);
          }),
        };

        const sandbox = {
          require: id => {
            if (id === 'electron') return { app: mockApp, BrowserWindow: MockBrowserWindow };
            if (id === 'child_process') return { spawn: mockSpawn };
            if (id === 'http') return mockHttp;
            if (id === 'fs') return mockedFs;
            if (id === './electron-db-helper.cjs') return require('../electron-db-helper.cjs');
            if (id === './electron-secret-helper.cjs') return helperMock;
            if (id === './electron-ipc-auth-helper.cjs')
              return require('../electron-ipc-auth-helper.cjs');
            if (id === 'electron-updater') throw new Error('electron-updater not available');
            return require(id);
          },
          process: {
            ...process,
            platform: process.platform,
            env: {
              PORT: '3000',
              ...inheritedEnv,
            },
            resourcesPath: path.join(tempBaseDir, 'resources'),
          },
          __dirname: path.resolve(__dirname, '..'),
          __filename: electronMainPath,
          console: capturedConsole,
          setTimeout,
          clearTimeout,
          Buffer,
          Date,
          Promise,
          encodeURIComponent,
        };

        vm.createContext(sandbox);
        vm.runInContext(code, sandbox);

        setImmediate(() => {
          resolve({
            secretHelperCalled,
            secretHelperCallArg,
            auditHelperCalled,
            auditHelperCallArg,
            spawnCalls,
            capturedConsole,
            mockApp,
            defaultSecret,
            defaultAuditChainKey,
            capturedLogOutput: capturedLogChunks.join(''),
          });
        });
      });
    }

    it('1. Packaged startup calls both secret helpers with base userData and injects JWT_SECRET and AUDIT_CHAIN_KEY into spawn', async () => {
      const syntheticInheritedSecret = 'c'.repeat(64);
      const syntheticInheritedAudit = 'a'.repeat(64);
      const result = await executeElectronMain({
        isPackaged: true,
        inheritedEnv: {
          JWT_SECRET: syntheticInheritedSecret,
          AUDIT_CHAIN_KEY: syntheticInheritedAudit,
        },
      });

      // Assert both secret helpers were called with base userData directory
      expect(result.secretHelperCalled).toBe(true);
      expect(result.secretHelperCallArg === tempBaseDir).toBe(true);
      expect(result.auditHelperCalled).toBe(true);
      expect(result.auditHelperCallArg === tempBaseDir).toBe(true);

      // Assert spawn was executed with both helper keys, overriding inherited secrets
      expect(result.spawnCalls.length === 1).toBe(true);
      const spawnedEnv = result.spawnCalls[0].opts.env;
      expect(typeof spawnedEnv.JWT_SECRET === 'string').toBe(true);
      expect(spawnedEnv.JWT_SECRET === result.defaultSecret).toBe(true);
      expect(spawnedEnv.JWT_SECRET !== syntheticInheritedSecret).toBe(true);
      expect(typeof spawnedEnv.AUDIT_CHAIN_KEY === 'string').toBe(true);
      expect(spawnedEnv.AUDIT_CHAIN_KEY === result.defaultAuditChainKey).toBe(true);
      expect(spawnedEnv.AUDIT_CHAIN_KEY !== syntheticInheritedAudit).toBe(true);
      expect(spawnedEnv.NODE_ENV === 'production').toBe(true);
    });

    it('2. Development startup does not call secret helpers and preserves inherited environment behavior', async () => {
      const devSyntheticSecret = 'd'.repeat(64);
      const result = await executeElectronMain({
        isPackaged: false,
        inheritedEnv: { JWT_SECRET: devSyntheticSecret },
      });

      // Assert secret helpers were NEVER called in development mode
      expect(result.secretHelperCalled).toBe(false);
      expect(result.secretHelperCallArg === null).toBe(true);
      expect(result.auditHelperCalled).toBe(false);
      expect(result.auditHelperCallArg === null).toBe(true);

      // Assert spawn preserves inherited environment and NODE_ENV is development
      expect(result.spawnCalls.length === 1).toBe(true);
      const spawnedEnv = result.spawnCalls[0].opts.env;
      expect(spawnedEnv.JWT_SECRET === devSyntheticSecret).toBe(true);
      expect(spawnedEnv.NODE_ENV === 'development').toBe(true);
    });

    it('3. Helper failure in packaged mode prevents backend spawn and produces no secret disclosure', async () => {
      const result = await executeElectronMain({
        isPackaged: true,
        mockHelperImpl: () => {
          throw new Error('Storage device write-protected or unreadable');
        },
      });

      // Assert secret helper was invoked and threw
      expect(result.secretHelperCalled).toBe(true);

      // Assert backend spawn was PREVENTED
      expect(result.spawnCalls.length === 0).toBe(true);

      // Assert error logged without secret disclosure
      expect(result.capturedConsole.error).toHaveBeenCalled();
      const loggedErrorText = result.capturedConsole.error.mock.calls.flat().join(' ');
      expect(loggedErrorText.includes('Storage device write-protected or unreadable')).toBe(true);
      expect(loggedErrorText.includes(result.defaultSecret)).toBe(false);

      // Assert synthetic log output captured error and does not expose secret
      expect(
        result.capturedLogOutput.includes('Storage device write-protected or unreadable')
      ).toBe(true);
      expect(result.capturedLogOutput.includes(result.defaultSecret)).toBe(false);
    });

    it('4. Audit chain key helper failure in packaged mode prevents backend spawn and never discloses keys', async () => {
      const result = await executeElectronMain({
        isPackaged: true,
        mockAuditHelperImpl: () => {
          throw new Error('Audit key storage locked');
        },
      });

      expect(result.secretHelperCalled).toBe(true);
      expect(result.auditHelperCalled).toBe(true);
      expect(result.spawnCalls.length).toBe(0);
      expect(result.capturedConsole.error).toHaveBeenCalled();
      const loggedErrorText = result.capturedConsole.error.mock.calls.flat().join(' ');
      expect(loggedErrorText).toContain('Audit key storage locked');
      expect(loggedErrorText).not.toContain(result.defaultSecret);
      expect(loggedErrorText).not.toContain(result.defaultAuditChainKey);
      expect(result.capturedLogOutput).toContain('Audit key storage locked');
    });
  });
});
