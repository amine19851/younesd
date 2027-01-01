const { isTestEnvironment } = require('./lib/isTestEnvironment');
if (!isTestEnvironment()) {
  require('dotenv').config({ path: __dirname + '/.env' }); // 🔒 حماية المفاتيح السرية
}
const express = require('express');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { PORT } = require('./config/env');
const { corsMiddleware } = require('./config/cors');
const { authMiddleware } = require('./middleware/auth');

const app = express();
app.set('trust proxy', false); // LAN/VPN deployment, XFF must never be trusted
const server = http.createServer(app);
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 150000;

const socketService = require('./services/socketService');
socketService.initRealtime(server);
const io = socketService.getScopedIo();

const { runBackup, startBackupSchedule, stopBackupSchedule } = require('./services/backupService');
let backupScheduleTimer = null;
let auditChainWatch = null;

function initAutoBackupSchedule() {
  if (isTestEnvironment()) return null;
  try {
    const { db: bootDb } = require('./db');
    const row = bootDb.prepare("SELECT value FROM settings WHERE key = 'autoBackupLocal'").get();
    const autoBackupEnabled =
      row?.value === undefined || (row.value !== 'false' && row.value !== '0');
    if (autoBackupEnabled) {
      return startBackupSchedule();
    }
  } catch {
    return startBackupSchedule();
  }
  return null;
}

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
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        frameAncestors: ["'self'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: null,
      },
    },
    crossOriginResourcePolicy: { policy: 'same-site' },
  })
);

const { gzipMiddleware } = require('./middleware/gzipMiddleware');
app.use(corsMiddleware);
app.use(gzipMiddleware({ threshold: 1024 }));

// Rate limiting (raise threshold in E2E/test harnesses so fast CI runners do not exhaust 1-min window across specs)
const globalLimiter = rateLimit({
  windowMs: 60000,
  max: isTestEnvironment() ? 10000 : 1200,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
});
const aiLimiter = rateLimit({
  windowMs: 60000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  validate: { xForwardedForHeader: false },
  skip: req => {
    const p = String(req.originalUrl || req.url || '').split('?')[0];
    return (
      p.endsWith('/status') ||
      p.endsWith('/cancel') ||
      p.startsWith('/api/ocr/attachments') ||
      p.startsWith('/api/ocr/aliases') ||
      p.startsWith('/api/ocr/supplier-aliases') ||
      p === '/api/ocr/save-alias' ||
      p === '/api/ocr/save-supplier-alias' ||
      p === '/api/ocr/check-duplicate-invoice'
    );
  },
});

app.use('/api', globalLimiter);
app.use(
  [
    '/api/ai',
    '/api/ocr',
    '/api/phone/ocr',
    '/api/phone/analytics',
    '/api/voice-command',
    '/api/predictive-restock',
    '/api/settings/test-gemini',
    '/api/products/bulk-auto-categorize',
    '/api/fetch-temp-image',
    '/api/products/smart-lookup-barcode',
    '/api/products/bulk-auto-fetch-images',
  ],
  aiLimiter
);
const { uploadsDir } = require('./config/paths');
const { migrateInlineBase64ProductImages } = require('./services/imageService');
const { ALLOWED_IMAGE_EXTENSIONS } = require('./middleware/upload');
// Block public unauthenticated access to sensitive financial invoice scans & attachments
app.use('/uploads/attachments', (req, res) => {
  res.status(403).json({ error: 'forbidden: attachments require authentication' });
});
app.use('/uploads', (req, res, next) => {
  const reqPath = (req.path || '').split('?')[0];
  const ext = path.extname(path.basename(reqPath)).toLowerCase();
  if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
    return res.status(403).json({ error: 'forbidden: unsupported upload asset type' });
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  // P1-3: never let a browser treat an uploaded file as a document.
  res.setHeader('Content-Disposition', `inline; filename="${path.basename(reqPath)}"`);
  next();
});
app.use('/uploads', express.static(uploadsDir, { dotfiles: 'deny', index: false }));
const legacyUploadsDir = path.join(__dirname, '../public/uploads');
if (legacyUploadsDir !== uploadsDir && fs.existsSync(legacyUploadsDir)) {
  app.use('/uploads', express.static(legacyUploadsDir, { dotfiles: 'deny', index: false }));
}

