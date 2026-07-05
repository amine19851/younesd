

===== FILE: server/checkoutLogic.js (255 lines) =====
```javascript
const { addCents, subCents, mulCents } = require('./money');

function calculateCheckout(input) {
  const { cartTotal, amountPaid, hasCustomer, paymentMethod, creditMarkupPct } = input;

  let customerDebt = input.customerDebt || 0;
  let customerCreditBalance = input.customerCreditBalance || 0;

  let effectiveTotal = cartTotal;
  let markupAmount = 0;
  let usedCreditBalance = 0;
  let newDebtFromSale = 0;
  let surplusToCredit = 0;
  let changeDue = 0;
  let finalDebt = customerDebt;
  let finalCredit = customerCreditBalance;

  // 1. Calculate effective total and markup
  if (
    hasCustomer &&
    paymentMethod === 'credit' &&
    creditMarkupPct > 0 &&
    cartTotal > 0 &&
    !input.isReturn
  ) {
    markupAmount = mulCents(cartTotal, creditMarkupPct / 100);
    effectiveTotal = addCents(cartTotal, markupAmount);
  }

  // 2. No customer case
  if (!hasCustomer) {
    if (amountPaid > effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
    }
    return {
      effectiveTotal,
      markupAmount,
      usedCreditBalance: 0,
      newDebtFromSale: 0,
      surplusToCredit: 0,
      changeDue,
      finalDebt: 0,
      finalCredit: 0,
      finalNet: 0,
    };
  }

  // 3. With Customer
  if (cartTotal === 0) {
    surplusToCredit = amountPaid;
  } else if (paymentMethod === 'cash') {
    if (amountPaid >= effectiveTotal) {
      changeDue = subCents(amountPaid, effectiveTotal);
    } else {
      newDebtFromSale = subCents(effectiveTotal, amountPaid);
    }
  } else if (paymentMethod === 'credit') {
    if (amountPaid >= effectiveTotal) {
      surplusToCredit = subCents(amountPaid, effectiveTotal);
    } else {
      let remainingToPay = subCents(effectiveTotal, amountPaid);

      if (customerCreditBalance > 0) {
        if (customerCreditBalance >= remainingToPay) {
          usedCreditBalance = remainingToPay;
          remainingToPay = 0;
        } else {
          usedCreditBalance = customerCreditBalance;
          remainingToPay = subCents(remainingToPay, usedCreditBalance);
        }
      }

      newDebtFromSale = remainingToPay;
    }
  }

  finalCredit = addCents(subCents(customerCreditBalance, usedCreditBalance), surplusToCredit);
  finalDebt = addCents(customerDebt, newDebtFromSale);

  if (finalCredit > 0 && finalDebt > 0) {
    if (finalCredit >= finalDebt) {
      finalCredit = subCents(finalCredit, finalDebt);
      finalDebt = 0;
    } else {
      finalDebt = subCents(finalDebt, finalCredit);
      finalCredit = 0;
    }
  }

  const finalNet = subCents(finalCredit, finalDebt);

  return {
    effectiveTotal,
    markupAmount,
    usedCreditBalance,
    newDebtFromSale,
    surplusToCredit,
    changeDue,
    finalDebt,
    finalCredit,
    finalNet,
  };
}

function buildLedgerEntries(input) {
  const {
    now,
    newDocId,
    isDebtSettlement,
    isNetReturn,
    advancePayment,
    paymentMethod,
    addChangeToCredit,
    effectiveTotal,
    newDebtFromSale,
    usedCreditBalance,
  } = input;

  let surplusToCredit = input.surplusToCredit;

  if (!isNetReturn && !isDebtSettlement && paymentMethod === 'cash') {
    if (advancePayment > effectiveTotal && addChangeToCredit) {
      surplusToCredit = subCents(advancePayment, effectiveTotal);
    }
  }

  if (isDebtSettlement) {
    surplusToCredit = advancePayment;
  }

  const dateStr = new Date(now).toISOString();
  let entries = [];

  if (isDebtSettlement) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'Cash',
        debit: advancePayment,
        credit: 0,
        description: 'دفع دين',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: advancePayment,
        description: 'سداد دين',
        documentRef: newDocId,
      },
    ];
  } else if (isNetReturn) {
    entries = [
      {
        id: `LED-${now}-1`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: effectiveTotal,
        description: 'مبيعات مستردة (دين)',
        documentRef: newDocId,
      },
      {
        id: `LED-${now}-2`,
        date: dateStr,
        account: 'SalesRevenue',
        debit: effectiveTotal,
        credit: 0,
        description: 'مبيعات مستردة',
        documentRef: newDocId,
      },
    ];
  } else {
    let cashAmount = advancePayment;

    if (paymentMethod === 'cash' && !addChangeToCredit && cashAmount > effectiveTotal) {
      cashAmount = effectiveTotal;
    }

    entries.push({
      id: `LED-${now}-SR`,
      date: dateStr,
      account: 'SalesRevenue',
      debit: 0,
      credit: effectiveTotal,
      description: 'مبيعات',
      documentRef: newDocId,
    });

    if (cashAmount > 0) {
      entries.push({
        id: `LED-${now}-CSH`,
        date: dateStr,
        account: 'Cash',
        debit: cashAmount,
        credit: 0,
        description: 'دفع نقدي',
        documentRef: newDocId,
      });
    }

    if (newDebtFromSale > 0) {
      entries.push({
        id: `LED-${now}-AR`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: newDebtFromSale,
        credit: 0,
        description: 'مبيعات آجل (دين)',
        documentRef: newDocId,
      });
    }

    if (usedCreditBalance > 0) {
      entries.push({
        id: `LED-${now}-UCB`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: usedCreditBalance,
        credit: 0,
        description: 'خصم من الرصيد',
        documentRef: newDocId,
      });
    }

    if (surplusToCredit > 0) {
      entries.push({
        id: `LED-${now}-STC`,
        date: dateStr,
        account: 'AccountsReceivable',
        debit: 0,
        credit: surplusToCredit,
        description: 'رصيد زائد للزبون',
        documentRef: newDocId,
      });
    }
  }

  const totalDebit = entries.reduce((sum, e) => addCents(sum, e.debit), 0);
  const totalCredit = entries.reduce((sum, e) => addCents(sum, e.credit), 0);
  if (totalDebit !== totalCredit) {
    throw new Error(`القيد غير متوازن: المدين ${totalDebit} والدائن ${totalCredit}`);
  }

  return entries;
}

module.exports = {
  calculateCheckout,
  buildLedgerEntries,
};

```


