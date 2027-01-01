const request = require('supertest');
const { app } = require('../index');
const { db } = require('../db');

describe('Settings Allowlist Hardening (F-15)', () => {
  beforeEach(() => {
    db.prepare(
      "DELETE FROM settings WHERE key LIKE 'test.%' OR key = 'hackyKey' OR key = 'test-gemini'"
    ).run();
  });

  it('unknown key -> 200 + ignored + NO row in DB', async () => {
    const res = await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ storeName: 'Test Store', hackyKey: 'evil' });

    expect(res.status).toBe(200);
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('hackyKey');
    expect(row).toBeUndefined();
  });

  it('allowed key stored', async () => {
    const res = await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ storeName: 'Allowed Store' });

    expect(res.status).toBe(200);
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('storeName');
    expect(row.value).toBe('Allowed Store');
  });

  it('non-empty secret stored, blank secret skipped', async () => {
    await request(app)
      .post('/api/settings')
      .set('x-test-role', 'admin')
      .send({ geminiApiKey: '123-secret', storeName: 'Secret Test' });

    let row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey');
    expect(row.value).toBe('123-secret');

    // Blank secret should be skipped
    await request(app).post('/api/settings').set('x-test-role', 'admin').send({ geminiApiKey: '' });

    row = db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey');
    expect(row.value).toBe('123-secret'); // unchanged
  });

  it('POST /settings/<unknown> -> 404 + no row', async () => {
    const res = await request(app)
      .post('/api/settings/unknown.domain')
      .set('x-test-role', 'admin')
      .send({ value: 'bad' });

    expect(res.status).toBe(404);
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get('unknown.domain');
    expect(row).toBeUndefined();
  });

  it('non-admin (x-test-role: cashier) POST -> 403', async () => {
    const res = await request(app)
      .post('/api/settings')
      .set('x-test-role', 'cashier')
      .send({ storeName: 'Cashier Store' });

    expect(res.status).toBe(403);
  });

  it('GET unknown-domain and GET secret-name bodies deep-equal', async () => {
    const resUnknown = await request(app)
      .get('/api/settings/unknown.domain')
      .set('x-test-role', 'admin');
    const resSecret = await request(app)
      .get('/api/settings/geminiApiKey')
      .set('x-test-role', 'admin');

    expect(resUnknown.status).toBe(404);
    expect(resSecret.status).toBe(404);
    expect(resUnknown.body).toEqual(resSecret.body);
  });

  it('POST /settings/test-gemini without key -> {success:false} and no row created', async () => {
    const originalGeminiKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    db.prepare("DELETE FROM settings WHERE key='geminiApiKey'").run();

    const res = await request(app)
      .post('/api/settings/test-gemini')
      .set('x-test-role', 'admin')
      .send({});

    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe('API Key is required.');

    const row = db.prepare('SELECT * FROM settings WHERE key = ?').get('test-gemini');
    expect(row).toBeUndefined();

    if (originalGeminiKey) process.env.GEMINI_API_KEY = originalGeminiKey;
  });

  it('GET /settings for cashier returns exactly 33 public keys including TVA, return, negative stock, scale divisor, and POS Enter mode policies', async () => {
    const { PUBLIC_SETTING_KEYS } = require('../services/settingsAllowlist');
    expect(PUBLIC_SETTING_KEYS.size).toBe(33);

    const insert = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    for (const key of PUBLIC_SETTING_KEYS) {
      insert.run(key, `val-${key}`);
    }
    insert.run('geminiApiKey', 'secret');

    const res = await request(app).get('/api/settings').set('x-test-role', 'cashier');
    expect(res.status).toBe(200);
    const returnedKeys = Object.keys(res.body.settings);
    expect(returnedKeys).toHaveLength(33);
    expect(returnedKeys).not.toContain('geminiApiKey');
    expect(returnedKeys).toContain('posEnterCheckoutMode');
    expect(returnedKeys).toContain('lockDate');
    expect(returnedKeys).toContain('arabicRasterMode');
    expect(returnedKeys).toContain('scaleWeightPrefixes');
    expect(returnedKeys).toContain('scalePricePrefixes');
    expect(returnedKeys).toContain('scalePriceDivisor');
    expect(returnedKeys).toContain('scaleValidateChecksum');
    expect(returnedKeys).toContain('tvaEnabled');
    expect(returnedKeys).toContain('tvaMode');
    expect(returnedKeys).toContain('returnWindowHours');
    expect(returnedKeys).toContain('quickReturnMaxCashDzd');
    expect(returnedKeys).toContain('negativeStockMode');
    expect(returnedKeys).toContain('negativeStockMaxCap');
    expect(returnedKeys).toContain('negativeStockBlockFefo');
    expect(returnedKeys).toContain('requirePinForNegativeStock');
  });
});