const rootPkg = (() => {
  try {
    return require('../package.json');
  } catch {
    return { version: '1.1.1' };
  }
})();

function isLoopbackIp(ip) {
  if (!ip) return false;
  const clean = String(ip).split('%')[0].trim().toLowerCase();
  return (
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '::ffff:127.0.0.1' ||
    clean === 'localhost'
  );
}

function isAuthorizedHealthRequest(req) {
  if (!req) return false;
  if (req.user && req.user.isActive !== false) return true;
  if (isTestEnvironment() && process.env.VITEST && req.headers?.['x-test-role']) return true;

  const { extractSessionTokenFromCookie, validateSession } = require('./services/session.service');
  const cookieToken = extractSessionTokenFromCookie(req.headers?.cookie);
  if (cookieToken) {
    const validation = validateSession(db, cookieToken);
    if (validation.ok) {
      const user = require('./services/auth.service').loadUserById(db, validation.userId);
      if (user && user.isActive) return true;
    }
  }

  const authHeader = String(req.headers?.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (bearerToken) {
    try {
      const jwt = require('jsonwebtoken');
      const { JWT_SECRET } = require('./config/env');
      const decoded = jwt.verify(bearerToken, JWT_SECRET);
      const userId = decoded?.id ?? decoded?.uid;
      if (userId && decoded.tokenVersion !== undefined && decoded.tokenVersion !== null) {
        const userRow = db
          .prepare('SELECT is_active, token_version FROM users WHERE id = ?')
          .get(userId);
        if (userRow && userRow.is_active === 1 && userRow.token_version === decoded.tokenVersion) {
          return true;
        }
      }
    } catch {
      return false;
    }
  }

  return false;
}

function buildHealthPayload(req) {
  let serverTime = null;
  try {
    serverTime = db.prepare("SELECT datetime('now') AS t").get()?.t || null;
  } catch {
    serverTime = null;
  }
  const clientIp = req?.ip || req?.socket?.remoteAddress || req?.connection?.remoteAddress;
  const includeOperationalDetails = isLoopbackIp(clientIp) || isAuthorizedHealthRequest(req);
  if (!includeOperationalDetails) {
    return {
      status: 'ok',
      time: Date.now(),
      ...(serverTime ? { serverTime } : {}),
    };
  }
  let ledger = 'unknown';
  try {
    // ok | missing | broken — state only, never hashes, row ids or contents.
    ledger = require('./services/auditLog.service').ledgerHealth(db);
  } catch {
    ledger = 'unknown';
  }
  let dbEpoch = null;
  try {
    dbEpoch = require('./services/goLiveResetService').getOrCreateDbEpoch(db);
  } catch {
    dbEpoch = null;
  }
  return {
    status: 'ok',
    time: Date.now(),
    ...(serverTime ? { serverTime } : {}),
    ledger,
    version: process.env.APP_VERSION || rootPkg.version || '1.1.0',
    ...(dbEpoch ? { dbEpoch } : {}),
  };
}

app.get('/api/health', (req, res) => {
  res.json(buildHealthPayload(req));
});

const { attachSession } = require('./middleware/attachSession');
app.use(attachSession);
app.use('/api', authMiddleware);

app.use(['/api/ocr', '/api/phone/ocr', '/api/ai/generate'], express.json({ limit: '20mb' }));
app.use(express.json({ limit: '5mb' }));

app.use((err, req, res, next) => {
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Payload Too Large', code: 'PAYLOAD_TOO_LARGE' });
  }
  if (err && err.status === 400 && err.name === 'SyntaxError') {
    return res.status(400).json({ error: 'Bad Request', code: 'INVALID_JSON' });
  }
  next(err);
});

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

// Loyalty & Promotions routes
const loyaltyPromoRoutes = require('./routes/loyaltyPromoRoutes');
loyaltyPromoRoutes.setIo(io);
app.use('/api', loyaltyPromoRoutes.router);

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

