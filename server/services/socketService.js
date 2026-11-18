const { Server } = require('socket.io');
const { WebSocketServer } = require('ws');
const { corsOptions } = require('../config/cors');
const jwt = require('jsonwebtoken');
const { JWT_SECRET } = require('../config/env');
const { extractSessionTokenFromCookie, validateSession } = require('./session.service');
const { loadUserById } = require('./auth.service');

let io = null;
let wss = null;
let tickerTimer = null;
const activeClients = []; // SAME structure/reference used by index.js broadcasts

const EVENT_ROOM_MAP = {
  // POS operational events (admin, manager, cashier — NEVER customer_display)
  products_delta: 'pos',
  products_updated: 'pos',
  products_deleted: 'pos',
  customers_updated: 'pos',
  customers_delta: 'pos',
  customers_deleted: 'pos',
  'parked_sale:created': 'pos',
  'parked_sale:removed': 'pos',
  suspended_carts_updated: 'pos',
  mobile_orders_updated: 'pos',
  phone_scan_barcode: 'pos',
  remote_lock: 'pos',
  invoice_cancelled: 'pos',
  settings_updated: 'pos',
  shifts_updated: 'pos',

  // Management events (admin, manager — NEVER cashier or customer_display)
  documents_updated: 'management',
  documents_delta: 'management',
  suppliers_updated: 'management',
  suppliers_delta: 'management',
  purchase_orders_updated: 'management',
  supplier_invoices_updated: 'management',
  treasury_delta: 'management',
  stock_ledger_updated: 'management',
  phone_scan_ocr_invoice: 'management',
  bulk_image_progress: 'management',
  bulk_categorize_progress: 'management',
  mobile_counts_updated: 'management',

  // Admin-only financial ledger stream
  ledger_updated: 'admin',
  ledger_delta: 'admin',

  // Dedicated customer-facing display screen
  'customer_display:update': 'customer_display',
};

let latestCustomerDisplayState = {
  cart: [],
  total: 0,
  isReturnMode: false,
  discount: 0,
  updatedAt: 0,
};

function resolveRoleName(user) {
  if (!user) return '';
  return typeof user.role === 'string' ? user.role : user.role?.name || '';
}

function authenticateJwtAgainstDb(token) {
  const decoded = jwt.verify(token, JWT_SECRET);
  const userId = decoded.id ?? decoded.uid;
  if (!userId || decoded.tokenVersion === undefined || decoded.tokenVersion === null) {
    throw new Error('Invalid or expired token');
  }
  const { db } = require('../db');
  const row = db
    .prepare(
      `SELECT u.id, u.full_name, u.username, u.is_active, u.token_version, u.must_change_credentials,
              r.name AS role_name
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = ?`
    )
    .get(userId);
  if (
    !row ||
    row.is_active !== 1 ||
    row.token_version !== decoded.tokenVersion ||
    row.must_change_credentials === 1
  ) {
    throw new Error('Invalid or expired token');
  }
  return {
    id: row.id,
    uid: row.id,
    username: row.username || row.full_name,
    role: row.role_name,
  };
}

function authenticateCookieAgainstDb(cookieHeader) {
  const sessionToken = extractSessionTokenFromCookie(cookieHeader);
  if (!sessionToken) return null;
  const { db } = require('../db');
  const validation = validateSession(db, sessionToken);
  if (!validation.ok) return null;
  const u = loadUserById(db, validation.userId);
  if (!u || !u.isActive || u.mustChangeCredentials) return null;
  return {
    id: u.id,
    uid: u.id,
    username: u.fullName,
    role: resolveRoleName(u),
  };
}

function assignSocketRooms(socket) {
  const role = resolveRoleName(socket.user);
  if (role === 'customer_display') {
    socket.join('customer_display');
    return;
  }
  if (role === 'cashier') {
    socket.join('authenticated');
    socket.join('pos');
    return;
  }
  if (role === 'manager') {
    socket.join('authenticated');
    socket.join('pos');
    socket.join('management');
    return;
  }
  if (role === 'admin') {
    socket.join('authenticated');
    socket.join('pos');
    socket.join('management');
    socket.join('admin');
  }
}

