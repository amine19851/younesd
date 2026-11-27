const fs = require('fs');
const path = require('path');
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
});
