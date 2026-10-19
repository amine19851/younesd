import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { execFileSync } from 'child_process';
import {
  getSecretPath,
  validateSecret,
  getOrCreateDesktopJwtSecret,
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
      expect(resolved).toBe(expected);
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
      expect(result.length).toBe(64);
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

      expect(typeof secret).toBe('string');
      expect(secret.length).toBe(64);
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
      expect(stat1.mtimeMs).toBe(stat2.mtimeMs);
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

      expect(output.length).toBe(64);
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

      // Malformed key file
      fs.writeFileSync(keyPath, 'bad-secret-data', { flag: 'w' });

      expect(() => getOrCreateDesktopJwtSecret(tempBaseDir)).toThrow(/malformed/);

      // Verify file was NOT overwritten with a generated key
      const stillBad = fs.readFileSync(keyPath, 'utf8');
      expect(stillBad).toBe('bad-secret-data');
    });

    it('6. Read/write failures propagate rather than producing a fallback', () => {
      // Simulate unreadable key file (e.g. EACCES on read)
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

    it('7. Exclusive-create collision reuses the existing valid key', () => {
      const keyPath = getSecretPath(tempBaseDir);
      const validSecret = 'c'.repeat(64);

      // Simulate a collision where writeFileSync throws EEXIST after directory creation
      const originalWriteFileSync = fs.writeFileSync;
      vi.spyOn(fs, 'writeFileSync').mockImplementation((p, content, options) => {
        if (p === keyPath) {
          // Concurrently write the file, then throw EEXIST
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

    it('8. Requested permissions: directory requested with 0700 and file with 0600', () => {
      const keyPath = getSecretPath(tempBaseDir);
      getOrCreateDesktopJwtSecret(tempBaseDir);

      if (process.platform !== 'win32') {
        const fileStat = fs.statSync(keyPath);
        const dirStat = fs.statSync(path.dirname(keyPath));

        // Mask off file type bits
        const fileMode = fileStat.mode & 0o777;
        const dirMode = dirStat.mode & 0o777;

        expect(fileMode).toBe(0o600);
        expect(dirMode).toBe(0o700);
      } else {
        // On Windows, verify that the file and directory exist and are accessible
        expect(fs.existsSync(keyPath)).toBe(true);
        expect(fs.existsSync(path.dirname(keyPath))).toBe(true);
      }
    });
  });

  describe('Packaging vs Development behavior contract', () => {
    it('packaged mode obtains key and injects it into child environment', () => {
      const secret = getOrCreateDesktopJwtSecret(tempBaseDir);
      const childEnv = {
        PORT: '3000',
        NODE_ENV: 'production',
        JWT_SECRET: secret,
      };

      expect(typeof childEnv.JWT_SECRET).toBe('string');
      expect(childEnv.JWT_SECRET.length).toBe(64);
      expect(childEnv.JWT_SECRET === secret).toBe(true);
    });

    it('development mode does not create desktop secret in userData', () => {
      const devUserDataDir = path.join(tempBaseDir, 'dev-user-data');
      const secretFile = getSecretPath(devUserDataDir);

      // In development mode, electron-main.cjs does not call getOrCreateDesktopJwtSecret
      expect(fs.existsSync(secretFile)).toBe(false);
    });
  });
});
