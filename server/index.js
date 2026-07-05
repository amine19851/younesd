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
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        connectSrc: ["'self'", 'ws:', 'wss:'],
        imgSrc: ["'self'", 'data:', 'blob:'],
        styleSrc: ["'self'", "'unsafe-inline'"],
        scriptSrc: ["'self'"],
        fontSrc: ["'self'", 'data:'],
      },
    },
    crossOriginResourcePolicy: false,
  })
);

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

// Treasury routes
const treasuryRoutes = require('./routes/treasuryRoutes');
treasuryRoutes.setIo(io);
app.use('/api', treasuryRoutes.router);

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
