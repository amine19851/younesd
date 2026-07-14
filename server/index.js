require('dotenv').config({ path: __dirname + '/.env' });
const http = require('http');
const { initDatabase } = require('./db');
const { buildApp } = require('./buildApp');
const socketService = require('./services/socketService');
const { runBackup, startBackupSchedule } = require('./services/backupService');
const { getLiveTickerData } = require('./services/statsService');

const { NODE_ENV, PORT } = require('./config/env');

const dbCtx = initDatabase();
const { db } = dbCtx;

// Default settings insert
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

const { app, routers } = buildApp(dbCtx);
const server = http.createServer(app);

const { io, wss } = socketService.initRealtime(server);
const { activeClients } = socketService;

for (const key in routers) {
  if (routers[key].setIo) {
    routers[key].setIo(io);
  }
}

let tickerInterval = null;

function startServer() {
  startBackupSchedule(db);

  io.on('connection', socket => {
    console.log(`🟢 جهاز متصل: ${socket.id}`);
  });

  function broadcastLiveTicker() {
    const data = JSON.stringify(getLiveTickerData(db));
    activeClients.forEach(client => {
      if (client.readyState === 1) client.send(data);
    });
  }

  tickerInterval = setInterval(broadcastLiveTicker, 5000);

  const HOST = process.env.HOST || '0.0.0.0';
  server.listen(PORT, HOST, () => {
    console.log(`🚀 Ferrari Backend Engine running on ${HOST}:${PORT}`);
  });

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

  const shutdown = async () => {
    console.log('\n🛑 Shutting down gracefully...');
    try {
      await runBackup(db, false);
    } catch (err) {
      console.error('Backup failed on shutdown:', err);
    }
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (NODE_ENV !== 'test') {
  startServer();
}

module.exports = { app, server, db, startServer };