===== FILE: server/db.js (259 lines) =====
```javascript
// ==========================================
// قاعدة البيانات - محرك SQLite (db.js)
// ==========================================
const Database = require('better-sqlite3');
const path = require('path');

const dbDir = process.env.DATABASE_DIR || __dirname;
const db = new Database(path.join(dbDir, 'database.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

// integrity check on boot; if it fails, do NOT keep writing to a corrupt file
const integrity = db.pragma('integrity_check', { simple: true });
if (integrity !== 'ok') {
  console.error('[DB] integrity_check FAILED:', integrity);
  console.error('[DB] Restore from the latest backup before continuing.');
  // Auto-restore could go here; for now, fail fast
  process.exit(1);
}

db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT,
    wholesaleBarcode TEXT,
    name TEXT NOT NULL,
    category TEXT,
    unitType TEXT,
    unitsPerPack INTEGER,
    buyPrice REAL, sellPrice REAL, creditPrice REAL, wholesalePrice REAL, semiWholesalePrice REAL,
    shopStock INTEGER DEFAULT 0, warehouseStock INTEGER DEFAULT 0, minStock INTEGER DEFAULT 10,
    expiryBatches TEXT DEFAULT '[]', salesHistory TEXT DEFAULT '[]', metadata TEXT DEFAULT '{}',
    status TEXT, imageUrl TEXT
  );

  CREATE TABLE IF NOT EXISTS customers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    phone TEXT,
    category TEXT DEFAULT 'عادي',
    creditLimit REAL DEFAULT 10000,
    currentDebt REAL DEFAULT 0,
    creditBalance REAL DEFAULT 0,
    loyaltyPoints INTEGER DEFAULT 0,
    lifetimeValue REAL DEFAULT 0,
    blacklist INTEGER DEFAULT 0,
    address TEXT,
    note TEXT
  );

  CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    type TEXT,
    date TEXT,
    amount REAL,
    status TEXT,
    details TEXT,
    metadata TEXT DEFAULT '{}'
  );

  CREATE TABLE IF NOT EXISTS ledger (
    id TEXT PRIMARY KEY,
    date TEXT,
    account TEXT,
    debit REAL DEFAULT 0,
    credit REAL DEFAULT 0,
    description TEXT,
    documentRef TEXT
  );

  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    date TEXT,
    customerName TEXT,
    type TEXT,
    amount REAL,
    remainingDebt REAL,
    method TEXT,
    cashier TEXT,
    items TEXT,
    isVoided INTEGER DEFAULT 0
  );

  CREATE INDEX IF NOT EXISTS idx_products_search ON products(barcode, name);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_barcode ON products(barcode) WHERE barcode IS NOT NULL AND barcode != '';
  CREATE INDEX IF NOT EXISTS idx_docs_date ON documents(date);
  CREATE INDEX IF NOT EXISTS idx_ledger_ref ON ledger(documentRef);

  CREATE TABLE IF NOT EXISTS stock_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    location TEXT NOT NULL, -- 'shop' or 'warehouse'
    qty_change REAL NOT NULL,
    valuation_rate REAL NOT NULL,
    posting_date TEXT DEFAULT (datetime('now', 'localtime')),
    voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
    voucher_ref TEXT,
    created_by TEXT,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE INDEX IF NOT EXISTS idx_stock_ledger_prod ON stock_ledger(product_id);
  CREATE INDEX IF NOT EXISTS idx_stock_ledger_date ON stock_ledger(posting_date);

  CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    document_id TEXT
  );

  CREATE TABLE IF NOT EXISTS processed_ops (
    op_id TEXT PRIMARY KEY,
    result_payload TEXT
  );

  CREATE TABLE IF NOT EXISTS app_users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'cashier',
    display_name TEXT,
    status TEXT NOT NULL DEFAULT 'active',
    created_at TEXT DEFAULT (datetime('now'))
  );
`);

