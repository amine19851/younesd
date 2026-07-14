const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const { corsMiddleware } = require('./config/cors');
const { authMiddleware } = require('./middleware/auth');
const { errorHandler } = require('./middleware/errorHandler');

const aiRoutes = require('./routes/aiRoutes');
const inventoryRoutes = require('./routes/inventoryRoutes');
const posRoutes = require('./routes/posRoutes');
const systemRoutes = require('./routes/systemRoutes');
const phoneRoutes = require('./routes/phoneRoutes');
const treasuryRoutes = require('./routes/treasuryRoutes');
const reportRoutes = require('./routes/reportRoutes');
const authRoutes = require('./routes/authRoutes');
const syncRoutes = require('./routes/syncRoutes');

function buildApp(dbCtx, config = {}) {
  const app = express();
  if (config.NODE_ENV) {
    app.set('env', config.NODE_ENV);
  }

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

  app.use(['/api/ocr', '/api/ai/generate'], express.json({ limit: '50mb' }));
  app.use(express.json({ limit: '5mb' }));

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

  const ai = aiRoutes(dbCtx);
  const inventory = inventoryRoutes(dbCtx);
  const pos = posRoutes(dbCtx);
  const system = systemRoutes(dbCtx);
  const phone = phoneRoutes(dbCtx);
  const treasury = treasuryRoutes(dbCtx);
  const report = reportRoutes(dbCtx);
  const auth = authRoutes(dbCtx);
  const sync = syncRoutes(dbCtx);

  app.use('/api', ai.router || ai);
  app.use('/api', inventory.router || inventory);
  app.use('/api', pos.router || pos);
  app.use('/api', system.router || system);
  app.use('/api', phone.router || phone);
  app.use('/api', treasury.router || treasury);
  app.use('/api', report.router || report);
  app.use('/api', auth.router || auth);
  app.use('/api', sync.router || sync);

  app.get('/download-app', (req, res) => {
    const apkPath = path.join(__dirname, '..', 'public', 'app.apk');
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.download(apkPath, 'YounesPOS.apk');
  });

  // Catch-all 404 JSON Middleware (STEP 3 JSON boundary)
  app.use('/api', (req, res, next) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  // Central Error Handler
  app.use(errorHandler);

  return {
    app,
    routers: { ai, inventory, pos, system, phone, treasury, report, auth, sync },
  };
}

module.exports = { buildApp };