const supplierRoutes = require('./routes/supplierRoutes');
if (supplierRoutes.setIo) supplierRoutes.setIo(io);
app.use('/api/suppliers', supplierRoutes);

const importRoutes = require('./routes/importRoutes');
if (importRoutes.setIo) importRoutes.setIo(io);
app.use('/api/import', importRoutes);

// auth endpoints (JWT legacy)
const authRoutes = require('./routes/authRoutes');
app.use('/api', authRoutes);

// session & identity (New V2 auth)
const authRoutesV2 = require('./routes/auth.routes');
app.use(authRoutesV2);

const usersRoutes = require('./routes/usersRoutes');
app.use('/api', usersRoutes);

const syncRoutes = require('./routes/syncRoutes');
app.use('/api', syncRoutes);

const mobileSyncRoutes = require('./routes/mobileSyncRoutes');
app.use('/api/mobile', mobileSyncRoutes);

const mobileRoutes = require('./routes/mobileRoutes');
app.use('/api/mobile', mobileRoutes);

const { shiftRouter } = require('./routes/shift.routes');
// shiftRouter.setIo(io); // We can refactor IO later, for now just mount it
app.use('/api/shifts', shiftRouter);

const { suspendedCartsRouter } = require('./routes/suspendedCarts.routes');
app.use(suspendedCartsRouter);

const hardwareRoutes = require('./routes/hardwareRoutes');
if (hardwareRoutes.setIo) hardwareRoutes.setIo(io);
app.use('/api/hardware', hardwareRoutes.router);

// db.js initialises the database, runs migrations, and seeds pragmas.
// Routes above pull it via require('../db') — this line gets the same cached instance.
const { db } = require('./db');

// 🛠️ Seed default non-identifying system settings (INSERT OR IGNORE — safe to run every boot).
// Store identity & fiscal IDs (storeName, storePhone, storeAddress, storeNif, storeRc, storeNis)
// are left unseeded so new installs configure their own shop profile cleanly.
{
  const defaults = [
    { key: 'geminiApiKey', value: '' },
    { key: 'geminiModel', value: 'gemini-helium' },
    { key: 'geminiTemperature', value: '0.2' },
    { key: 'autoBackupLocal', value: 'true' },
    {
      key: 'geminiPrompt',
      value: '',
    },
    { key: 'storeFooter', value: 'شكراً لزيارتكم!' },
  ];
  const stmt = db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  db.transaction(() => {
    for (const s of defaults) stmt.run(s.key, s.value);
  })();
  require('./services/goLiveResetService').getOrCreateDbEpoch(db);
}

console.log('✅ Database Engine & Backup System Ready.');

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
const { resolveDownloadableApkPath } = require('./utils/apkDownload');

app.head('/download-app', (req, res) => {
  const apkPath = resolveDownloadableApkPath();
  if (!apkPath) {
    return res.status(404).end();
  }
  try {
    const stat = fs.statSync(apkPath);
    if (!stat.isFile()) {
      return res.status(404).end();
    }
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Length', String(stat.size));
    return res.status(200).end();
  } catch {
    return res.status(404).end();
  }
});

app.get('/download-app', (req, res) => {
  const apkPath = resolveDownloadableApkPath();
  if (!apkPath) {
    return res.status(404).json({
      error:
        'حزمة تطبيق الأندرويد (APK) غير متوفرة حالياً على الخادم. يرجى نسخ ملف YounesPOS.apk إلى الهاتف مباشرة.',
    });
  }
  res.setHeader('Content-Type', 'application/vnd.android.package-archive');
  res.download(apkPath, 'YounesPOS.apk');
});

// phone endpoints (barcode, ocr) moved to phoneRoutes.js
// getLiveTickerData moved to statsService.js

// broadcastLiveTicker moved to socketService.js

// POST /api/products, PUT /api/products/:id, DELETE /api/products/:id moved to inventoryRoutes.js

// POST /api/inventory/pack-unpack, /api/inventory/adjust moved to inventoryRoutes.js

