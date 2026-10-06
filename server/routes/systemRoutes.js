const express = require('express');
const router = express.Router();
const os = require('os');
const { db } = require('../db');
const { requireRole } = require('../middleware/auth');

const { createBackup, logError } = require('../services/backupService');
// For test-gemini if needed, wait, GoogleGenerativeAI is instantiated directly in settings/test-gemini
const { GoogleGenerativeAI } = require('@google/generative-ai');

let _io = null;
const setIo = instance => {
  _io = instance;
};
const io = {
  emit: (...args) => {
    if (_io) _io.emit(...args);
  },
};

const fs = require('fs');
const path = require('path');

// 🚀 فحص التشخيص (Layer 3)
router.get('/diagnostics', requireRole('admin'), (req, res) => {
  try {
    let lastBackupFile = null;
    let backupCount = 0;
    try {
      const backupsDir = path.join(__dirname, '..', 'backups');
      if (fs.existsSync(backupsDir)) {
        const files = fs
          .readdirSync(backupsDir)
          .filter(
            f =>
              (f.startsWith('backup-') && f.endsWith('.sqlite')) ||
              (f.startsWith('superpos-') && f.endsWith('.db'))
          );
        backupCount = files.length;
        if (files.length > 0) {
          files.sort(
            (a, b) =>
              fs.statSync(path.join(backupsDir, b)).mtimeMs -
              fs.statSync(path.join(backupsDir, a)).mtimeMs
          );
          lastBackupFile = files[0];
        }
      }
    } catch {
      /* ignored */
    }

    let unguardedRoutes = [];
    try {
      const extractRoutes = (router, prefix = '') => {
        router.stack.forEach(layer => {
          if (layer.route) {
            const path = prefix + layer.route.path;
            const methods = Object.keys(layer.route.methods);
            const middlewares = layer.route.stack.map(s => s.name);
            methods.forEach(method => {
              if (!isGuardedMutatingRoute(path, method, middlewares)) {
                unguardedRoutes.push(`${method.toUpperCase()} ${path}`);
              }
            });
          } else if (layer.name === 'router' && layer.handle.stack) {
            // Find prefix from regexp if possible
            let nextPrefix = prefix;
            if (layer.regexp) {
              const str = layer.regexp.toString();
              const match = str.match(/\^\\\/([^\\/?$]+)/);
              if (match && match[1]) {
                nextPrefix = prefix + '/' + match[1];
              } else if (str.includes('api')) {
                // VERY crude fallback for /api router specifically
                nextPrefix = '/api';
              }
            }
            extractRoutes(layer.handle, nextPrefix);
          }
        });
      };
      if (req.app && req.app._router) {
        extractRoutes(req.app._router);
      }
    } catch (e) {
      console.error('Audit error:', e);
    }

    const userCount = db.prepare('SELECT COUNT(*) as c FROM users').get().c;
    const integrity = db.pragma('integrity_check', { simple: true });
    const journal_mode = db.pragma('journal_mode', { simple: true });

    res.json({
      db: { integrity, journal_mode, userCount },
      env: {
        JWT_SECRET_set: !!process.env.JWT_SECRET,
        GEMINI_API_KEY_set: !!process.env.GEMINI_API_KEY,
        NODE_ENV: process.env.NODE_ENV || 'undefined',
      },
      security: {
        mutatingRoutesWithoutRoleGuard: { count: unguardedRoutes.length, routes: unguardedRoutes },
      },
      backups: { lastBackupFile, count: backupCount },
      uptimeSeconds: process.uptime(),
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// 🚀 فحص نبضات القلب للتأكد من الاتصال
router.get('/heartbeat', (req, res) => {
  res.json({ success: true, status: 'alive' });
});

// 🚀 جلب الآي بي الفعلي للحاسوب لإنشاء QR صحيح
router.get('/ip', (req, res) => {
  const interfaces = os.networkInterfaces();
  for (const devName in interfaces) {
    const iface = interfaces[devName];
    for (let i = 0; i < iface.length; i++) {
      const alias = iface[i];
      if (alias.family === 'IPv4' && alias.address !== '127.0.0.1' && !alias.internal) {
        return res.json({ ip: alias.address });
      }
    }
  }
  res.json({ ip: 'localhost' });
});

// 🚀 جلب رابط النفق (Tunnel) إن وُجد (لمنع خطأ 404 في الكلاينت)
router.get('/tunnel', (req, res) => {
  res.json({ url: null });
});

// 🚀 مسار جديد لأخذ نسخة احتياطية يدوياً من الواجهة
router.post('/backup', requireRole('admin'), async (req, res) => {
  try {
    const file = await createBackup(true); // Is manual
    res.json({ success: true, message: 'Backup created successfully in server/backups', file });
  } catch (error) {
    logError('ManualBackup', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

router.get('/settings/ai-usage', requireRole('admin', 'manager'), (req, res) => {
  const today = new Date().toISOString().split('T')[0];
  try {
    const dateRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageDate');
    const countRow = db.prepare('SELECT value FROM settings WHERE key = ?').get('aiUsageCount');

    let count = 0;
    if (dateRow?.value === today) {
      count = parseInt(countRow?.value || '0', 10);
    }
    res.json({ success: true, count, limit: 1500 });
  } catch {
    res.json({ success: false, count: 0, limit: 1500 });
  }
});

const { isSecretSettingKey } = require('../services/settingsSecrets');
const { SETTINGS_KEY_ALLOWLIST, DOMAIN_ALLOWLIST } = require('../services/settingsAllowlist');
const { mergeProducts, MergeError } = require('../services/productMergeService');
const { isGuardedMutatingRoute } = require('../services/routeGuardAudit');

const PUBLIC_SETTING_KEYS = new Set([
  'storeName', // Needed for printing receipts and displaying the shop name
  'storeAddress', // Needed for printing receipts header
  'storePhone', // Needed for printing receipts header
  'taxId', // Needed for official invoices/receipts
  'currency', // Needed across the app to display prices
  'taxPercent', // Needed to calculate VAT/taxes on checkout
  'invoiceFooter', // Needed for printing receipts footer note
  'paperSize', // Needed for POS print layout sizing (e.g. 80mm vs A4)
  'showLogoOnInvoice', // Needed for receipt rendering
  'creditMarkupPct', // Needed to calculate markup for credit sales in cartLogic
  'defaultMinStock', // Needed for inventory alerts (though cashiers might not need it, it's safe)
  'barcodeSound', // Needed to toggle sounds on barcode scan in POS
  'lockDate', // Needed to prevent cashiers from editing old records
  'allowNegativeStock', // Needed to allow/block checkout when stock is 0
  'printMode', // ESC/POS print mode (browser, escpos_network, escpos_usb)
  'printerIp', // Network printer IP address
  'printerPort', // Network printer TCP port (default 9100)
  'autoOpenDrawer', // Automatically kick open cash drawer on cash payment
  'autoPrintInvoice', // Automatically print receipt upon checkout
]);

// 1. Get all settings
router.get('/settings', (req, res) => {
  try {
    const role = typeof req.user?.role === 'string' ? req.user.role : req.user?.role?.name;
    const isAdminOrManager = role === 'admin' || role === 'manager';
    const rows = db.prepare('SELECT key, value FROM settings').all();

    const safe = {};
    const secretsStatus = {};

    for (const r of rows) {
      if (isAdminOrManager) {
        if (isSecretSettingKey(r.key)) {
          secretsStatus[`${r.key}_set`] = !!(r.value && String(r.value).trim());
        } else {
          safe[r.key] = r.value;
        }
      } else {
        // Non-privileged user: only allow PUBLIC_SETTING_KEYS
        if (PUBLIC_SETTING_KEYS.has(r.key)) {
          safe[r.key] = r.value;
        }
      }
    }

    // Non-privileged users do not get the _secrets map at all
    const settingsPayload = isAdminOrManager ? { ...safe, _secrets: secretsStatus } : { ...safe };

    res.json({ success: true, settings: settingsPayload });
  } catch (error) {
    console.error('Error fetching settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2. Update settings
router.post('/settings', requireRole('admin'), (req, res) => {
  const settingsToUpdate = req.body;
  try {
    const ignoredKeys = [];
    const updateStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
    db.transaction(() => {
      for (const [key, value] of Object.entries(settingsToUpdate)) {
        if (key === '_secrets') continue;

        if (!SETTINGS_KEY_ALLOWLIST.has(key)) {
          ignoredKeys.push(key);
          continue;
        }

        if (isSecretSettingKey(key)) {
          const strVal = String(value || '').trim();
          if (!strVal) continue;
        }

        updateStmt.run(key, typeof value === 'string' ? value : JSON.stringify(value));
      }
    })();
    const responsePayload = { success: true, message: 'Settings saved successfully' };
    if (ignoredKeys.length > 0) responsePayload.ignored = ignoredKeys;
    res.json(responsePayload);
  } catch (error) {
    console.error('Error saving settings:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// 2b. Domain-scoped settings (Modular Settings Architecture)
// 3. Test Gemini API Key
router.post('/settings/test-gemini', requireRole('admin'), async (req, res) => {
  const { modelName } = req.body;
  // Load the key strictly from server config/settings
  const apiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ success: false, message: 'API Key is required.' });
  }
  try {
    const testGenAI = new GoogleGenerativeAI(apiKey);
    const testModel = testGenAI.getGenerativeModel({ model: modelName || 'gemini-1.5-flash' });
    const result = await testModel.generateContent('Say exactly: "Gemini API works."');
    if (result.response.text().includes('works')) {
      res.json({ success: true, message: 'Connection successful' });
    } else {
      res.json({ success: false, message: 'Unexpected response' });
    }
  } catch (error) {
    console.error('Gemini Test Error:', error);
    res.json({ success: false, message: error.message });
  }
});

router.get('/settings/:domain', requireRole('admin', 'manager'), (req, res) => {
  try {
    if (!DOMAIN_ALLOWLIST.has(req.params.domain) || isSecretSettingKey(req.params.domain)) {
      return res.status(404).json({ success: false, error: 'Unknown settings domain' });
    }
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(req.params.domain);
    if (!row) {
      return res.json({ success: true, data: null });
    }
    let parsed;
    try {
      parsed = JSON.parse(row.value);
    } catch {
      parsed = row.value;
    }
    res.json({ success: true, data: parsed });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

router.post('/settings/:domain', requireRole('admin'), (req, res) => {
  try {
    if (!DOMAIN_ALLOWLIST.has(req.params.domain) || isSecretSettingKey(req.params.domain)) {
      return res.status(404).json({ success: false, error: 'Unknown settings domain' });
    }
    const valueToStore = JSON.stringify({
      schemaVersion: 1,
      data: req.body?.data,
      updatedAt: new Date().toISOString(),
    });
    db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(
      req.params.domain,
      valueToStore
    );
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// 3. Test Gemini API Key
router.post('/settings/test-gemini', requireRole('admin'), async (req, res) => {
  const { modelName } = req.body;
  // Load the key strictly from server config/settings
  const apiKey =
    db.prepare('SELECT value FROM settings WHERE key = ?').get('geminiApiKey')?.value ||
    process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.json({ success: false, message: 'API Key is required.' });
  }
  try {
    const testGenAI = new GoogleGenerativeAI(apiKey);
    const fallbackModels = [modelName, 'gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.0-flash'];

    let result;
    let lastError;
    let successfulModel = '';

    for (const m of fallbackModels) {
      if (!m) continue;
      try {
        const testModel = testGenAI.getGenerativeModel({ model: m });
        result = await testModel.generateContent(
          "Reply with EXACTLY the word 'OK' and nothing else."
        );
        successfulModel = m;
        break;
      } catch (e) {
        lastError = e;
      }
    }

    if (!result) {
      throw lastError || new Error('All Gemini models failed.');
    }

    const text = result.response.text().trim();
    if (text.includes('OK') || text.includes('ok')) {
      res.json({
        success: true,
        message: 'Connection Successful! (Used: ' + successfulModel + ')',
      });
    } else {
      res.json({ success: true, message: 'Connected, but received unexpected response: ' + text });
    }
  } catch (error) {
    console.error('Gemini Test Error:', error);
    res.json({ success: false, message: error.message });
  }
});

router.get('/system/doctor/diagnose', requireRole('admin'), (req, res) => {
  try {
    // 1. Loss: buyPrice > sellPrice
    const lossProducts = db.prepare('SELECT * FROM products WHERE buyPrice > sellPrice').all();

    // 2. Barcode issues: missing or duplicate
    const missingBarcode = db
      .prepare("SELECT * FROM products WHERE barcode IS NULL OR barcode = ''")
      .all();
    const duplicateBarcodesList = db
      .prepare(
        "SELECT barcode FROM products WHERE barcode IS NOT NULL AND barcode != '' GROUP BY barcode HAVING COUNT(barcode) > 1"
      )
      .all();
    const duplicateBarcodes = duplicateBarcodesList.map(b => b.barcode);
    let duplicateProducts = [];
    if (duplicateBarcodes.length > 0) {
      const placeholders = duplicateBarcodes.map(() => '?').join(',');
      duplicateProducts = db
        .prepare(`SELECT * FROM products WHERE barcode IN (${placeholders})`)
        .all(...duplicateBarcodes);
    }
    const barcodeProducts = [...missingBarcode, ...duplicateProducts];

    // 3. Zero price
    const zeroPriceProducts = db.prepare('SELECT * FROM products WHERE sellPrice <= 0').all();

    // 4. Negative stock
    const negativeStockProducts = db
      .prepare('SELECT * FROM products WHERE warehouseStock < 0 OR shopStock < 0')
      .all();

    // 5. Zero cost (Missing cost)
    const zeroCostProducts = db.prepare('SELECT * FROM products WHERE buyPrice <= 0').all();

    // 6. Uncategorized
    const uncategorizedProducts = db
      .prepare(
        "SELECT * FROM products WHERE category IS NULL OR category = '' OR category = 'أخرى'"
      )
      .all();

    // 7. Missing images
    const missingImageProducts = db
      .prepare("SELECT * FROM products WHERE imageUrl IS NULL OR imageUrl = ''")
      .all();

    // 8. Duplicate names
    const duplicateNamesList = db
      .prepare(
        "SELECT name FROM products WHERE name IS NOT NULL AND name != '' GROUP BY name HAVING COUNT(name) > 1"
      )
      .all();
    const duplicateNames = duplicateNamesList.map(n => n.name);
    let duplicateNameProducts = [];
    if (duplicateNames.length > 0) {
      const placeholders = duplicateNames.map(() => '?').join(',');
      duplicateNameProducts = db
        .prepare(`SELECT * FROM products WHERE name IN (${placeholders})`)
        .all(...duplicateNames);
    }

    res.json({
      success: true,
      data: {
        loss: lossProducts || [],
        barcode: barcodeProducts || [],
        zeroPrice: zeroPriceProducts || [],
        negativeStock: negativeStockProducts || [],
        zeroCost: zeroCostProducts || [],
        uncategorized: uncategorizedProducts || [],
        missingImages: missingImageProducts || [],
        duplicateNames: duplicateNameProducts || [],
      },
    });
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

const { requireIdempotency, sealIdempotencyKey } = require('../middleware/idempotencyMiddleware');

router.post('/system/doctor/fix', requireRole('admin'), requireIdempotency, (req, res) => {
  const { type } = req.body; // type: 'negativeStock', 'missingBarcode', 'zeroPrice', 'loss'
  try {
    const updateBarcodeStmt = db.prepare('UPDATE products SET barcode = ? WHERE id = ?');

    db.transaction(() => {
      if (type === 'negativeStock') {
        const negativeProducts = db
          .prepare(
            'SELECT id, warehouseStock, shopStock FROM products WHERE warehouseStock < 0 OR shopStock < 0'
          )
          .all();

        const updateWh = db.prepare('UPDATE products SET warehouseStock = 0 WHERE id = ?');
        const updateShop = db.prepare('UPDATE products SET shopStock = 0 WHERE id = ?');

        const insertLedger = db.prepare(`
          INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
          VALUES (?, ?, ?, 0, 'تصحيح', 'Auto-fix: negative stock', ?)
        `);

        for (const prod of negativeProducts) {
          if (prod.warehouseStock < 0) {
            insertLedger.run(
              prod.id,
              'warehouse',
              Math.abs(prod.warehouseStock),
              req.user?.id || 1
            );
            updateWh.run(prod.id);
          }
          if (prod.shopStock < 0) {
            insertLedger.run(prod.id, 'shop', Math.abs(prod.shopStock), req.user?.id || 1);
            updateShop.run(prod.id);
          }
        }
      } else if (type === 'missingBarcode') {
        const missing = db
          .prepare("SELECT id FROM products WHERE barcode IS NULL OR barcode = ''")
          .all();
        for (const prod of missing) {
          const genBarcode = `GEN-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
          updateBarcodeStmt.run(genBarcode, prod.id);
        }
      } else if (type === 'zeroPrice') {
        // requires manual value from frontend for each, or a flat default
      }
    })();

    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);

    const responseData = { success: true };
    sealIdempotencyKey(res, req.user?.id || 1, responseData);
    res.json(responseData);
  } catch (err) {
    res.status(500).json({ success: false, error: err.message });
  }
});

router.post('/system/doctor/merge', requireRole('admin'), (req, res) => {
  const { targetProductId, sourceProductIds } = req.body;
  try {
    const { merged } = mergeProducts(db, { targetProductId, sourceProductIds });
    const updatedProducts = db.prepare('SELECT * FROM products').all();
    io.emit('products_updated', updatedProducts);
    res.json({ success: true, merged });
  } catch (err) {
    const status = err instanceof MergeError ? err.status : 500;
    res.status(status).json({ success: false, error: err.message });
  }
});

router.get('/system/network', (req, res) => {
  try {
    const interfaces = os.networkInterfaces();
    let localIp = '';

    // First pass: look for typical physical interfaces (Wi-Fi, Ethernet)
    for (const name of Object.keys(interfaces)) {
      if (
        name.toLowerCase().includes('vethernet') ||
        name.toLowerCase().includes('virtual') ||
        name.toLowerCase().includes('wsl')
      ) {
        continue; // Skip virtual adapters
      }
      for (const net of interfaces[name]) {
        if (net.family === 'IPv4' && !net.internal) {
          localIp = net.address;
          break;
        }
      }
      if (localIp) break;
    }

    // Fallback if no non-virtual IP found (just take the first one)
    if (!localIp) {
      for (const name of Object.keys(interfaces)) {
        for (const net of interfaces[name]) {
          if (net.family === 'IPv4' && !net.internal) {
            localIp = net.address;
            break;
          }
        }
        if (localIp) break;
      }
    }

    res.json({ ip: localIp || 'localhost' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/system/data-doctor/log', requireRole('admin'), (req, res) => {
  console.log('--- DATA DOCTOR ORPHAN LOG ---');
  console.log(JSON.stringify(req.body, null, 2));
  console.log('------------------------------');
  res.json({ success: true });
});

router.get('/system/audit-logs', requireRole('admin'), (req, res) => {
  try {
    const limit = Number(req.query.limit) || 100;
    const logs = db.prepare('SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ?').all(limit);
    // Parse JSON details to return structured objects
    const formatted = logs.map(l => ({
      ...l,
      details: l.details ? JSON.parse(l.details) : {},
    }));
    res.json(formatted);
  } catch {
    res.status(500).json({ error: 'Failed to fetch audit logs' });
  }
});

module.exports = { router, setIo };
