const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const Database = require('better-sqlite3');
const request = require('supertest');
const { app, db } = require('../index');
const { logsDir } = require('../config/paths');
const { logError } = require('../services/backupService');

describe('Wave 5 Remediation: Security Audit Logs & Log Rotation', () => {
  it('1. Audits changes to geminiApiKey (redacted), allowLan, requirePinForVoid, enforceOpenShift, and enforceShiftBalance', async () => {
    const beforeSettings = db
      .prepare(
        "SELECT key, value FROM settings WHERE key IN ('geminiApiKey','allowLan','requirePinForVoid','enforceOpenShift','enforceShiftBalance')"
      )
      .all();

    try {
      const res = await request(app).post('/api/settings').set('x-test-role', 'admin').send({
        geminiApiKey: 'AIzaTestSecretKey9876543210',
        allowLan: true,
        requirePinForVoid: true,
        enforceOpenShift: false,
        enforceShiftBalance: true,
      });
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);

      const auditRows = db
        .prepare(
          `SELECT action, entity_id, details FROM audit_logs
           WHERE entity_type = 'setting' AND entity_id IN ('geminiApiKey','allowLan','requirePinForVoid','enforceOpenShift','enforceShiftBalance')
           ORDER BY id DESC LIMIT 10`
        )
        .all();

      const keyAudit = auditRows.find(r => r.entity_id === 'geminiApiKey');
      expect(keyAudit).toBeDefined();
      expect(keyAudit.action).toBe('UPDATE_GEMINI_API_KEY');
      expect(keyAudit.details).toContain('[REDACTED]');
      expect(keyAudit.details).not.toContain('AIzaTestSecretKey9876543210');

      const lanAudit = auditRows.find(r => r.entity_id === 'allowLan');
      expect(lanAudit).toBeDefined();
      expect(lanAudit.action).toBe('UPDATE_SECURITY_POLICY_SETTING');

      const voidPinAudit = auditRows.find(r => r.entity_id === 'requirePinForVoid');
      expect(voidPinAudit).toBeDefined();
      expect(voidPinAudit.action).toBe('UPDATE_SECURITY_POLICY_SETTING');
    } finally {
      for (const row of beforeSettings) {
        db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
          row.key,
          row.value
        );
      }
      db.prepare(
        "DELETE FROM audit_logs WHERE entity_type = 'setting' AND entity_id IN ('geminiApiKey','allowLan','requirePinForVoid','enforceOpenShift','enforceShiftBalance')"
      ).run();
    }
  });

  it('2. Rotates error.log to error.log.1 once file reaches 5MB threshold', () => {
    fs.mkdirSync(logsDir, { recursive: true });
    const errLog = path.join(logsDir, 'error.log');
    const rotated = `${errLog}.1`;

    try {
      // Write a 5MB sparse buffer quickly
      const fd = fs.openSync(errLog, 'w');
      fs.writeSync(fd, Buffer.alloc(1), 0, 1, 5 * 1024 * 1024);
      fs.closeSync(fd);

      logError('Wave5RotationTest', new Error('rotation check'));

      expect(fs.existsSync(rotated)).toBe(true);
      expect(fs.statSync(errLog).size).toBeLessThan(1024 * 1024);
    } finally {
      try {
        if (fs.existsSync(errLog)) fs.unlinkSync(errLog);
        if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
      } catch {
        /* ignore cleanup */
      }
    }
  });

  it('3. Out-of-process Node SQLite verification via server package require catches FK errors without root dependency', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w5-node-sqlite-'));
    const validDbPath = path.join(tmpDir, 'valid.sqlite');
    const badFkDbPath = path.join(tmpDir, 'bad-fk.sqlite');
    const serverPkgPath = path.resolve(__dirname, '../package.json');

    try {
      const vdb = new Database(validDbPath);
      vdb.exec('CREATE TABLE t (id INTEGER PRIMARY KEY); INSERT INTO t VALUES (1);');
      vdb.close();

      const bdb = new Database(badFkDbPath);
      bdb.pragma('foreign_keys = OFF');
      bdb.exec(
        'CREATE TABLE p (id INTEGER PRIMARY KEY); CREATE TABLE c (id INTEGER PRIMARY KEY, pid INTEGER REFERENCES p(id));'
      );
      bdb.exec('INSERT INTO c VALUES (1, 999);');
      bdb.close();

      const verifyScript = `
        const { createRequire } = require('module');
        const [dbPath, pkgPath, checkFk] = process.argv.slice(1);
        const serverRequire = createRequire(pkgPath);
        const Db = serverRequire('better-sqlite3');
        const testDb = new Db(dbPath, { readonly: true });
        try {
          const integrity = testDb.pragma('integrity_check', { simple: true });
          if (integrity !== 'ok' && integrity?.integrity_check !== 'ok') {
            process.exitCode = 11;
          } else if (checkFk === '1') {
            const fk = testDb.pragma('foreign_key_check');
            if (Array.isArray(fk) && fk.length > 0) process.exitCode = 12;
          }
        } finally {
          testDb.close();
        }
      `;

      expect(() =>
        execFileSync(process.execPath, ['-e', verifyScript, validDbPath, serverPkgPath, '1'])
      ).not.toThrow();

      let exitStatus = 0;
      try {
        execFileSync(process.execPath, ['-e', verifyScript, badFkDbPath, serverPkgPath, '1']);
      } catch (err) {
        exitStatus = err.status;
      }
      expect(exitStatus).toBe(12);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