// GET /api/inventory/ledger, POST /api/inventory/reconcile, GET /api/inventory/valuation moved to inventoryRoutes.js

// POST /api/purchase moved to inventoryRoutes.js

// POST /api/customers, PUT, DELETE, :id/payment, GET :id/ledger moved to inventoryRoutes.js

// POST+PUT+DELETE /api/customers, :id/payment, :id/ledger moved to inventoryRoutes.js

// upload-bulk, image fetch helpers+handlers, bulk-auto-categorize moved to aiRoutes.js

// Serve static client bundle in production (Electron desktop / standalone production server)
const distPath = path.join(__dirname, '../dist');
if (require('fs').existsSync(distPath)) {
  // Prevent caching of service workers and manifest so clients stay in sync
  app.use((req, res, next) => {
    if (
      req.path === '/sw.js' ||
      req.path === '/registerSW.js' ||
      req.path === '/manifest.webmanifest'
    ) {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
    next();
  });

  app.use(express.static(distPath));
  app.use((req, res, next) => {
    if (req.method !== 'GET') return next();
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    // Do not return index.html for missing JS/CSS chunks; return 404 so browsers know chunk is missing
    if (req.path.startsWith('/assets/')) {
      return res.status(404).send('Asset not found');
    }
    // Prevent caching of index.html so Electron/browsers always get fresh manifest hashes
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// Cleanse secrets/passwords before logging
function sanitizeErrorPayload(body) {
  if (!body || typeof body !== 'object') return body;
  const sanitized = Array.isArray(body) ? [...body] : { ...body };
  const hiddenFields = ['password', 'token', 'secret', 'pin', 'authorization', 'recoverykey'];
  for (const key of Object.keys(sanitized)) {
    if (hiddenFields.some(h => key.toLowerCase().includes(h))) {
      sanitized[key] = '***';
    } else if (typeof sanitized[key] === 'object' && sanitized[key] !== null) {
      sanitized[key] = sanitizeErrorPayload(sanitized[key]);
    }
  }
  return sanitized;
}

const AppError = require('./errors/AppError');
const { logServerError } = require('./utils/errorLogger');

// central error handler — surfaces AppError with stable status/code, logs sanitized unexpected errors
function centralErrorHandler(err, req, res, _next) {
  if (err instanceof AppError) {
    if (!res.headersSent) {
      return res.status(err.statusCode || 400).json({
        success: false,
        code: err.code || 'APP_ERROR',
        error: err.message,
        ...(err.field ? { field: err.field } : {}),
        ...(err.details && typeof err.details === 'object' ? err.details : {}),
      });
    }
    return undefined;
  }
  const safeBody = sanitizeErrorPayload(req.body);
  logServerError('UNHANDLED_ROUTE', err, {
    method: req?.method,
    path: req?.originalUrl || req?.url,
    code: err?.code || 'INTERNAL_SERVER_ERROR',
    details: safeBody && Object.keys(safeBody).length > 0 ? { body: safeBody } : undefined,
  });
  if (safeBody && Object.keys(safeBody).length > 0) {
    console.error('[UNHANDLED_PAYLOAD]', req.method, req.originalUrl, safeBody);
  }
  console.error('[UNHANDLED]', req.method, req.originalUrl, err?.message, err?.stack);
  if (!res.headersSent) {
    return res.status(500).json({ error: 'Internal Server Error', code: 'INTERNAL_SERVER_ERROR' });
  }
  return undefined;
}

app.use(centralErrorHandler);

let activeShutdownHandler = null;
let fatalExitTriggered = false;

process.on('uncaughtException', e => {
  logServerError('uncaughtException', e, { code: 'UNCAUGHT_EXCEPTION' }, { level: 'fatal' });
  console.error('[FATAL][uncaughtException]', e);
  if (process.env.NODE_ENV === 'test' || process.env.VITEST || fatalExitTriggered) {
    return;
  }
  fatalExitTriggered = true;
  const hardExitTimer = setTimeout(() => process.exit(1), 5000);
  if (typeof hardExitTimer.unref === 'function') hardExitTimer.unref();
  if (typeof activeShutdownHandler === 'function') {
    Promise.resolve(activeShutdownHandler('UNCAUGHT_EXCEPTION')).finally(() => process.exit(1));
  } else {
    process.exit(1);
  }
});
process.on('unhandledRejection', e => {
  logServerError('unhandledRejection', e, { code: 'UNHANDLED_REJECTION' });
  console.error('[unhandledRejection]', e);
});

function resolveServerBindHost(envObj = process.env) {
  if (envObj?.HOST && String(envObj.HOST).trim()) {
    return String(envObj.HOST).trim();
  }
  if (String(envObj?.SUPERPOS_ALLOW_LAN || '') === '1') {
    return '0.0.0.0';
  }
  return envObj?.NODE_ENV === 'production' ? '127.0.0.1' : '0.0.0.0';
}

if (process.env.NODE_ENV !== 'test') {
  // P1-5: refuse to serve money endpoints on a database whose sealed ledger
  // table is missing (production), warn everywhere else.
  require('./services/auditLog.service').assertSealedLedgerReady(db);
  // P1-5 hardening: verify the keyed hash chain at boot, then keep checking it
  // while the process runs. A broken chain aborts a production boot; the
  // periodic watch only alarms (it must never crash a live till).
  require('./services/auditLog.service').assertChainIntact(db);
  auditChainWatch = require('./services/auditLog.service').startChainIntegrityWatch(db);

  const HOST = resolveServerBindHost(process.env);
  server.listen(PORT, HOST, () => {
    console.log('Ferrari Backend Engine running on ' + HOST + ':' + PORT);
    backupScheduleTimer = initAutoBackupSchedule();
  });

  // Start the background worker for Mobile App Event Sourcing
  const {
    startSyncProcessor,
    stopSyncProcessor,
  } = require('./services/mobileSyncProcessorService');
  startSyncProcessor(5000); // Poll every 5 seconds

  server.on('error', e => {
    if (e.code === 'EADDRINUSE') {
      console.error(
        `🛑 Port ${PORT} is already in use. A backend instance may already be running.`
      );
      process.exit(1);
    } else {
      console.error(`🛑 Server error: ${e.code}`, e);
    }
  });

  const { createShutdownHandler } = require('./services/shutdownService');
  const { waitForOffsiteIdle } = require('./services/backupService');

  setImmediate(() => {
    migrateInlineBase64ProductImages(db, uploadsDir).catch(() => {});
  });

  const stopAccepting = () => {
    stopBackupSchedule();
    if (backupScheduleTimer) {
      clearInterval(backupScheduleTimer);
      backupScheduleTimer = null;
    }
    if (auditChainWatch) {
      clearInterval(auditChainWatch.timer);
      auditChainWatch = null;
    }
    stopSyncProcessor();
    socketService.closeRealtime();
    server.close();
    if (server.closeIdleConnections) server.closeIdleConnections();
  };

  const onAfterBackup = () => {
    try {
      db.pragma('wal_checkpoint(TRUNCATE)');
    } catch (e) {
      console.error('[shutdown] wal_checkpoint failed:', e.message);
    }
    try {
      db.close();
    } catch (e) {
      console.error('[shutdown] db.close failed:', e.message);
    }
  };

  const shutdown = createShutdownHandler({
    runBackup,
    waitForOffsiteIdle,
    stopAccepting,
    onAfterBackup,
    log: console.log,
    logError: console.error,
    exit: process.exit,
    offsiteTimeoutMs: 20000,
  });
  activeShutdownHandler = shutdown;

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  if (process.platform === 'win32') {
    process.on('SIGHUP', () => shutdown('SIGHUP'));
    process.on('SIGBREAK', () => shutdown('SIGBREAK'));
  }
  process.on('message', msg => {
    if (msg && (msg === 'shutdown' || msg.type === 'SHUTDOWN')) {
      shutdown('IPC_SHUTDOWN');
    }
  });
}

module.exports = {
  app,
  server,
  db,
  centralErrorHandler,
  buildHealthPayload,
  resolveServerBindHost,
};