function initRealtime(server) {
  io = new Server(server, {
    cors: corsOptions,
    perMessageDeflate: { threshold: 1024 },
  });

  io.use((socket, next) => {
    if (process.env.NODE_ENV === 'test') {
      if (
        socket.handshake.auth?.isCustomerDisplay === true ||
        socket.handshake.query?.role === 'customer_display'
      ) {
        socket.user = { uid: 0, username: 'customer_display', role: 'customer_display' };
        return next();
      }
      const role =
        socket.handshake.headers['x-test-role'] || socket.handshake.auth?.role || 'admin';
      const uid = socket.handshake.headers['x-test-uid']
        ? parseInt(socket.handshake.headers['x-test-uid'], 10)
        : 999;
      socket.user = { id: uid, uid, username: 'test_user', role };
      return next();
    }

    // Allow customer display clients connecting without cashier credentials (locked to customer_display room)
    if (
      socket.handshake.auth?.isCustomerDisplay === true ||
      socket.handshake.query?.role === 'customer_display'
    ) {
      socket.user = { uid: 0, username: 'customer_display', role: 'customer_display' };
      return next();
    }

    const token = socket.handshake.auth?.token;
    if (!token && socket.handshake.headers?.cookie) {
      try {
        const sessionUser = authenticateCookieAgainstDb(socket.handshake.headers.cookie);
        if (sessionUser) {
          socket.user = sessionUser;
          return next();
        }
      } catch {
        // fall through to token check
      }
    }

    if (!token) return next(new Error('Authentication token required'));
    try {
      socket.user = authenticateJwtAgainstDb(token);
      next();
    } catch (err) {
      console.debug('Socket auth failed:', err.message);
      next(new Error('Invalid or expired token'));
    }
  });

  io.on('connection', socket => {
    console.log(`🟢 جهاز متصل: ${socket.id}`);
    assignSocketRooms(socket);

    const role = resolveRoleName(socket.user);
    if (role === 'customer_display') {
      socket.emit('customer_display:update', latestCustomerDisplayState);
    }

    socket.on('customer_display:join', () => {
      if (resolveRoleName(socket.user) === 'customer_display') {
        socket.join('customer_display');
        socket.emit('customer_display:update', latestCustomerDisplayState);
      }
    });

    socket.on('customer_display:request_state', () => {
      if (socket.user) {
        socket.emit('customer_display:update', latestCustomerDisplayState);
      }
    });

    socket.on('customer_display:update', data => {
      // Security guard: unauthenticated customer_display screens are strictly read-only
      const actorRole = resolveRoleName(socket.user);
      if (!socket.user || !['admin', 'manager', 'cashier'].includes(actorRole)) {
        return;
      }
      if (data && typeof data === 'object') {
        latestCustomerDisplayState = {
          ...data,
          updatedAt: data.updatedAt || Date.now(),
        };
        io.to('customer_display').emit('customer_display:update', latestCustomerDisplayState);
      }
    });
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
        let wsUser = null;

        if (token) {
          try {
            wsUser = authenticateJwtAgainstDb(token);
          } catch {
            socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
            return socket.destroy();
          }
        } else if (request.headers?.cookie) {
          try {
            wsUser = authenticateCookieAgainstDb(request.headers.cookie);
          } catch {
            wsUser = null;
          }
        }

        if (!wsUser) {
          socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
          return socket.destroy();
        }
        if (!['admin', 'manager'].includes(resolveRoleName(wsUser))) {
          socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
          return socket.destroy();
        }
      }
      wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws, request));
    }
  });

  if (process.env.NODE_ENV !== 'test') {
    const { getLiveTickerData } = require('./statsService');
    tickerTimer = setInterval(() => {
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
  if (!io) return;
  const targetRoom = EVENT_ROOM_MAP[event] || 'admin';
  io.to(targetRoom).emit(event, payload);
}

function getScopedIo() {
  return {
    emit,
    to: room => (io ? io.to(room) : { emit: () => {} }),
  };
}

function closeRealtime() {
  if (tickerTimer) {
    clearInterval(tickerTimer);
    tickerTimer = null;
  }
  activeClients.forEach(client => {
    try {
      client.close();
    } catch {
      /* ignore */
    }
  });
  activeClients.length = 0;
  if (wss) {
    try {
      wss.close();
    } catch {
      /* ignore */
    }
  }
  if (io) {
    try {
      io.close();
    } catch {
      /* ignore */
    }
  }
}

function broadcastWs(data) {
  const msg = typeof data === 'string' ? data : JSON.stringify(data);
  activeClients.forEach(c => {
    if (c && c.readyState === 1) c.send(msg);
  });
}

function updateCustomerDisplay(data) {
  if (data && typeof data === 'object') {
    latestCustomerDisplayState = {
      ...data,
      updatedAt: data.updatedAt || Date.now(),
    };
    if (io) io.to('customer_display').emit('customer_display:update', latestCustomerDisplayState);
  }
  return latestCustomerDisplayState;
}

function getLatestCustomerDisplayState() {
  return latestCustomerDisplayState;
}

module.exports = {
  initRealtime,
  closeRealtime,
  getIo,
  getScopedIo,
  emit,
  EVENT_ROOM_MAP,
  broadcastWs,
  activeClients,
  updateCustomerDisplay,
  getLatestCustomerDisplayState,
};
