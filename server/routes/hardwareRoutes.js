/**
 * SuperPOS Hardware Routes
 *
 * Provides endpoints for controlling ESC/POS thermal printers and cash drawers
 * via TCP (Port 9100 / JetDirect RAW protocol).
 */

const express = require('express');
const net = require('net');
const dns = require('dns');
const { requireRole } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const router = express.Router();

const DISALLOWED_PORTS = new Set([
  21, // FTP
  22, // SSH
  23, // Telnet
  25, // SMTP
  53, // DNS
  80, // HTTP
  110, // POP3
  143, // IMAP
  443, // HTTPS
  445, // SMB
  1433, // MSSQL
  1521, // Oracle
  2375, // Docker
  2376, // Docker TLS
  3306, // MySQL
  5000, // Dev HTTP
  5432, // PostgreSQL
  5984, // CouchDB
  6379, // Redis
  8080, // Web Proxy / HTTP Alt
  9200, // Elasticsearch
  11211, // Memcached
  27017, // MongoDB
]);

let _io = null;
const setIo = instance => {
  _io = instance;
};

function isAllowedLanOrLoopbackIp(ip) {
  if (!ip || typeof ip !== 'string') return false;
  const clean = ip.split('%')[0].trim().toLowerCase();
  const ipVer = net.isIP(clean);
  if (ipVer === 6) {
    if (clean === '::1' || clean === '0:0:0:0:0:0:0:1') return true;
    if (clean.startsWith('::ffff:')) {
      const suffix = clean.slice(7);
      if (net.isIP(suffix) === 4) return isAllowedLanOrLoopbackIp(suffix);
    }
    return false;
  }
  if (ipVer !== 4) return false;
  const parts = clean.split('.').map(Number);
  if (parts.some(o => Number.isNaN(o) || o < 0 || o > 255)) return false;
  const [a, b] = parts;
  if (a === 0 || (a === 169 && b === 254)) return false; // Unspecified / link-local / cloud metadata
  if (a === 127) return true; // Loopback / local spooler
  if (a === 10) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  return false;
}

/**
 * Validate private-LAN / loopback thermal printer host only (blocks cloud metadata, 0.0.0.0, public IPs).
 */
function isValidHost(host) {
  if (!host || typeof host !== 'string') return false;
  const trimmed = host.trim().toLowerCase();
  if (!trimmed || trimmed.length > 255) return false;

  if (trimmed === 'localhost' || (trimmed.endsWith('.local') && /^[a-z0-9.-]+$/.test(trimmed))) {
    return true;
  }

  return isAllowedLanOrLoopbackIp(trimmed);
}

/**
 * Resolves localhost / .local mDNS hostnames and verifies EVERY resolved IP belongs strictly to LAN/loopback.
 */
function resolveSafePrinterIp(host) {
  return new Promise((resolve, reject) => {
    if (!isValidHost(host)) {
      return reject(new Error('Invalid or forbidden printer host'));
    }
    const trimmed = host.trim().toLowerCase();
    if (isAllowedLanOrLoopbackIp(trimmed)) {
      return resolve(trimmed);
    }
    dns.lookup(trimmed, { all: true }, (err, addresses) => {
      if (err || !Array.isArray(addresses) || addresses.length === 0) {
        return reject(new Error('تعذر حل اسم الطابعة محلياً (DNS/mDNS resolution failed)'));
      }
      const unsafe = addresses.find(a => !isAllowedLanOrLoopbackIp(a.address));
      if (unsafe) {
        return reject(new Error('Resolved printer IP blocked (non-LAN / metadata address)'));
      }
      const ipv4 = addresses.find(a => net.isIP(a.address) === 4) || addresses[0];
      return resolve(ipv4.address);
    });
  });
}

/**
 * Validate strict TCP port number (returns null when malformed).
 */
function parsePort(port, defaultPort = 9100) {
  if (port === undefined || port === null || port === '') return defaultPort;
  const raw = String(port).trim();
  if (!/^\d+$/.test(raw)) return null;
  const p = Number(raw);
  if (!Number.isSafeInteger(p) || p < 1 || p > 65535) return null;
  return p;
}

/**
 * Send raw buffer over TCP socket with timeout protection
 */
