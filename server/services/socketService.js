const { Server } = require('socket.io');
const { WebSocketServer } = require('ws');
const { corsOptions } = require('../config/cors');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');

let io = null;
let wss = null;
const activeClients = []; // SAME structure/reference used by index.js broadcasts

function initRealtime(server) {
  io = new Server(server, { cors: corsOptions });

  io.use((socket, next) => {
    if (process.env.NODE_ENV === 'test') {
      const role = socket.handshake.headers['x-test-role'] || 'admin';
      socket.user = { uid: 999, username: 'test_user', role };
      return next();
    }
    const token = socket.handshake.auth?.token;
    if (!token) return next(new Error('Authentication token required'));
    try {
      socket.user = jwt.verify(token, JWT_SECRET);
      next();
    } catch (err) {
      console.debug('Socket auth failed:', err.message);
      next(new Error('Invalid or expired token'));
    }
  });
  wss = new WebSocketServer({ noServer: true });

  wss.on('connection', ws => {
    console.log('🟢 WebSocket client connected (Owner Dashboard)');
    activeClients.push(ws);

    // Use lazy require to avoid circular dependency
    const { getLiveTickerData } = require('./statsService');
    ws.send(JSON.stringify(getLiveTickerData()));

    ws.on('close', () => {
      const idx = activeClients.indexOf(ws);
      if (idx > -1) activeClients.splice(idx, 1);
      console.log('🔴 WebSocket client disconnected (Owner Dashboard)');
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url, `http://${request.headers.host}`).pathname;
    if (pathname === '/api/live-ticker') {
      if (process.env.NODE_ENV !== 'test') {
        const searchParams = new URL(request.url, `http://${request.headers.host}`).searchParams;
        const token = searchParams.get('token');
        if (!token) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
        try {
          jwt.verify(token, JWT_SECRET);
        } catch {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
      }
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    }
  });

  if (process.env.NODE_ENV !== 'test') {
    const { getLiveTickerData } = require('./statsService');
    setInterval(() => {
      const data = JSON.stringify(getLiveTickerData());
      activeClients.forEach(client => {
        if (client.readyState === 1) client.send(data);
      });
    }, 5000);
  }

  return { io, wss };
}

function getIo() {
  return io;
}
function emit(event, payload) {
  if (io) io.emit(event, payload);
}
function broadcastWs(data) {
  const msg = typeof data === 'string' ? data : JSON.stringify(data);
  activeClients.forEach(c => {
    if (c && c.readyState === 1) c.send(msg);
  });
}

module.exports = { initRealtime, getIo, emit, broadcastWs, activeClients };
