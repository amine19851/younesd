/**
 * SuperPOS Hardware Routes
 *
 * Provides endpoints for controlling ESC/POS thermal printers and cash drawers
 * via TCP (Port 9100 / JetDirect RAW protocol).
 */

const express = require('express');
const net = require('net');
const { requireRole } = require('../middleware/auth');
const { logAudit } = require('../services/auditService');
const router = express.Router();

const DISALLOWED_PORTS = [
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
  3306, // MySQL
  5432, // PostgreSQL
  6379, // Redis
  8080, // Web Proxy / HTTP Alt
  27017, // MongoDB
];

let _io = null;
const setIo = instance => {
  _io = instance;
};

/**
 * Validate IP address or hostname
 */
function isValidHost(host) {
  if (!host || typeof host !== 'string') return false;
  const trimmed = host.trim();
  if (!trimmed || trimmed.length > 255) return false;
  // Allow IPv4, IPv6, localhost, and standard hostnames
  const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/;
  const hostnameRegex = /^[a-zA-Z0-9.-]+$/;
  return ipv4Regex.test(trimmed) || hostnameRegex.test(trimmed);
}

/**
 * Validate port number
 */
function parsePort(port, defaultPort = 9100) {
  const p = parseInt(port, 10);
  if (isNaN(p) || p < 1 || p > 65535) return defaultPort;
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
      socket.write(buffer, () => {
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
    if (DISALLOWED_PORTS.includes(port)) {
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

    // Protection: reject overly huge print buffers (> 1MB)
    if (buffer.length > 1024 * 1024) {
      return res.status(400).json({
        success: false,
        error: 'حجم بيانات الطباعة يتجاوز الحد المسموح به (Print payload too large)',
      });
    }

    await sendTcpData(ip.trim(), port, buffer, 4000);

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
    if (DISALLOWED_PORTS.includes(port)) {
      return res.status(400).json({
        success: false,
        error: `المنفذ المحدد (${port}) غير مسموح به لأجهزة الطباعة (Port not allowed)`,
      });
    }

    const pinVal = pin === 5 ? 0x01 : 0x00;
    // ESC p m t1 t2 (Pin, 50ms ON, 500ms OFF)
    const drawerPulse = Buffer.from([0x1b, 0x70, pinVal, 0x19, 0xfa]);

    // Audit drawer opening command prior to network I/O
    logAudit(
      req.user?.username || req.user?.id || 'system',
      'CASH_DRAWER_OPEN',
      'hardware',
      ip.trim(),
      { port, pin, reason, status: 'initiated' },
      req.ip
    );

    await sendTcpData(ip.trim(), port, drawerPulse, 3000);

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
router.post('/test-connection', requireRole('admin', 'manager', 'cashier'), (req, res) => {
  const { ip, port: rawPort } = req.body;

  if (!ip || !isValidHost(ip)) {
    return res.status(400).json({
      success: false,
      error: 'عنوان IP للطابعة غير صالح (Invalid IP)',
    });
  }

  const port = parsePort(rawPort, 9100);
  if (DISALLOWED_PORTS.includes(port)) {
    return res.status(400).json({
      success: false,
      error: `المنفذ المحدد (${port}) غير مسموح به لأجهزة الطباعة (Port not allowed)`,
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

  socket.connect(port, ip.trim());
});

module.exports = {
  router,
  setIo,
};