const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const hash = pw => bcrypt.hashSync(pw, 10);

// 1) Ensure must_change_password column exists
const cols = db
  .prepare(`PRAGMA table_info(app_users)`)
  .all()
  .map(c => c.name);
if (!cols.includes('must_change_password')) {
  db.exec(`ALTER TABLE app_users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0`);
}

// 2) Seed Initial Admin
function seedInitialAdmin() {
  try {
    const { c } = db.prepare(`SELECT COUNT(*) AS c FROM app_users`).get();
    if (c > 0) return; // never overwrite existing users

    const initialPw =
      process.env.ADMIN_INITIAL_PASSWORD || crypto.randomBytes(9).toString('base64url'); // ~12 chars, URL-safe
    const pwHash = hash(initialPw);

    db.prepare(
      `
        INSERT INTO app_users (username, password_hash, role, display_name, must_change_password)
        VALUES (?, ?, 'admin', 'Admin', 1)
      `
    ).run('admin', pwHash);

    if (!process.env.ADMIN_INITIAL_PASSWORD) {
      console.log('\n===== INITIAL ADMIN (shown ONCE) =====');
      console.log('  username: admin');
      console.log('  password: ' + initialPw);
      console.log('  You MUST change this on first login.');
      console.log('======================================\n');
    }
  } catch (e) {
    console.error('[db] seed admin failed:', e.message);
  }
}