function sendTcpData(host, port, buffer, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let resolved = false;
    const socket = new net.Socket();

    const cleanup = () => {
      socket.removeAllListeners();
      if (!socket.destroyed) {
        socket.destroy();
      }
    };

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      socket.write(buffer, err => {
        if (err) {
          if (!resolved) {
            resolved = true;
            cleanup();
            reject(err);
          }
          return;
        }
        socket.end();
      });
    });

    socket.on('close', hadError => {
      if (!resolved) {
        resolved = true;
        cleanup();
        if (hadError) {
          reject(new Error('Socket closed with transmission error'));
        } else {
          resolve({ success: true });
        }
      }
    });

    socket.on('timeout', () => {
      if (!resolved) {
        resolved = true;
        cleanup();
        reject(
          new Error(`Connection to printer at ${host}:${port} timed out after ${timeoutMs}ms`)
        );
      }
    });

    socket.on('error', err => {
      if (!resolved) {
        resolved = true;
        cleanup();
        reject(err);
      }
    });

    socket.connect(port, host);
  });
}

/**
 * POST /api/hardware/print
 * Sends raw ESC/POS bytes to network printer.
 */
router.post('/print', requireRole('admin', 'manager', 'cashier'), async (req, res) => {
  try {
    const { ip, port: rawPort, data, encoding = 'base64' } = req.body;

    if (!ip || !isValidHost(ip)) {
      return res.status(400).json({
        success: false,
        error: 'عنوان IP للطابعة غير صالح أو مفقود (Invalid or missing printer IP)',
      });
    }

    if (!data || typeof data !== 'string') {
      return res.status(400).json({
        success: false,
        error: 'بيانات الطباعة مفقودة (Missing print data)',
      });
    }

    const port = parsePort(rawPort, 9100);
    if (port === null) {
      return res.status(400).json({
        success: false,
        error: 'رقم المنفذ غير صالح (Invalid port)',
      });
    }
    if (DISALLOWED_PORTS.has(port)) {
      return res.status(400).json({
        success: false,
        error: `المنفذ المحدد (${port}) غير مسموح به لأجهزة الطباعة (Port not allowed)`,
      });
    }

    let buffer;
    if (encoding === 'base64') {
      buffer = Buffer.from(data, 'base64');
    } else if (encoding === 'hex') {
      buffer = Buffer.from(data, 'hex');
    } else {
      buffer = Buffer.from(data, 'utf8');
    }

    // Protection: reject empty or overly huge print buffers (> 1MB)
    if (buffer.length === 0) {
      return res.status(400).json({
        success: false,
        error: 'بيانات الطباعة فارغة أو غير صالحة (Empty print payload)',
      });
    }
    if (buffer.length > 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: 'حجم بيانات الطباعة يتجاوز الحد المسموح به (Print payload too large)',
      });
    }

    const resolvedIp = await resolveSafePrinterIp(ip);
    await sendTcpData(resolvedIp, port, buffer, 4000);
    logAudit(
      req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
      'HARDWARE_PRINT',
      'hardware',
      ip.trim(),
      { port, bytesSent: buffer.length },
      req.ip
    );

    return res.json({
      success: true,
      message: 'تم إرسال أمر الطباعة بنجاح (Print job sent successfully)',
      bytesSent: buffer.length,
    });
  } catch (err) {
    return res.status(502).json({
      success: false,
      error: `فشل الاتصال بالطابعة: ${err.message}`,
    });
  }
});

/**
 * POST /api/hardware/open-drawer
 * Sends ESC/POS pulse to trigger cash drawer open.
 */
