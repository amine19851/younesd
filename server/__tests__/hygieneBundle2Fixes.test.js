import { describe, it, expect, beforeAll } from 'vitest';
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { app, db } = require('../index');

describe('Bundle 2 Regression Fixes: CICD-01 & DB-01', () => {
  let initialSeedRows = [];
  let adminToken;

  beforeAll(() => {
    initialSeedRows = db.prepare('SELECT key, value FROM settings ORDER BY key').all();
    adminToken = jwt.sign(
      { id: 1, role: 'admin', tokenVersion: 1 },
      process.env.JWT_SECRET || 'test-secret-at-least-24-chars-long',
      { expiresIn: '1h' }
    );
  });

  it('[CICD-01] does not ship public/imported_suppliers.json in repository public assets', () => {
    const filePath = path.resolve(__dirname, '../../public/imported_suppliers.json');
    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('[DB-01] does not seed hardcoded store identity, phone, address, NIF, RC, or NIS on clean server bootstrap', () => {
    const map = new Map(initialSeedRows.map(r => [r.key, r.value]));

    expect(map.has('storeName')).toBe(false);
    expect(map.has('storePhone')).toBe(false);
    expect(map.has('storeAddress')).toBe(false);
    expect(map.has('storeNif')).toBe(false);
    expect(map.has('storeRc')).toBe(false);
    expect(map.has('storeNis')).toBe(false);

    expect(map.get('geminiModel')).toBe('gemini-helium');
    expect(map.get('geminiApiKey')).toBe('');
    expect(map.get('autoBackupLocal')).toBe('true');

    const serialized = JSON.stringify(initialSeedRows);
    expect(serialized).not.toContain('YOUNES');
    expect(serialized).not.toContain('يونس');
    expect(serialized).not.toContain('198735120045612');
    expect(serialized).not.toContain('16/00-0987451B12');
    expect(serialized).not.toContain('0001234567891234');
    expect(serialized).not.toContain('0550112233');
    expect(serialized).not.toContain('باب الزوار');
  });

  it('[DB-01] still allows admins to explicitly configure and read store profile & fiscal keys', async () => {
    const saveRes = await request(app)
      .post('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        storeName: 'متجر التجربة النظيفة',
        storePhone: '0550000000',
        storeNif: '000000000000001',
      });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.success).toBe(true);

    const getRes = await request(app)
      .get('/api/settings')
      .set('Authorization', `Bearer ${adminToken}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body.settings.storeName).toBe('متجر التجربة النظيفة');
    expect(getRes.body.settings.storePhone).toBe('0550000000');
    expect(getRes.body.settings.storeNif).toBe('000000000000001');
  });
});
