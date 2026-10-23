const request = require('supertest');
const { app } = require('../../server/index');
const { db } = require('../../server/db');

describe('Auth PIN Routes', () => {
  beforeEach(() => {
    // Reset admin user for test
    db.prepare('UPDATE users SET must_change_credentials = 0 WHERE id = 1').run();
    db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
      '$argon2id$v=19$m=65536,p=4,t=3$VbmPrHyYA/Oih18P/G7uiA$Vn7Foqa5CbuTj0iaBzVjQuB1ea4HeALSUjGl1OjZFc8'
    );
  });

  describe('POST /api/auth/login-pin', () => {
    it('returns 400 BAD_REQUEST and completes immediately if pin is not a string', async () => {
      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: 1234 });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
    });

    it('logs in ok and flags must_change_credentials if stored PIN is weak', async () => {
      // 1234 is weak
      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '1234' });
      expect(res.status).toBe(200);
      expect(res.body.user.mustChangeCredentials).toBe(true);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(1);
    });

    it('logs in ok and does not flag if stored PIN is strong', async () => {
      // Set the hash for 482715 manually
      db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
        '$argon2id$v=19$m=65536,p=4,t=3$z7/ZtlSqOr4fUE6r///Kdw$qezV33RBcuTLMrRgmb0E+dJfswm2em0kJ1h4aMRy3T4'
      );

      const res = await request(app).post('/api/auth/login-pin').send({ userId: 1, pin: '482715' });
      expect(res.status).toBe(200);
      expect(res.body.user.mustChangeCredentials).toBe(false);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(0);
    });
  });

  describe('POST /api/auth/change-pin', () => {
    let token;
    beforeEach(async () => {
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '1234' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      token = cookieLine.split(';')[0].split('=')[1];
    });

    it('returns 400 BAD_REQUEST if newPin is not a string', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: 482715 });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('BAD_REQUEST');
    });

    it('returns PIN_TOO_SHORT if newPin has fewer than 6 digits', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '4827' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PIN_TOO_SHORT');
    });

    it('returns PIN_TOO_WEAK if newPin is weak', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '111111' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PIN_TOO_WEAK');
    });

    it('returns PIN_UNCHANGED and does not clear flag if newPin == currentPin', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '1234' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('PIN_UNCHANGED');

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(1);
    });

    it('accepts a strong 6-digit pin and clears the flag', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '482715' });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const dbUser = db.prepare('SELECT must_change_credentials FROM users WHERE id = 1').get();
      expect(dbUser.must_change_credentials).toBe(0);
    });

    it('rotates caller session and revokes old session on PIN change', async () => {
      const res = await request(app)
        .post('/api/auth/change-pin')
        .set('Cookie', [`session_token=${token}`])
        .send({ currentPin: '1234', newPin: '482715' });

      expect(res.status).toBe(200);

      // Verify old session token was revoked in DB
      const oldSession = db.prepare('SELECT revoked_at FROM sessions WHERE token = ?').get(token);
      expect(oldSession.revoked_at).toBeTruthy();

      // Verify new session token cookie was set in response
      const newCookie = res.headers['set-cookie'].find(c => c.startsWith('session_token='));
      expect(newCookie).toBeTruthy();
      const newToken = newCookie.split(';')[0].split('=')[1];
      expect(newToken).not.toBe(token);

      // Verify new session can access protected route
      const sessionRes = await request(app)
        .get('/api/auth/session')
        .set('Cookie', [`session_token=${newToken}`]);
      expect(sessionRes.status).toBe(200);
      expect(sessionRes.body.user.id).toBe(1);
    });

    it('controlled in-flight race: changePin rolls back with STALE_CREDENTIALS if PIN changed during hash', async () => {
      const argon2 = require('argon2');
      const realHash = argon2.hash;
      const hashSpy = vi.spyOn(argon2, 'hash').mockImplementation(async (...args) => {
        // While argon2.hash is in-flight, an interleaving request changes the stored PIN hash
        db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
          '$argon2id$v=19$m=65536,p=4,t=3$concurrentInterleaving$mockhash'
        );
        return realHash(...args);
      });

      try {
        const res = await request(app)
          .post('/api/auth/change-pin')
          .set('Cookie', [`session_token=${token}`])
          .send({ currentPin: '1234', newPin: '482715' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('STALE_CREDENTIALS');

        // Verify transaction rolled back: caller session was NOT revoked
        const callerSession = db
          .prepare('SELECT revoked_at FROM sessions WHERE token = ?')
          .get(token);
        expect(callerSession.revoked_at).toBeNull();
      } finally {
        hashSpy.mockRestore();
      }
    });

    it('controlled in-flight race: changePin rolls back with STALE_CREDENTIALS if PIN changed during verify', async () => {
      const argon2 = require('argon2');
      const realVerify = argon2.verify;
      let verifyInterleaved = false;
      const verifySpy = vi.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        if (!verifyInterleaved) {
          verifyInterleaved = true;
          // While argon2.verify is in-flight in loginWithPin, another request changes the stored PIN
          db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
            '$argon2id$v=19$m=65536,p=4,t=3$concurrentVerifyInterleaving$mockhash'
          );
        }
        return realVerify(...args);
      });

      const auditCountBefore = db
        .prepare("SELECT count(*) as count FROM audit_logs WHERE action = 'PIN_CHANGED'")
        .get().count;

      try {
        const res = await request(app)
          .post('/api/auth/change-pin')
          .set('Cookie', [`session_token=${token}`])
          .send({ currentPin: '1234', newPin: '482715' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('STALE_CREDENTIALS');

        // Never expose credential hashes through API responses
        const bodyStr = JSON.stringify(res.body);
        expect(bodyStr).not.toContain('$argon2id$');
        expect(res.body.verifiedPinHash).toBeUndefined();

        // Verify transaction rolled back: caller session was NOT revoked
        const callerSession = db
          .prepare('SELECT revoked_at FROM sessions WHERE token = ?')
          .get(token);
        expect(callerSession.revoked_at).toBeNull();

        // Stored pin hash was NOT replaced with newPin's hash
        const currentDbUser = db.prepare('SELECT pin_hash FROM users WHERE id = 1').get();
        expect(currentDbUser.pin_hash).toContain('concurrentVerifyInterleaving');

        // No PIN_CHANGED audit log was written
        const auditCountAfter = db
          .prepare("SELECT count(*) as count FROM audit_logs WHERE action = 'PIN_CHANGED'")
          .get().count;
        expect(auditCountAfter).toBe(auditCountBefore);
      } finally {
        verifySpy.mockRestore();
      }
    });
  });

  describe('Server-side Safe Owner Resolution and Login', () => {
    it('GET /api/auth/owner resolves the active owner without hardcoded ID', async () => {
      const res = await request(app).get('/api/auth/owner');
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(res.body.owner.id).toBe(1);
      expect(res.body.owner.fullName).toBe('Admin');
    });

    it('POST /api/auth/login-owner logs in the resolved owner directly', async () => {
      const res = await request(app).post('/api/auth/login-owner').send({ pin: '1234' });
      expect(res.status).toBe(200);
      expect(res.body.user.id).toBe(1);
      expect(res.body.user.fullName).toBe('Admin');
      expect(res.headers['set-cookie']).toBeDefined();
    });

    it('POST /api/auth/login-owner rejects invalid PIN with 401', async () => {
      const res = await request(app).post('/api/auth/login-owner').send({ pin: '9999' });
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_PIN');
    });
  });

  describe('Disabled Account Enforcement', () => {
    it('rejects active session if user is set to inactive (is_active = 0)', async () => {
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '1234' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      const activeToken = cookieLine.split(';')[0].split('=')[1];

      // Session works initially
      const okRes = await request(app)
        .get('/api/auth/session')
        .set('Cookie', [`session_token=${activeToken}`]);
      expect(okRes.status).toBe(200);

      // Deactivate user in DB
      db.prepare('UPDATE users SET is_active = 0 WHERE id = 1').run();

      try {
        // Subsequent request must be rejected
        const blockedRes = await request(app)
          .get('/api/auth/session')
          .set('Cookie', [`session_token=${activeToken}`]);
        expect(blockedRes.status).toBe(401);
      } finally {
        // Restore user to active
        db.prepare('UPDATE users SET is_active = 1 WHERE id = 1').run();
      }
    });
  });

  describe('Owner Recovery System (Enrollment, Verifier Storage, Atomic Consumption)', () => {
    let adminToken;
    beforeEach(async () => {
      db.prepare('DELETE FROM login_attempts').run();
      db.prepare("DELETE FROM settings WHERE key = 'admin_recovery_key'").run();
      db.prepare('UPDATE users SET must_change_credentials = 0, is_active = 1 WHERE id = 1').run();
      db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
        '$argon2id$v=19$m=65536,p=4,t=3$z7/ZtlSqOr4fUE6r///Kdw$qezV33RBcuTLMrRgmb0E+dJfswm2em0kJ1h4aMRy3T4'
      );
      const loginRes = await request(app)
        .post('/api/auth/login-pin')
        .send({ userId: 1, pin: '482715' });
      const cookieLine = loginRes.headers['set-cookie'].find(c => c.startsWith('session_token='));
      adminToken = cookieLine.split(';')[0].split('=')[1];
    });

    it('requires fresh current-PIN verification for recovery enrollment', async () => {
      // 1. Missing currentPin
      const noPinRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({});
      expect(noPinRes.status).toBe(400);
      expect(noPinRes.body.code).toBe('PIN_REQUIRED');

      // 2. Wrong currentPin
      const wrongPinRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '0000' });
      expect(wrongPinRes.status).toBe(401);
      expect(wrongPinRes.body.code).toBe('INVALID_PIN');

      // 3. Correct currentPin succeeds
      const okRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      expect(okRes.status).toBe(200);
      expect(okRes.body.ok).toBe(true);
      expect(okRes.body.recoveryCode).toMatch(/^REC(-[0-9A-F]{4}){8}$/);

      // Verify that settings row contains structured JSON with verifier, NOT plaintext code
      const setting = db
        .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
        .get();
      expect(setting).toBeDefined();
      const parsed = JSON.parse(setting.value);
      expect(parsed.verifier).toMatch(/^\$argon2id\$/);
      expect(parsed.ownerId).toBe(1);
      expect(setting.value).not.toContain(okRes.body.recoveryCode);
    });

    it('atomic consumption: recovers owner PIN, deletes recovery key, and logs in', async () => {
      // 1. Enroll recovery code with current PIN
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      // 2. Execute recovery with a strong new PIN
      const recoverRes = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: code, newPin: '839215' });

      expect(recoverRes.status).toBe(200);
      expect(recoverRes.body.ok).toBe(true);
      expect(recoverRes.body.user.id).toBe(1);

      // 3. Verify single-use consumption: admin_recovery_key row is deleted
      const checkKey = db
        .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
        .get();
      expect(checkKey).toBeUndefined();

      // 4. Second attempt with same code fails
      const secondRes = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: code, newPin: '839215' });
      expect(secondRes.status).toBe(400);
      expect(secondRes.body.code).toBe('NO_RECOVERY_ENROLLED');

      // 5. Owner can log in with new PIN immediately
      const newLoginRes = await request(app).post('/api/auth/login-owner').send({ pin: '839215' });
      expect(newLoginRes.status).toBe(200);
      expect(newLoginRes.body.user.id).toBe(1);
    });

    it('concurrency-safe: simultaneous recovery attempts allow exactly one winner and roll back conflicts', async () => {
      // 1. Enroll recovery code
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      // 2. Launch 2 concurrent recovery requests with different new PINs
      const [res1, res2] = await Promise.all([
        request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '839215' }),
        request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '482915' }),
      ]);

      const statuses = [res1.status, res2.status].sort();
      // Exactly one must succeed (200) and the other must be rejected (400)
      expect(statuses).toEqual([200, 400]);

      const winner = res1.status === 200 ? res1 : res2;
      const loser = res1.status === 400 ? res1 : res2;

      expect(winner.body.ok).toBe(true);
      expect(['RECOVERY_CONFLICT', 'NO_RECOVERY_ENROLLED', 'INVALID_RECOVERY_CODE']).toContain(
        loser.body.code
      );

      // Key must be deleted
      const keyRow = db
        .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
        .get();
      expect(keyRow).toBeUndefined();
    });

    it('controlled in-flight race: recoverOwnerPin rolls back with RECOVERY_CONFLICT if recovery key rotated during hash', async () => {
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      const argon2 = require('argon2');
      const realHash = argon2.hash;
      const hashSpy = vi.spyOn(argon2, 'hash').mockImplementation(async (...args) => {
        // Another concurrent request rotates the recovery key in-flight
        db.prepare("UPDATE settings SET value = ? WHERE key = 'admin_recovery_key'").run(
          JSON.stringify({ verifier: '$argon2id$v=19$rotatedKey', ownerId: 1 })
        );
        return realHash(...args);
      });

      try {
        const res = await request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '839215' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('RECOVERY_CONFLICT');

        // Verify transaction rolled back: rotated key remains
        const key = db.prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'").get();
        expect(key.value).toContain('rotatedKey');
      } finally {
        hashSpy.mockRestore();
      }
    });

    it('controlled in-flight race: recoverOwnerPin rolls back with STALE_CREDENTIALS if owner credentials modified during hash', async () => {
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      const argon2 = require('argon2');
      const realHash = argon2.hash;
      const hashSpy = vi.spyOn(argon2, 'hash').mockImplementation(async (...args) => {
        // In-flight credential change occurs on the owner
        db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
          '$argon2id$v=19$concurrentOwnerDrift'
        );
        return realHash(...args);
      });

      try {
        const res = await request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '839215' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('STALE_CREDENTIALS');

        // Verify rollback: recovery key was NOT consumed
        const key = db.prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'").get();
        expect(key).toBeDefined();
      } finally {
        hashSpy.mockRestore();
      }
    });

    it('controlled in-flight race: recoverOwnerPin rolls back with STALE_CREDENTIALS if owner credentials modified during verify', async () => {
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      const argon2 = require('argon2');
      const realVerify = argon2.verify;
      let verifyInterleaved = false;
      const verifySpy = vi.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        if (!verifyInterleaved) {
          verifyInterleaved = true;
          // In-flight credential drift occurs on owner while verifying recovery code
          db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
            '$argon2id$v=19$concurrentOwnerDriftDuringVerify'
          );
        }
        return realVerify(...args);
      });

      try {
        const res = await request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '839215' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('STALE_CREDENTIALS');

        // Never expose credential hashes
        expect(JSON.stringify(res.body)).not.toContain('$argon2id$');

        // Verify rollback: recovery key was NOT consumed
        const key = db.prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'").get();
        expect(key).toBeDefined();
      } finally {
        verifySpy.mockRestore();
        // Restore PIN hash for subsequent tests
        db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
          '$argon2id$v=19$m=65536,p=4,t=3$z7/ZtlSqOr4fUE6r///Kdw$qezV33RBcuTLMrRgmb0E+dJfswm2em0kJ1h4aMRy3T4'
        );
      }
    });

    it('controlled in-flight race: enrollRecoveryCode rolls back with STALE_CREDENTIALS if PIN changed during verify', async () => {
      // 1. Initial enrolled recovery code
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', ?)`
      ).run(
        JSON.stringify({
          verifier: '$argon2id$v=19$initialRecoveryKey',
          ownerId: 1,
          enrolledAt: '2026-01-01',
        })
      );

      const argon2 = require('argon2');
      const realVerify = argon2.verify;
      let verifyInterleaved = false;
      const verifySpy = vi.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        if (!verifyInterleaved) {
          verifyInterleaved = true;
          // While argon2.verify is in-flight during recovery enrollment, PIN is changed
          db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
            '$argon2id$v=19$m=65536,p=4,t=3$concurrentEnrollVerifyDrift$mockhash'
          );
        }
        return realVerify(...args);
      });

      const auditCountBefore = db
        .prepare("SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'")
        .get().count;

      try {
        const res = await request(app)
          .post('/api/auth/recovery/enroll')
          .set('Cookie', [`session_token=${adminToken}`])
          .send({ currentPin: '482715' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('STALE_CREDENTIALS');

        // Never expose credential hashes through API responses
        const bodyStr = JSON.stringify(res.body);
        expect(bodyStr).not.toContain('$argon2id$');
        expect(res.body.verifiedPinHash).toBeUndefined();

        // Verify previous recovery code is preserved on conflict
        const setting = db
          .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
          .get();
        expect(setting.value).toContain('initialRecoveryKey');

        // No new audit log written
        const auditCountAfter = db
          .prepare(
            "SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'"
          )
          .get().count;
        expect(auditCountAfter).toBe(auditCountBefore);
      } finally {
        verifySpy.mockRestore();
        // Restore PIN hash for subsequent tests
        db.prepare('UPDATE users SET pin_hash = ? WHERE id = 1').run(
          '$argon2id$v=19$m=65536,p=4,t=3$z7/ZtlSqOr4fUE6r///Kdw$qezV33RBcuTLMrRgmb0E+dJfswm2em0kJ1h4aMRy3T4'
        );
      }
    });

    it('controlled in-flight race: enrollRecoveryCode rolls back if user deactivated during verify', async () => {
      // 1. Initial enrolled recovery code
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', ?)`
      ).run(
        JSON.stringify({ verifier: '$argon2id$v=19$initialRecoveryKeyDeactivate', ownerId: 1 })
      );

      const argon2 = require('argon2');
      const realVerify = argon2.verify;
      let verifyInterleaved = false;
      const verifySpy = vi.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        if (!verifyInterleaved) {
          verifyInterleaved = true;
          // While argon2.verify is in-flight, owner is deactivated
          db.prepare('UPDATE users SET is_active = 0 WHERE id = 1').run();
        }
        return realVerify(...args);
      });

      const auditCountBefore = db
        .prepare("SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'")
        .get().count;

      try {
        const res = await request(app)
          .post('/api/auth/recovery/enroll')
          .set('Cookie', [`session_token=${adminToken}`])
          .send({ currentPin: '482715' });

        expect(res.status).toBe(400);
        expect(['STALE_CREDENTIALS', 'OWNER_INELIGIBLE']).toContain(res.body.code);

        // Never expose credential hashes
        expect(JSON.stringify(res.body)).not.toContain('$argon2id$');

        // Previous recovery key preserved
        const setting = db
          .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
          .get();
        expect(setting.value).toContain('initialRecoveryKeyDeactivate');

        // No audit log emitted
        const auditCountAfter = db
          .prepare(
            "SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'"
          )
          .get().count;
        expect(auditCountAfter).toBe(auditCountBefore);
      } finally {
        verifySpy.mockRestore();
        db.prepare('UPDATE users SET is_active = 1 WHERE id = 1').run();
      }
    });

    it('controlled in-flight race: enrollRecoveryCode rolls back if owner demoted during verify', async () => {
      // 1. Initial enrolled recovery code
      db.prepare(
        `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_recovery_key', ?)`
      ).run(JSON.stringify({ verifier: '$argon2id$v=19$initialRecoveryKeyDemote', ownerId: 1 }));

      const argon2 = require('argon2');
      const realVerify = argon2.verify;
      let verifyInterleaved = false;
      const verifySpy = vi.spyOn(argon2, 'verify').mockImplementation(async (...args) => {
        if (!verifyInterleaved) {
          verifyInterleaved = true;
          // While argon2.verify is in-flight, owner is demoted to cashier (role_id = 1)
          db.prepare('UPDATE users SET role_id = 1 WHERE id = 1').run();
        }
        return realVerify(...args);
      });

      const auditCountBefore = db
        .prepare("SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'")
        .get().count;

      try {
        const res = await request(app)
          .post('/api/auth/recovery/enroll')
          .set('Cookie', [`session_token=${adminToken}`])
          .send({ currentPin: '482715' });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('OWNER_INELIGIBLE');

        // Never expose credential hashes
        expect(JSON.stringify(res.body)).not.toContain('$argon2id$');

        // Previous recovery key preserved
        const setting = db
          .prepare("SELECT value FROM settings WHERE key = 'admin_recovery_key'")
          .get();
        expect(setting.value).toContain('initialRecoveryKeyDemote');

        // No audit log emitted
        const auditCountAfter = db
          .prepare(
            "SELECT count(*) as count FROM audit_logs WHERE action = 'RECOVERY_CODE_ENROLLED'"
          )
          .get().count;
        expect(auditCountAfter).toBe(auditCountBefore);
      } finally {
        verifySpy.mockRestore();
        // Restore role to admin (role_id = 3)
        db.prepare('UPDATE users SET role_id = 3 WHERE id = 1').run();
      }
    });

    it('re-enrollment race: invalidates in-flight older recovery attempts', async () => {
      // 1. Enroll code A
      const enrollA = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const codeA = enrollA.body.recoveryCode;

      // 2. Re-enroll code B (e.g. rotation)
      const enrollB = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const codeB = enrollB.body.recoveryCode;

      // 3. Attempting recovery with superseded code A must fail
      const tryOld = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: codeA, newPin: '839215' });
      expect(tryOld.status).toBe(401);
      expect(tryOld.body.code).toBe('INVALID_RECOVERY_CODE');

      // 4. Code B succeeds
      const tryNew = await request(app)
        .post('/api/auth/recovery/recover')
        .send({ recoveryCode: codeB, newPin: '839215' });
      expect(tryNew.status).toBe(200);
      expect(tryNew.body.ok).toBe(true);
    });

    it('owner eligibility changes: aborts recovery if owner is inactive or demoted', async () => {
      // 1. Enroll recovery code
      const enrollRes = await request(app)
        .post('/api/auth/recovery/enroll')
        .set('Cookie', [`session_token=${adminToken}`])
        .send({ currentPin: '482715' });
      const code = enrollRes.body.recoveryCode;

      // 2. Deactivate owner
      db.prepare('UPDATE users SET is_active = 0 WHERE id = 1').run();

      try {
        const res = await request(app)
          .post('/api/auth/recovery/recover')
          .send({ recoveryCode: code, newPin: '839215' });
        expect(res.status).toBe(400);
        expect(['NO_ACTIVE_OWNER', 'OWNER_INELIGIBLE']).toContain(res.body.code);
      } finally {
        db.prepare('UPDATE users SET is_active = 1 WHERE id = 1').run();
      }
    }, 30000);
  });
});