seedInitialAdmin();

// Helper to record stock ledger entry
function recordStockLedgerEntry(
  productId,
  location,
  qtyChange,
  valuationRate,
  voucherType,
  voucherRef,
  createdBy
) {
  try {
    const stmt = db.prepare(`
      INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type, voucher_ref, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      productId,
      location,
      qtyChange,
      valuationRate,
      voucherType,
      voucherRef || null,
      createdBy || null
    );
  } catch (err) {
    console.error('Error logging stock ledger entry:', err);
  }
}

const tableInfo = db.pragma('table_info(customers)');
const hasCreditBalance = tableInfo.some(col => col.name === 'creditBalance');
if (!hasCreditBalance) {
  db.exec('ALTER TABLE customers ADD COLUMN creditBalance REAL DEFAULT 0;');
}

const pcols = db.prepare('PRAGMA table_info(products)').all();
if (!pcols.some(c => c.name === 'updated_at')) {
  db.exec('ALTER TABLE products ADD COLUMN updated_at TEXT');
  db.exec("UPDATE products SET updated_at = datetime('now') WHERE updated_at IS NULL");
}
if (!pcols.some(c => c.name === 'idempotencyKey')) {
  db.exec('ALTER TABLE products ADD COLUMN idempotencyKey TEXT');
}
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_products_idem ON products(idempotencyKey) WHERE idempotencyKey IS NOT NULL'
);

db.exec(`
  CREATE TRIGGER IF NOT EXISTS products_set_updated_at
  AFTER UPDATE ON products FOR EACH ROW
  WHEN NEW.updated_at = OLD.updated_at
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
`);
db.exec(`
  CREATE TRIGGER IF NOT EXISTS products_set_updated_at_insert
  AFTER INSERT ON products FOR EACH ROW
  WHEN NEW.updated_at IS NULL
  BEGIN
    UPDATE products SET updated_at = datetime('now') WHERE id = NEW.id;
  END;
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS inventory_adjustments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    productId INTEGER NOT NULL,
    oldShop INTEGER, oldWarehouse INTEGER,
    countedShop INTEGER, countedWarehouse INTEGER,
    diffShop INTEGER, diffWarehouse INTEGER,
    valueDiff REAL,
    reason TEXT,
    created_by TEXT,
    idempotencyKey TEXT UNIQUE,
    created_at TEXT DEFAULT (datetime('now'))
  );
`);
const acols = db.prepare('PRAGMA table_info(inventory_adjustments)').all();
if (!acols.some(c => c.name === 'sessionId')) {
  db.exec('ALTER TABLE inventory_adjustments ADD COLUMN sessionId TEXT');
}
db.exec('CREATE INDEX IF NOT EXISTS idx_adj_session ON inventory_adjustments(sessionId)');
db.exec('CREATE INDEX IF NOT EXISTS idx_adj_created_at ON inventory_adjustments(created_at)');

console.log('✅ Database Engine Ready.');

module.exports = { db, recordStockLedgerEntry };

```


===== FILE: server/idempotency.js (18 lines) =====
```javascript
// server/idempotency.js  (the idempotency_keys table from Step 2 is reused as-is)
function makeIdempotency(db) {
  const getKey = db.prepare('SELECT document_id FROM idempotency_keys WHERE key = ?');
  const putKey = db.prepare('INSERT INTO idempotency_keys(key, document_id) VALUES (?,?)');

  const getOp = db.prepare('SELECT result_payload FROM processed_ops WHERE op_id = ?');
  const putOp = db.prepare('INSERT INTO processed_ops(op_id, result_payload) VALUES (?,?)');

  return {
    find: key => getKey.get(key), // before the tx (fast path)
    record: (key, docId) => putKey.run(key, docId), // call INSIDE the transaction

    findOp: key => getOp.get(key),
    recordOp: (key, payload) => putOp.run(key, payload),
  };
}
module.exports = { makeIdempotency };

```


===== FILE: server/index.js (315 lines) =====
```javascript
require('dotenv').config({ path: __dirname + '/.env' }); // 🔒 حماية المفاتيح السرية
const express = require('express');
const cors = require('cors');
const Database = require('better-sqlite3');
const path = require('path');
const os = require('os');
const http = require('http');
const { processImage } = require('./services/imageService');
const { stringSimilarity } = require('./utils/stringSimilarity');
const { genAI } = require('./services/aiService');
const { upload } = require('./middleware/upload');
const { getLiveTickerData } = require('./services/statsService');
const checkoutLogic = require('./checkoutLogic');
const { toCents, fromCents, addCents, subCents, mulCents } = require('./money');

const { AR_ACCOUNT, AR_ACCOUNT_LEGACY } = require('./constants');

const {
  NODE_ENV,
  IS_PROD,
  PORT,
  API_TOKEN,
  GEMINI_API_KEY,
  ALLOWED_ORIGINS,
} = require('./config/env');
const { corsMiddleware } = require('./config/cors');
const { authMiddleware } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');

const app = express();
const server = http.createServer(app);

const socketService = require('./services/socketService');
const { io, wss } = socketService.initRealtime(server);
const { activeClients } = socketService;

const { runBackup, startBackupSchedule, logError } = require('./services/backupService');
startBackupSchedule();

// 🔒 إعداد مفتاح Gemini من ملف .env

const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

// tuned for a local desktop/LAN app; keep asset loading working
app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));

app.use(corsMiddleware);

// Body parsing: large limit ONLY for image/OCR routes, small default elsewhere.
app.use(['/api/ocr', '/api/ai/generate'], express.json({ limit: '50mb' }));
app.use(express.json({ limit: '5mb' }));

// Rate limiting
const globalLimiter = rateLimit({
  windowMs: 60000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
});
const aiLimiter = rateLimit({
  windowMs: 60000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
});

app.use('/api', globalLimiter);
app.use(['/api/ai', '/api/ocr', '/api/voice-command', '/api/predictive-restock'], aiLimiter);
app.use('/uploads', express.static(path.join(__dirname, '../public/uploads')));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', time: Date.now(), version: process.env.APP_VERSION || 'dev' });
});

app.use('/api', authMiddleware);

// AI routes (ai/generate, ocr/*, predictive-restock, voice-command, upload-bulk, fetch-temp-image, bulk-auto-*)
const aiRoutes = require('./routes/aiRoutes');
aiRoutes.setIo(io);
app.use('/api', aiRoutes.router);

// Inventory / Products / Customers / Ledger routes
const inventoryRoutes = require('./routes/inventoryRoutes');
inventoryRoutes.setIo(io);
app.use('/api', inventoryRoutes.router);

// POS / Checkout / Returns routes
const posRoutes = require('./routes/posRoutes');
posRoutes.setIo(io);
app.use('/api', posRoutes.router);

// System routes (settings, system doctor, network, backup)
const systemRoutes = require('./routes/systemRoutes');
systemRoutes.setIo(io);
app.use('/api', systemRoutes.router);

// Phone integration routes
const phoneRoutes = require('./routes/phoneRoutes');
phoneRoutes.setIo(io);
app.use('/api', phoneRoutes.router);

const reportRoutes = require('./routes/reportRoutes');
reportRoutes.setIo(io);
app.use('/api', reportRoutes.router);

const authRoutes = require('./routes/authRoutes');
app.use('/api', authRoutes);

const syncRoutes = require('./routes/syncRoutes');
app.use('/api', syncRoutes);

// ==========================================
// 1. قاعدة البيانات (SQLite) - أداء صاروخي
// ==========================================
const { db, recordStockLedgerEntry } = require('./db');
db.pragma('journal_mode = WAL'); // تسريع القراءة/الكتابة المتزامنة
db.pragma('synchronous = NORMAL'); // تحسين سرعة الكتابة على القرص

db.exec(`
  CREATE TABLE IF NOT EXISTS idempotency_keys (
    key TEXT PRIMARY KEY,
    document_id TEXT
  );
`);

const { idem } = require('./services/idempotencyService');

// 🚀 إنشاء فهارس (Indexes) مركبة لتسريع البحث إلى 0.001 ثانية
db.exec(`
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    barcode TEXT,
    wholesaleBarcode TEXT,
    name TEXT NOT NULL,
    category TEXT,
    unitType TEXT,
    unitsPerPack INTEGER,
    buyPrice REAL, sellPrice REAL, creditPrice REAL, wholesalePrice REAL, semiWholesalePrice REAL,
    shopStock INTEGER DEFAULT 0, warehouseStock INTEGER DEFAULT 0, minStock INTEGER DEFAULT 10,
    expiryBatches TEXT DEFAULT '[]', salesHistory TEXT DEFAULT '[]', metadata TEXT DEFAULT '{}',
    status TEXT, imageUrl TEXT
  );
  
  -- 🚀 فهارس السرعة القصوى
  CREATE INDEX IF NOT EXISTS idx_products_search ON products(barcode, name);
  CREATE INDEX IF NOT EXISTS idx_products_category ON products(category);
  CREATE INDEX IF NOT EXISTS idx_products_status ON products(status);
  -- افترضنا أن جداول ledger وباقي الجداول تم إنشاؤها مسبقاً في كود قديم

  CREATE TABLE IF NOT EXISTS stock_ledger (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL,
    location TEXT NOT NULL, -- 'shop' or 'warehouse'
    qty_change REAL NOT NULL,
    valuation_rate REAL NOT NULL,
    posting_date TEXT DEFAULT (datetime('now', 'localtime')),
    voucher_type TEXT NOT NULL, -- (Sales Invoice, Purchase Receipt, Stock Reconciliation, Manual Adjustment)
    voucher_ref TEXT,
    created_by TEXT,
    FOREIGN KEY (product_id) REFERENCES products(id)
  );

  CREATE INDEX IF NOT EXISTS idx_stock_ledger_prod ON stock_ledger(product_id);
  CREATE INDEX IF NOT EXISTS idx_stock_ledger_date ON stock_ledger(posting_date);

  -- 🚀 Aliases Table (ERPNext style learning)
  CREATE TABLE IF NOT EXISTS item_aliases (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    supplier_item_name TEXT NOT NULL UNIQUE,
    internal_product_id INTEGER NOT NULL,
    confidence_score INTEGER DEFAULT 100,
    created_at TEXT DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (internal_product_id) REFERENCES products(id)
  );
  CREATE INDEX IF NOT EXISTS idx_item_aliases_name ON item_aliases(supplier_item_name);

  -- 🚀 Settings Table (Key-Value Store)
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

// 🛠️ Insert default settings if they don't exist
const defaultSettings = [
  { key: 'geminiApiKey', value: process.env.GEMINI_API_KEY || '' },
  { key: 'geminiModel', value: 'gemini-flash-latest' },
  { key: 'geminiTemperature', value: '0.2' },
  {
    key: 'geminiPrompt',
    value: 'قم بقراءة هذه الفاتورة واستخراج المنتجات والأسعار في شكل مصفوفة JSON.',
  },
  { key: 'storeName', value: 'سوبرماركت يونس (YOUNES SUPERMARKET)' },
  { key: 'storePhone', value: '0550112233' },
  { key: 'storeAddress', value: 'حي 5 جويلية، باب الزوار، الجزائر' },
  { key: 'storeNif', value: '198735120045612' },
  { key: 'storeRc', value: '16/00-0987451B12' },
  { key: 'storeNis', value: '0001234567891234' },
  { key: 'storeFooter', value: 'شكراً لزيارتكم! البضاعة المباعة لا ترد ولا تستبدل بعد 3 أيام.' },
];
const insertSettingStmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
db.transaction(() => {
  for (const s of defaultSettings) {
    insertSettingStmt.run(s.key, s.value);
  }
})();

const fs = require('fs');
// ==========================================
// 🚀 نظام الحماية: المجلدات، السجلات، والنسخ الاحتياطي
// ==========================================

// Helper to record stock ledger entry (deleted, using db.js version)

console.log('✅ Database Engine & Backup System Ready.');

io.on('connection', socket => {
  console.log(`🟢 جهاز متصل: ${socket.id}`);
});

// ==========================================
// 2. مسارات الـ API (Endpoints)
// ==========================================

// system APIs (ip, tunnel, backup, settings) moved to systemRoutes.js

// trackAiUsage moved to aiRoutes.js

// GET /api/products, /api/ledger, /api/customers, /api/documents, /api/transactions moved to inventoryRoutes.js

// GET /api/sales/today, POST /api/returns, POST /api/checkout moved to posRoutes.js
// ocr/scan-invoice, ocr/save-alias, predictive-restock, ocr/extract-date moved to aiRoutes.js

// ==========================================
// 🚀 رابط تحميل التطبيق للأندرويد بالصيغة الصحيحة والمسمى الصحيح
app.get('/download-app', (req, res) => {
  const apkPath = path.join(__dirname, '..', 'public', 'app.apk');
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.download(apkPath, 'YounesPOS.apk');
});

// phone endpoints (barcode, ocr) moved to phoneRoutes.js
// getLiveTickerData moved to statsService.js

function broadcastLiveTicker() {
  const data = JSON.stringify(getLiveTickerData());
  activeClients.forEach(client => {
    if (client.readyState === 1) {
      // OPEN
      client.send(data);
    }
  });
}

// بث الإحصائيات كل 5 ثواني
setInterval(broadcastLiveTicker, 5000);

wss.on('connection', ws => {
  console.log('🟢 WebSocket client connected (Owner Dashboard)');
  activeClients.push(ws);
  ws.send(JSON.stringify(getLiveTickerData()));

  ws.on('close', () => {
    activeClients = activeClients.filter(client => client !== ws);
    console.log('🔴 WebSocket client disconnected (Owner Dashboard)');
  });
});

// POST /api/products, PUT /api/products/:id, DELETE /api/products/:id moved to inventoryRoutes.js

// POST /api/inventory/pack-unpack, /api/inventory/adjust moved to inventoryRoutes.js

// GET /api/inventory/ledger, POST /api/inventory/reconcile, GET /api/inventory/valuation moved to inventoryRoutes.js

// POST /api/purchase moved to inventoryRoutes.js

// POST /api/customers, PUT, DELETE, :id/payment, GET :id/ledger moved to inventoryRoutes.js

// POST+PUT+DELETE /api/customers, :id/payment, :id/ledger moved to inventoryRoutes.js

// upload-bulk, image fetch helpers+handlers, bulk-auto-categorize moved to aiRoutes.js

// system doctor APIs, settings, network, and ghost-items moved to systemRoutes.js and phoneRoutes.js

// central error handler — logs, never crashes silently, returns clean 500
app.use((err, req, res, next) => {
  console.error('[UNHANDLED]', req.method, req.originalUrl, err?.message, err?.stack);
  if (!res.headersSent) res.status(500).json({ error: 'Internal Server Error' });
});

process.on('uncaughtException', e => console.error('[uncaughtException]', e));
process.on('unhandledRejection', e => console.error('[unhandledRejection]', e));

if (process.env.NODE_ENV !== 'test') {
  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`🚀 Ferrari Backend Engine running on ${HOST}:${PORT}`);
  });

  const shutdown = async () => {
    console.log('\n🛑 Shutting down gracefully...');
    try {
      await runBackup(false);
    } catch (err) {
      console.error('Backup failed on shutdown:', err);
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { app, server, db };

```
