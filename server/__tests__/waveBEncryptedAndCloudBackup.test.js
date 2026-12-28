import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import Database from 'better-sqlite3';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { app } from '../index.js';
import { db } from '../db.js';
import {
  encryptBackupFile,
  decryptBackupFile,
  isEncryptedBackupFile,
} from '../services/backupCrypto.js';
import { signAwsV4Request, uploadFileToS3Compatible } from '../services/s3UploadService.js';
import { runBackup, waitForOffsiteIdle, getBackupStatus } from '../services/backupService.js';

const tempDirs = [];
function mkTmp(prefix) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

const OFFSITE_SETTING_KEYS = [
  'offsiteBackupDir',
  'offsiteEncryptionEnabled',
  'offsiteEncryptionPassword',
  'cloudBackupProvider',
  'cloudBackupEndpoint',
  'cloudBackupBucket',
  'cloudBackupRegion',
  'cloudBackupAccessKey',
  'cloudBackupSecretKey',
];

function clearOffsiteSettings() {
  const ph = OFFSITE_SETTING_KEYS.map(() => '?').join(',');
  db.prepare(`DELETE FROM settings WHERE key IN (${ph})`).run(...OFFSITE_SETTING_KEYS);
}

describe('Wave B: Encrypted Offsite Backup (AES-256-GCM) & Cloud S3/R2 Integration', () => {
  beforeEach(() => {
    clearOffsiteSettings();
  });

  afterEach(() => {
    clearOffsiteSettings();
    vi.restoreAllMocks();
  });

  afterAll(() => {
    for (const d of tempDirs) {
      try {
        fs.rmSync(d, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  });

  it('encryptBackupFile & decryptBackupFile round-trip cleanly and reject wrong password or tampered data', async () => {
    const dir = mkTmp('wb-crypto-');
    const src = path.join(dir, 'sample.db');
    const enc = path.join(dir, 'sample.db.spbak');
    const dec = path.join(dir, 'restored.db');
    const decFail = path.join(dir, 'restored-fail.db');

    const payload = Buffer.from('SQLite-test-payload-superpos-1234567890', 'utf8');
    fs.writeFileSync(src, payload);

    await encryptBackupFile(src, enc, 'SuperSecretPass2026!');
    expect(await isEncryptedBackupFile(src)).toBe(false);
    expect(await isEncryptedBackupFile(enc)).toBe(true);

    await decryptBackupFile(enc, dec, 'SuperSecretPass2026!');
    expect(fs.readFileSync(dec).equals(payload)).toBe(true);

    // Wrong password must fail and remove partial output
    await expect(decryptBackupFile(enc, decFail, 'WrongPass999')).rejects.toThrow();
    expect(fs.existsSync(decFail)).toBe(false);

    // Tampered ciphertext must fail authentication tag verification
    const buf = fs.readFileSync(enc);
    buf[40] = buf[40] ^ 0xff;
    fs.writeFileSync(enc, buf);
    await expect(decryptBackupFile(enc, decFail, 'SuperSecretPass2026!')).rejects.toThrow();
    expect(fs.existsSync(decFail)).toBe(false);
  });

  it('masks offsite & cloud secrets in GET /api/settings and syncs encrypted .spbak to DB offsiteBackupDir', async () => {
    const localDir = process.env.DATABASE_DIR;
    const offsiteDir = mkTmp('wb-offsite-enc-');

    const saveRes = await request(app).post('/api/settings').set('x-test-role', 'admin').send({
      offsiteBackupDir: offsiteDir,
      offsiteEncryptionEnabled: true,
      offsiteEncryptionPassword: 'MyStoreBackupPassword#1',
      cloudBackupProvider: 'none',
      cloudBackupAccessKey: 'AKIA_TEST_ACCESS',
      cloudBackupSecretKey: 'SECRET_KEY_VALUE',
    });
    expect(saveRes.status).toBe(200);

    // Secrets must NEVER be returned in plaintext via GET /api/settings
    const getRes = await request(app).get('/api/settings').set('x-test-role', 'admin');
    expect(getRes.status).toBe(200);
    expect(getRes.body.settings.offsiteBackupDir).toBe(offsiteDir);
    expect(getRes.body.settings.offsiteEncryptionPassword).toBeUndefined();
    expect(getRes.body.settings.cloudBackupAccessKey).toBeUndefined();
    expect(getRes.body.settings.cloudBackupSecretKey).toBeUndefined();
    expect(getRes.body.settings._secrets.offsiteEncryptionPassword_set).toBe(true);
    expect(getRes.body.settings._secrets.cloudBackupAccessKey_set).toBe(true);
    expect(getRes.body.settings._secrets.cloudBackupSecretKey_set).toBe(true);

    const statusBefore = getBackupStatus();
    expect(statusBefore.offsiteConfigured).toBe(true);
    expect(statusBefore.offsiteEncryptionActive).toBe(true);

    const localTarget = path.join(localDir, 'superpos-2026-11-27-210000.db');
    await runBackup(true, localTarget, { minBytes: 0 });
    await waitForOffsiteIdle();

    const files = fs.readdirSync(offsiteDir);
    expect(files).toContain('superpos-2026-11-27-210000.db.spbak');
    expect(files).not.toContain('superpos-2026-11-27-210000.db');
    expect(files).toContain('superpos-2026-11-27-210000.db.manifest.json');

    const manifest = JSON.parse(
      fs.readFileSync(path.join(offsiteDir, 'superpos-2026-11-27-210000.db.manifest.json'), 'utf8')
    );
    expect(manifest.encrypted).toBe(true);

    const decryptedDbPath = path.join(mkTmp('wb-dec-db-'), 'verified.sqlite');
    await decryptBackupFile(
      path.join(offsiteDir, 'superpos-2026-11-27-210000.db.spbak'),
      decryptedDbPath,
      'MyStoreBackupPassword#1'
    );
    const verifyDb = new Database(decryptedDbPath, { readonly: true });
    try {
      expect(verifyDb.pragma('integrity_check', { simple: true })).toBe('ok');
    } finally {
      verifyDb.close();
    }
  }, 90_000); // Multi-pass scrypt key derivation + VACUUM INTO takes ~7s solo and can exceed 30s under heavy ~190-file parallel pre-push load on Windows

  it('signs AWS Signature V4 requests and uploads backup payloads cleanly to S3/R2 endpoint', async () => {
    const dir = mkTmp('wb-s3-');
    const filePath = path.join(dir, 'test.spbak');
    fs.writeFileSync(filePath, Buffer.from('encrypted-cloud-bytes'));

    const authHeaders = signAwsV4Request({
      method: 'PUT',
      endpointUrl: 'https://r2.example.com/my-bucket/superpos-backups/test.spbak',
      region: 'auto',
      accessKeyId: 'AKID123',
      secretAccessKey: 'SECRET456',
      payloadHash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      now: new Date('2026-11-27T12:00:00Z'),
    });
    expect(authHeaders.Authorization).toContain(
      'AWS4-HMAC-SHA256 Credential=AKID123/20261127/auto/s3/aws4_request'
    );

    const mockFetch = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const uploadRes = await uploadFileToS3Compatible(
      filePath,
      'superpos-backups/test.spbak',
      {
        endpoint: 'https://r2.example.com',
        bucket: 'my-bucket',
        region: 'auto',
        accessKeyId: 'AKID123',
        secretAccessKey: 'SECRET456',
      },
      { fetchImpl: mockFetch }
    );

    expect(uploadRes.ok).toBe(true);
    expect(uploadRes.url).toBe('https://r2.example.com/my-bucket/superpos-backups/test.spbak');
    expect(mockFetch).toHaveBeenCalledOnce();
    const [, fetchInit] = mockFetch.mock.calls[0];
    expect(fetchInit.signal).toBeDefined();
  });

  it('aborts stalled S3/R2 uploads with CLOUD_S3_UPLOAD_TIMEOUT and validates >=8-char encryption passwords in POST /api/settings', async () => {
    const dir = mkTmp('wb-s3-timeout-');
    const filePath = path.join(dir, 'slow.spbak');
    fs.writeFileSync(filePath, Buffer.from('slow-cloud-bytes'));

    const stalledFetch = vi.fn(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const abortErr = new Error('The operation was aborted due to timeout');
            abortErr.name = init.signal.reason?.name || 'TimeoutError';
            reject(abortErr);
          });
        })
    );

    await expect(
      uploadFileToS3Compatible(
        filePath,
        'superpos-backups/slow.spbak',
        {
          endpoint: 'https://r2.example.com',
          bucket: 'my-bucket',
          region: 'auto',
          accessKeyId: 'AKID123',
          secretAccessKey: 'SECRET456',
        },
        { fetchImpl: stalledFetch, timeoutMs: 25 }
      )
    ).rejects.toThrow(/CLOUD_S3_UPLOAD_TIMEOUT/);

    const shortPassRes = await request(app).post('/api/settings').set('x-test-role', 'admin').send({
      offsiteEncryptionEnabled: true,
      offsiteEncryptionPassword: 'short4',
    });
    expect(shortPassRes.status).toBe(400);
    expect(shortPassRes.body.code).toBe('INVALID_BACKUP_PASSPHRASE');
  });
});
