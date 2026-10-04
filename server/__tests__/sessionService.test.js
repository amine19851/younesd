/**
 * session.service unit tests
 * يختبر: createSession / touchSession / validateSession (EXPIRED_IDLE) / revokeSession
 * يعمل مع قاعدة بيانات مؤقتة معزولة لكل اختبار.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import {
  createSession,
  touchSession,
  validateSession,
  revokeSession,
} from '../services/session.service.js';

// ─── إعداد مخطط minimal يحتوي على جدول sessions فقط ─────────────────────────
function buildDb() {
  const db = new Database(':memory:');
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = OFF'); // تبسيط — بلا user FK في الاختبارات
  db.exec(`
    CREATE TABLE sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_activity_at TEXT,
      revoked_at TEXT
    )
  `);
  return db;
}

const FAKE_USER_ID = 42;

describe('session.service — createSession', () => {
  it('تُنشئ جلسة بـ token وتضع last_activity_at مساوياً created_at', () => {
    const db = buildDb();
    const { token, expiresAt } = createSession(db, { id: FAKE_USER_ID });

    expect(token).toHaveLength(64); // 32 bytes hex
    expect(expiresAt).toBeTruthy();

    const row = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token);
    expect(row.user_id).toBe(FAKE_USER_ID);
    expect(row.last_activity_at).toBe(row.created_at); // يجب أن يكون مُعيَّناً عند الإنشاء
    expect(row.revoked_at).toBeNull();
  });
});

describe('session.service — validateSession', () => {
  let db;
  let token;

  beforeEach(() => {
    db = buildDb();
    ({ token } = createSession(db, { id: FAKE_USER_ID }));
  });

  it('تُعيد ok=true للجلسة الحديثة', () => {
    const result = validateSession(db, token);
    expect(result).toEqual({ ok: true, userId: FAKE_USER_ID });
  });

  it('تُعيد NOT_FOUND لـ token غير موجود', () => {
    const result = validateSession(db, 'nonexistent_token');
    expect(result).toEqual({ ok: false, code: 'NOT_FOUND' });
  });

  it('تُعيد REVOKED للجلسة المُلغاة', () => {
    revokeSession(db, token);
    const result = validateSession(db, token);
    expect(result).toEqual({ ok: false, code: 'REVOKED' });
  });

  it('تُعيد EXPIRED للجلسة منتهية الصلاحية (expires_at في الماضي)', () => {
    const pastTime = new Date(Date.now() - 1000).toISOString();
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token = ?').run(pastTime, token);

    const result = validateSession(db, token);
    expect(result).toEqual({ ok: false, code: 'EXPIRED' });
  });

  it('تُعيد EXPIRED_IDLE إذا مرّ أكثر من 20 دقيقة بلا نشاط', () => {
    // نُعيد last_activity_at للماضي (21 دقيقة)
    const idleTime = new Date(Date.now() - 21 * 60 * 1000).toISOString();
    db.prepare('UPDATE sessions SET last_activity_at = ? WHERE token = ?').run(idleTime, token);

    const result = validateSession(db, token);
    expect(result).toEqual({ ok: false, code: 'EXPIRED_IDLE' });
  });

  it('لا تُعيد EXPIRED_IDLE إذا كان الخمول أقل من 20 دقيقة', () => {
    // 19 دقيقة — لا يجب أن ينتهي
    const recentTime = new Date(Date.now() - 19 * 60 * 1000).toISOString();
    db.prepare('UPDATE sessions SET last_activity_at = ? WHERE token = ?').run(recentTime, token);

    const result = validateSession(db, token);
    expect(result.ok).toBe(true);
  });

  it('لا تُعيد EXPIRED_IDLE إذا كان last_activity_at فارغاً (جلسات قديمة قبل الهجرة)', () => {
    // جلسات قديمة لم تُعبَّأ قبل migration 0028 تُعامَل كجلسات نشطة بلا انتهاء خمول
    db.prepare('UPDATE sessions SET last_activity_at = NULL WHERE token = ?').run(token);
    const result = validateSession(db, token);
    expect(result.ok).toBe(true);
  });
});

describe('session.service — touchSession', () => {
  let db;
  let token;

  beforeEach(() => {
    db = buildDb();
    ({ token } = createSession(db, { id: FAKE_USER_ID }));
  });

  it('يُحدِّث last_activity_at عند الاستدعاء', () => {
    // نضع last_activity_at قديماً (60 ثانية في الماضي) لضمان شرط ">30 seconds"
    const old = new Date(Date.now() - 60_000).toISOString();
    db.prepare('UPDATE sessions SET last_activity_at = ? WHERE token = ?').run(old, token);

    touchSession(db, token);

    const after = db.prepare('SELECT last_activity_at FROM sessions WHERE token = ?').get(token);
    // القيمة الجديدة يجب أن تكون أحدث من القيمة القديمة (60s ماضية)
    // — لا نقارن بـ "before" لأن CI السريع قد يُعطي نفس الـ millisecond
    expect(new Date(after.last_activity_at).getTime()).toBeGreaterThan(new Date(old).getTime());
  });

  it('لا يُحدِّث last_activity_at إن كانت أقل من 30 ثانية (throttle)', () => {
    // الاستدعاء الأول يُعيِّن القيمة عند الإنشاء (حديثة جداً)
    const before = db.prepare('SELECT last_activity_at FROM sessions WHERE token = ?').get(token);

    touchSession(db, token); // يجب أن يُهمَل (أقل من 30 ثانية)

    const after = db.prepare('SELECT last_activity_at FROM sessions WHERE token = ?').get(token);
    expect(after.last_activity_at).toBe(before.last_activity_at);
  });
});
