const { Server } = require('socket.io');
const { WebSocketServer } = require('ws');
const { corsOptions } = require('../config/cors');

let io = null;
let wss = null;
const activeClients = []; // SAME structure/reference used by index.js broadcasts

function initRealtime(server) {
  io = new Server(server, { cors: corsOptions });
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
      wss.handleUpgrade(request, socket, head, ws => {
        wss.emit('connection', ws, request);
      });
    }
  });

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
