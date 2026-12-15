import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../index.js';
import { db } from '../db.js';

describe('GET /api/auth/users/for-login (public minimal directory)', () => {
  beforeAll(() => {
    // Insert a test user that is inactive
    db.prepare(
      `
      INSERT INTO users (id, full_name, pin_hash, role_id, is_active, created_at)
      VALUES (999, 'Inactive User', 'abc', 2, 0, datetime('now'))
    `
    ).run();
  });

  afterAll(() => {
    db.prepare('DELETE FROM users WHERE id = 999').run();
  });

  it('returns exactly id and fullName, and does not include inactive users', async () => {
    const res = await request(app).get('/api/auth/users/for-login').expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body.length).toBeGreaterThan(0);

    const inactiveUser = res.body.find(u => u.id === 999);
    expect(inactiveUser).toBeUndefined();

    for (const user of res.body) {
      const keys = Object.keys(user).sort();
      expect(keys).toEqual(['fullName', 'id']);
      expect(user).not.toHaveProperty('roleId');
    }
  });
});
