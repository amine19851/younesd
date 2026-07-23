const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');

function configureApp(app, dependencies) {
  const { serverDir, getAppVersion, corsMiddleware, authMiddleware, routers } = dependencies;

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
  app.use('/uploads', express.static(path.join(serverDir, '../public/uploads')));

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', time: Date.now(), version: getAppVersion() || 'dev' });
  });

  app.use('/api', authMiddleware);

  // AI routes (ai/generate, ocr/*, predictive-restock, voice-command, upload-bulk, fetch-temp-image, bulk-auto-*)
  app.use('/api', routers.aiRoutes);

  // Inventory / Products / Customers / Ledger routes
  app.use('/api', routers.inventoryRoutes);

  // POS / Checkout / Returns routes
  app.use('/api', routers.posRoutes);

  // System routes (settings, system doctor, network, backup)
  app.use('/api', routers.systemRoutes);

  // Phone integration routes
  app.use('/api', routers.phoneRoutes);

  // Treasury routes
  app.use('/api', routers.treasuryRoutes);

  app.use('/api', routers.reportRoutes);
  app.use('/api', routers.authRoutes);
  app.use('/api', routers.syncRoutes);

  // ==========================================
  // 🚀 رابط تحميل التطبيق للأندرويد بالصيغة الصحيحة والمسمى الصحيح
  app.get('/download-app', (req, res) => {
    const apkPath = path.join(serverDir, '../public/app.apk');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(apkPath, 'YounesPOS.apk');
  });

  // central error handler — logs, never crashes silently, returns clean 500
  app.use((err, req, res, next) => {
    console.error('[UNHANDLED]', req.method, req.originalUrl, err?.message, err?.stack);
    if (!res.headersSent) res.status(500).json({ error: 'Internal Server Error' });
  });

  return app;
}

module.exports = configureApp;