router.post('/open-drawer', requireRole('admin', 'manager', 'cashier'), async (req, res) => {
  try {
    const { ip, port: rawPort, pin = 2, reason = 'Manual Open' } = req.body;

    if (!ip || !isValidHost(ip)) {
      return res.status(400).json({
        success: false,
        error: 'عنوان IP للطابعة غير صالح أو مفقود (Invalid or missing printer IP)',
      });
    }

    const port = parsePort(rawPort, 9100);
    if (port === null) {
      return res.status(400).json({
        success: false,
        error: 'رقم المنفذ غير صالح (Invalid port)',
      });
    }
    if (DISALLOWED_PORTS.has(port)) {
      return res.status(400).json({
        success: false,
        error: `المنفذ المحدد (${port}) غير مسموح به لأجهزة الطباعة (Port not allowed)`,
      });
    }

    const pinVal = pin === 5 ? 0x01 : 0x00;
    // ESC p m t1 t2 (Pin, 50ms ON, 500ms OFF)
    const drawerPulse = Buffer.from([0x1b, 0x70, pinVal, 0x19, 0xfa]);

    // Audit drawer opening attempt prior to network I/O (pre-pulse guard)
    logAudit(
      req.user?.username || req.user?.id || 'system',
      'CASH_DRAWER_OPEN',
      'hardware',
      ip.trim(),
      { port, pin, reason, status: 'initiated' },
      req.ip
    );

    const resolvedIp = await resolveSafePrinterIp(ip);
    await sendTcpData(resolvedIp, port, drawerPulse, 3000);

    // Record completion after TCP transmission succeeds
    logAudit(
      req.user?.username || req.user?.id || 'system',
      'CASH_DRAWER_OPEN_SUCCEEDED',
      'hardware',
      ip.trim(),
      { port, pin, reason, status: 'sent' },
      req.ip
    );

    return res.json({
      success: true,
      message: 'تم إرسال نبضة فتح درج النقد (Cash drawer kick sent)',
    });
  } catch (err) {
    try {
      logAudit(
        req.user?.username || req.user?.id || 'system',
        'CASH_DRAWER_OPEN_FAILED',
        'hardware',
        (req.body?.ip || '').trim() || 'unknown',
        { error: err.message, reason: req.body?.reason },
        req.ip
      );
    } catch {
      // ignore secondary audit failures
    }
    return res.status(502).json({
      success: false,
      error: `فشل فتح درج النقد: ${err.message}`,
    });
  }
});

/**
 * POST /api/hardware/test-connection
 * Quick TCP ping to check if printer port is accepting connections.
 */
router.post('/test-connection', requireRole('admin', 'manager'), async (req, res) => {
  const { ip, port: rawPort } = req.body;

  if (!ip || !isValidHost(ip)) {
    return res.status(400).json({
      success: false,
      error: 'عنوان IP للطابعة غير صالح (Invalid IP)',
    });
  }

  const port = parsePort(rawPort, 9100);
  if (port === null) {
    return res.status(400).json({
      success: false,
      error: 'رقم المنفذ غير صالح (Invalid port)',
    });
  }
  if (DISALLOWED_PORTS.has(port)) {
    return res.status(400).json({
      success: false,
      error: `المنفذ المحدد (${port}) غير مسموح به لأجهزة الطباعة (Port not allowed)`,
    });
  }

  let resolvedIp;
  try {
    resolvedIp = await resolveSafePrinterIp(ip);
  } catch (err) {
    return res.status(400).json({
      success: false,
      error: err.message,
    });
  }

  const startTime = Date.now();
  const socket = new net.Socket();
  let finished = false;

  const cleanup = () => {
    socket.removeAllListeners();
    if (!socket.destroyed) {
      socket.destroy();
    }
  };

  socket.setTimeout(2500);

  socket.on('connect', () => {
    if (!finished) {
      finished = true;
      const latencyMs = Date.now() - startTime;
      cleanup();
      try {
        logAudit(
          req.user?.username || req.user?.fullName || String(req.user?.id ?? 'system'),
          'HARDWARE_TEST_CONNECTION',
          'hardware',
          ip.trim(),
          { port, latencyMs, ok: true },
          req.ip
        );
      } catch {
        /* ignore */
      }
      return res.json({
        success: true,
        latencyMs,
        message: `تم الاتصال بالطابعة بنجاح (${latencyMs}ms)`,
      });
    }
  });

  socket.on('timeout', () => {
    if (!finished) {
      finished = true;
      cleanup();
      return res.status(504).json({
        success: false,
        error: `انتهت مهلة الاتصال بالطابعة (${ip}:${port})`,
      });
    }
  });

  socket.on('error', err => {
    if (!finished) {
      finished = true;
      cleanup();
      return res.status(502).json({
        success: false,
        error: `تعذر الاتصال بالطابعة: ${err.message}`,
      });
    }
  });

  socket.connect(port, resolvedIp);
});

module.exports = {
  router,
  setIo,
};
