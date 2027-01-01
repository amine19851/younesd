const express = require('express');
const path = require('path');
const fs = require('fs');
const https = require('https');
const http = require('http');
const url = require('url');
const dns = require('dns');
const net = require('net');
const { upload } = require('../middleware/upload');
const { processImage } = require('../services/imageService');
const { stringSimilarity } = require('../utils/stringSimilarity');
const { uploadsDir } = require('../config/paths');
const { sendInternalError } = require('../utils/sendInternalError');

const EXTERNAL_IMAGE_HTTP_TIMEOUT_MS = 8000;
const BARCODE_LOOKUP_TIMEOUT_MS = 4500;
const SMART_BARCODE_ROUTE_BUDGET_MS = 14000;
const FETCH_TEMP_IMAGE_ROUTE_BUDGET_MS = 25000;
const MAX_EXTERNAL_TEXT_BYTES = 2 * 1024 * 1024; // 2 MB cap for HTML/JSON search pages
const OPEN_FACTS_SOURCES = [
  { name: 'openfoodfacts', baseUrl: 'https://world.openfoodfacts.org/api/v2/product' },
  { name: 'openbeautyfacts', baseUrl: 'https://world.openbeautyfacts.org/api/v2/product' },
  { name: 'openproductsfacts', baseUrl: 'https://world.openproductsfacts.org/api/v2/product' },
];
const BARCODE_EAN_REGEX = /^\d{8,14}$/;

function createExternalAbortError(message = 'External request aborted') {
  const err = new Error(message);
  err.code = 'ABORT_ERR';
  return err;
}

function fetchTextWithTimeout(
  targetUrl,
  headers,
  timeoutMs = EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  redirectCount = 0,
  signal = undefined,
  deadlineAt = undefined
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadlineTimer = null;
    let req = null;
    const effectiveDeadline = typeof deadlineAt === 'number' ? deadlineAt : Date.now() + timeoutMs;

    const cleanup = () => {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve(value);
    };

    const onAbort = () => {
      const abortErr = createExternalAbortError();
      if (req) req.destroy(abortErr);
      finish(abortErr);
    };

    if (signal?.aborted) {
      return finish(createExternalAbortError());
    }

    const remainingMs = effectiveDeadline - Date.now();
    if (remainingMs <= 0) {
      const timeoutErr = new Error(`External request timed out after ${timeoutMs}ms`);
      timeoutErr.code = 'ETIMEDOUT';
      return finish(timeoutErr);
    }

    if (redirectCount > MAX_IMAGE_REDIRECTS) {
      return finish(new Error('Too many redirects while fetching external text'));
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(targetUrl);
    } catch {
      return finish(new Error('Invalid external request URL'));
    }

    const activeTimeoutMs = Math.max(1, Math.min(timeoutMs, remainingMs));
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const requester = parsedUrl.protocol === 'https:' ? https : http;
    req = requester.get(
      targetUrl,
      {
        headers,
        timeout: activeTimeoutMs,
      },
      res => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
          const location = res.headers.location;
          res.resume();
          if (!location) {
            return finish(new Error('Redirect response missing Location header'));
          }
          let redirectUrl;
          try {
            redirectUrl = new URL(location, targetUrl).toString();
          } catch {
            return finish(new Error('Invalid redirect Location header'));
          }
          const redirectedHost = new URL(redirectUrl).hostname.toLowerCase();
          const originalHost = parsedUrl.hostname.toLowerCase();
          if (redirectedHost !== originalHost && !isSafeExternalUrl(redirectUrl)) {
            return finish(new Error('Unsafe redirect URL blocked (SSRF protection)'));
          }
          if (deadlineTimer) {
            clearTimeout(deadlineTimer);
            deadlineTimer = null;
          }
          fetchTextWithTimeout(
            redirectUrl,
            headers,
            timeoutMs,
            redirectCount + 1,
            signal,
            effectiveDeadline
          )
            .then(data => finish(null, data))
            .catch(err => finish(err));
          return;
        }

        if (res.statusCode && res.statusCode >= 400) {
          res.resume();
          return finish(new Error(`External request failed with HTTP ${res.statusCode}`));
        }
        let data = '';
        let totalBytes = 0;
        res.on('data', chunk => {
          totalBytes += Buffer.byteLength(chunk);
          if (totalBytes > MAX_EXTERNAL_TEXT_BYTES) {
            req.destroy();
            return finish(new Error('External response exceeded maximum allowed size'));
          }
          data += chunk;
        });
        res.on('end', () => finish(null, data));
        res.on('error', err => finish(err));
      }
    );

    const triggerTimeout = () => {
      const timeoutErr = new Error(`External request timed out after ${timeoutMs}ms`);
      timeoutErr.code = 'ETIMEDOUT';
      req.destroy(timeoutErr);
      finish(timeoutErr);
    };

    deadlineTimer = setTimeout(triggerTimeout, activeTimeoutMs);
    if (typeof deadlineTimer.unref === 'function') {
      deadlineTimer.unref();
    }

    req.setTimeout(activeTimeoutMs, triggerTimeout);

    req.on('error', err => finish(err));
  });
}

function getHtml(
  targetUrl,
  userAgent,
  timeoutMs = EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  signal = undefined,
  deadlineAt = undefined
) {
  return fetchTextWithTimeout(
    targetUrl,
    {
      'User-Agent': userAgent,
      Accept:
        'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
      'Accept-Language': 'en-US,en;q=0.9',
    },
    timeoutMs,
    0,
    signal,
    deadlineAt
  );
}

function getJson(
  targetUrl,
  userAgent,
  timeoutMs = EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  signal = undefined,
  deadlineAt = undefined
) {
  return fetchTextWithTimeout(
    targetUrl,
    {
      'User-Agent': userAgent,
      Accept: 'application/json, text/javascript, */*; q=0.01',
      'Accept-Language': 'en-US,en;q=0.9',
      Referer: 'https://duckduckgo.com/',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-origin',
      'X-Requested-With': 'XMLHttpRequest',
    },
    timeoutMs,
    0,
    signal,
    deadlineAt
  );
}

async function searchOpenFoodFactsByText(query, fetchTextFn = fetchTextWithTimeout, options = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || options?.signal?.aborted) return [];
  const targetUrl = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(cleanQuery)}&search_simple=1&action=process&json=1&page_size=5&fields=product_name,product_name_ar,product_name_fr,image_front_url,image_url`;
  try {
    const reqHeaders = {
      'User-Agent': 'SuperPOS-SmartCatalog/1.1 (+https://github.com/amine19851/younesd)',
      Accept: 'application/json',
    };
    const text =
      options?.signal || typeof options?.deadlineAt === 'number'
        ? await fetchTextFn(
            targetUrl,
            reqHeaders,
            BARCODE_LOOKUP_TIMEOUT_MS,
            0,
            options.signal,
            options.deadlineAt
          )
        : await fetchTextFn(targetUrl, reqHeaders, BARCODE_LOOKUP_TIMEOUT_MS);
    const parsed = JSON.parse(text);
    const products = Array.isArray(parsed?.products) ? parsed.products : [];
    const results = [];
    for (const prod of products) {
      const imgUrl = String(prod?.image_front_url || prod?.image_url || '').trim();
      if (imgUrl && isSafeExternalUrl(imgUrl)) {
        results.push({
          image: imgUrl,
          title: String(prod?.product_name_ar || prod?.product_name_fr || prod?.product_name || ''),
          source: 'openfoodfacts_text',
        });
      }
    }
    return results;
  } catch {
    return [];
  }
}

async function searchDuckDuckGoImage(query, options = {}) {
  const cleanQuery = String(query || '').trim();
  if (!cleanQuery || options?.signal?.aborted) return [];
  const hasArabic = /[\u0600-\u06FF]/.test(cleanQuery);
  const enhancedQuery = hasArabic ? cleanQuery : `${cleanQuery} product isolated white background`;
  const userAgent =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
  const startUrl = `https://duckduckgo.com/?q=${encodeURIComponent(enhancedQuery)}`;

  let html = '';
  try {
    html = await getHtml(
      startUrl,
      userAgent,
      EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
      options?.signal,
      options?.deadlineAt
    );
  } catch {
    return [];
  }
  const regex = /vqd=['"]?([^'"&]+)['"]?/;
  let match = html.match(regex);
  let vqd;
  if (!match) {
    const regex2 = /vqd\s*[:=]\s*['"]([^'"]+)['"]/;
    const match2 = html.match(regex2);
    if (!match2) {
      return [];
    }
    vqd = match2[1];
  } else {
    vqd = match[1];
  }

  try {
    const searchUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(enhancedQuery)}&vqd=${vqd}&f=,,,&o=json`;
    const jsonText = await getJson(
      searchUrl,
      userAgent,
      EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
      options?.signal,
      options?.deadlineAt
    );
    const json = JSON.parse(jsonText);
    return Array.isArray(json?.results) ? json.results : [];
  } catch {
    return [];
  }
}

async function smartProductImageSearch(query, options = {}) {
  if (options?.signal?.aborted) return [];
  const offResults = await searchOpenFoodFactsByText(query, fetchTextWithTimeout, options);
  if (offResults.length > 0) {
    return offResults;
  }
  if (
    options?.signal?.aborted ||
    (typeof options?.deadlineAt === 'number' && options.deadlineAt - Date.now() < 1500)
  ) {
    return [];
  }
  return searchDuckDuckGoImage(query, options);
}

const MAX_IMAGE_REDIRECTS = 3;
const MAX_IMAGE_DOWNLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

function isPrivateOrReservedIpv4(ip) {
  const ipv4Match = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4Match) return true;
  const parts = ipv4Match.slice(1).map(Number);
  if (parts.some(n => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // Link-local / Metadata
    (a === 172 && b >= 16 && b <= 31) || // RFC1918
    (a === 192 && b === 168) || // RFC1918
    a >= 224 // Multicast / Reserved
  ) {
    return true;
  }
  return false;
}

function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const clean = ip.split('%')[0].toLowerCase();
  const ipVersion = net.isIP(clean);
  if (ipVersion === 4) {
    return isPrivateOrReservedIpv4(clean);
  }
  if (ipVersion === 6) {
    if (clean === '::' || clean === '::1' || clean === '0:0:0:0:0:0:0:1') return true;
    if (clean.startsWith('::ffff:')) {
      const suffix = clean.slice(7);
      if (suffix.includes('.')) {
        return isPrivateOrReservedIpv4(suffix);
      }
      const hexGroups = suffix.split(':');
      if (hexGroups.length === 2) {
        const hi = parseInt(hexGroups[0], 16);
        const lo = parseInt(hexGroups[1], 16);
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
          return isPrivateOrReservedIpv4(ipv4);
        }
      }
      return true;
    }
    const firstWord = parseInt(clean.split(':')[0] || '0', 16);
    if ((firstWord & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((firstWord & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((firstWord & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    return false;
  }
  return true;
}

function isSafeExternalUrl(fileUrl) {
  if (!fileUrl || typeof fileUrl !== 'string') return false;
  let parsed;
  try {
    parsed = new URL(fileUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  const hostname = (parsed.hostname || '')
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (!hostname) return false;
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '0.0.0.0' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.arpa')
  ) {
    return false;
  }
  if (/^(0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return false;
  }
  if (/^\d+(\.\d+){1,3}$/.test(hostname)) {
    if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(hostname)) return false;
    const segments = hostname.split('.');
    if (segments.some(s => s.length > 1 && s.startsWith('0'))) return false;
    return !isPrivateOrReservedIpv4(hostname);
  }
  if (net.isIP(hostname) !== 0) {
    return !isPrivateOrReservedIp(hostname);
  }
  return true;
}

function ssrfSafeLookup(hostname, options, callback) {
  const opts = typeof options === 'object' && options !== null ? { ...options } : {};
  dns.lookup(hostname, { ...opts, all: true }, (err, addresses) => {
    if (err) return callback(err);
    if (!Array.isArray(addresses) || addresses.length === 0) {
      return callback(new Error('DNS resolution returned no addresses'));
    }
    const unsafe = addresses.find(a => isPrivateOrReservedIp(a.address));
    if (unsafe) {
      return callback(new Error('Resolved IP blocked (SSRF protection)'));
    }
    if (opts.all) {
      return callback(null, addresses);
    }
    return callback(null, addresses[0].address, addresses[0].family);
  });
}

function downloadFile(
  fileUrl,
  outputPath,
  redirectCount = 0,
  timeoutMs = EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  signal = undefined,
  deadlineAt = undefined
) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let deadlineTimer = null;
    let activeFileStream = null;
    let req = null;
    const effectiveDeadline = typeof deadlineAt === 'number' ? deadlineAt : Date.now() + timeoutMs;

    const cleanup = () => {
      if (deadlineTimer) {
        clearTimeout(deadlineTimer);
        deadlineTimer = null;
      }
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const cleanupStreamAndFile = () => {
      if (activeFileStream) {
        activeFileStream.destroy();
        activeFileStream = null;
        fs.unlink(outputPath, () => {});
      }
    };

    const finish = err => {
      if (settled) return;
      settled = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };

    const onAbort = () => {
      const abortErr = createExternalAbortError('Image download aborted');
      cleanupStreamAndFile();
      if (req) req.destroy(abortErr);
      finish(abortErr);
    };

    if (signal?.aborted) {
      return finish(createExternalAbortError('Image download aborted'));
    }

    const remainingMs = effectiveDeadline - Date.now();
    if (remainingMs <= 0) {
      const timeoutErr = new Error(`Image download timed out after ${timeoutMs}ms`);
      timeoutErr.code = 'ETIMEDOUT';
      return finish(timeoutErr);
    }

    if (redirectCount > MAX_IMAGE_REDIRECTS) {
      return finish(new Error('Too many redirects while downloading image'));
    }
    if (!isSafeExternalUrl(fileUrl)) {
      return finish(new Error('Unsafe or internal image URL blocked (SSRF protection)'));
    }

    const activeTimeoutMs = Math.max(1, Math.min(timeoutMs, remainingMs));
    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const parsedUrl = new URL(fileUrl);
    const requester = parsedUrl.protocol === 'https:' ? https : http;

    const options = {
      lookup: ssrfSafeLookup,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36',
        Accept: 'image/webp,image/apng,image/*,*/*;q=0.8',
      },
      timeout: activeTimeoutMs,
    };

    req = requester.get(fileUrl, options, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode)) {
        const location = res.headers.location;
        res.resume();
        if (!location) {
          return finish(new Error('Redirect response missing Location header'));
        }
        let redirectUrl;
        try {
          redirectUrl = new URL(location, fileUrl).toString();
        } catch {
          return finish(new Error('Invalid redirect Location header'));
        }
        if (deadlineTimer) {
          clearTimeout(deadlineTimer);
          deadlineTimer = null;
        }
        downloadFile(
          redirectUrl,
          outputPath,
          redirectCount + 1,
          timeoutMs,
          signal,
          effectiveDeadline
        )
          .then(() => finish(null))
          .catch(finish);
        return;
      }

      if (res.statusCode !== 200) {
        res.resume();
        return finish(new Error(`Failed to download image. Status code: ${res.statusCode}`));
      }

      const contentType = String(res.headers['content-type'] || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      const allowedDownloadType =
        (contentType.startsWith('image/') &&
          contentType !== 'image/svg+xml' &&
          contentType !== 'image/x-icon') ||
        contentType === 'application/octet-stream';
      if (!allowedDownloadType) {
        res.resume();
        return finish(new Error(`Invalid content-type: ${contentType}`));
      }

      const contentLength = parseInt(res.headers['content-length'] || '0', 10);
      if (contentLength > MAX_IMAGE_DOWNLOAD_BYTES) {
        req.destroy();
        return finish(new Error('Image exceeds maximum allowed download size (5MB)'));
      }

      const fileStream = fs.createWriteStream(outputPath);
      activeFileStream = fileStream;
      let downloadedBytes = 0;
      let aborted = false;

      res.on('data', chunk => {
        downloadedBytes += chunk.length;
        if (downloadedBytes > MAX_IMAGE_DOWNLOAD_BYTES && !aborted) {
          aborted = true;
          req.destroy();
          cleanupStreamAndFile();
          finish(new Error('Image stream exceeded maximum allowed download size (5MB)'));
        }
      });

      res.on('error', err => {
        if (aborted) return;
        aborted = true;
        cleanupStreamAndFile();
        finish(err);
      });

      res.pipe(fileStream);

      fileStream.on('finish', () => {
        if (aborted || settled) return;
        activeFileStream = null;
        fileStream.close();
        finish(null);
      });

      fileStream.on('error', err => {
        if (aborted) return;
        aborted = true;
        cleanupStreamAndFile();
        finish(err);
      });
    });

    const triggerTimeout = () => {
      const timeoutErr = new Error(`Image download timed out after ${timeoutMs}ms`);
      timeoutErr.code = 'ETIMEDOUT';
      cleanupStreamAndFile();
      req.destroy(timeoutErr);
      finish(timeoutErr);
    };

    deadlineTimer = setTimeout(triggerTimeout, activeTimeoutMs);
    if (typeof deadlineTimer.unref === 'function') {
      deadlineTimer.unref();
    }

    req.setTimeout(activeTimeoutMs, triggerTimeout);

    req.on('error', err => {
      cleanupStreamAndFile();
      finish(err);
    });
  });
}

function cleanupUploadedFiles(files) {
  if (!Array.isArray(files)) return;
  for (const f of files) {
    if (f?.path && fs.existsSync(f.path)) {
      try {
        fs.unlinkSync(f.path);
      } catch {
        /* ignore cleanup errors */
      }
    }
  }
}

async function lookupOpenProductFactsByBarcode(
  rawBarcode,
  fetchTextFn = fetchTextWithTimeout,
  options = {}
) {
  const cleanBarcode = String(rawBarcode || '').trim();
  if (!BARCODE_EAN_REGEX.test(cleanBarcode) || cleanBarcode === '999999999') {
    return { found: false };
  }
  if (options?.signal?.aborted) {
    return { found: false };
  }

  const reqHeaders = {
    'User-Agent': 'SuperPOS-SmartCatalog/1.1 (+https://github.com/amine19851/younesd)',
    Accept: 'application/json',
  };

  // Query all 3 Open*Facts registries in parallel (cuts worst-case latency from 13.5s -> 4.5s)
  // while strictly preserving priority: openfoodfacts -> openbeautyfacts -> openproductsfacts
  const settled = await Promise.allSettled(
    OPEN_FACTS_SOURCES.map(async src => {
      const targetUrl = `${src.baseUrl}/${encodeURIComponent(cleanBarcode)}.json?fields=product_name,product_name_ar,product_name_fr,brands,quantity,categories_tags,image_front_url,image_url`;
      const text =
        options?.signal || typeof options?.deadlineAt === 'number'
          ? await fetchTextFn(
              targetUrl,
              reqHeaders,
              BARCODE_LOOKUP_TIMEOUT_MS,
              0,
              options.signal,
              options.deadlineAt
            )
          : await fetchTextFn(targetUrl, reqHeaders, BARCODE_LOOKUP_TIMEOUT_MS);
      const parsed = JSON.parse(text);
      if (parsed && parsed.status === 1 && parsed.product) {
        const prod = parsed.product;
        const rawName = String(
          prod.product_name_ar || prod.product_name_fr || prod.product_name || ''
        ).trim();
        const brand = String(prod.brands || '')
          .split(',')[0]
          .trim();
        const quantityLabel = String(prod.quantity || '').trim();
        const combinedName = [rawName, quantityLabel]
          .filter(Boolean)
          .filter(
            (part, idx, arr) => idx === 0 || !arr[0].toLowerCase().includes(part.toLowerCase())
          )
          .join(' ')
          .trim();
        const candidateImageUrl = String(prod.image_front_url || prod.image_url || '').trim();
        const safeImageUrl =
          candidateImageUrl && isSafeExternalUrl(candidateImageUrl) ? candidateImageUrl : '';
        const tags = Array.isArray(prod.categories_tags) ? prod.categories_tags : [];
        let categoryHint = '';
        if (
          src.name === 'openbeautyfacts' ||
          tags.some(t => /cleaning|detergent|soap|hygiene|nettoy|shampoo|cosmetic/i.test(String(t)))
        ) {
          categoryHint = 'منظفات';
        } else if (tags.some(t => /coffee|tea|caf[eé]|th[eé]|infusion/i.test(String(t)))) {
          categoryHint = 'قهوة وشاي';
        } else if (
          tags.some(t => /dair(?:y|ies)|cheese|yogurt|lait|fromage|beurre/i.test(String(t)))
        ) {
          categoryHint = 'ألبان';
        } else if (tags.some(t => /beverage|drink|water|juice|soda|boisson/i.test(String(t)))) {
          categoryHint = 'مشروبات';
        } else if (
          tags.some(t =>
            /biscuit|chocolate|chocolat|candy|sweet|cake|snack|g[aâ]teau/i.test(String(t))
          )
        ) {
          categoryHint = 'حلويات';
        } else if (rawName) {
          categoryHint = 'مواد أساسية';
        }

        if (combinedName || safeImageUrl) {
          return {
            found: true,
            source: src.name,
            name: combinedName || brand || '',
            brand,
            quantityLabel,
            categoryHint,
            imageUrl: safeImageUrl,
          };
        }
      }
      return { found: false };
    })
  );

  for (const outcome of settled) {
    if (outcome.status === 'fulfilled' && outcome.value?.found) {
      return outcome.value;
    }
  }

  return { found: false };
}

function createAiImageRouter({
  db,
  requireRole,
  io,
  logAudit,
  imageSearchFn = smartProductImageSearch,
  imageDownloadFn = downloadFile,
  barcodeLookupFn = lookupOpenProductFactsByBarcode,
  bulkDelayMs = 1500,
}) {
  const router = express.Router();

  function handleBulkUploadMiddleware(req, res, next) {
    upload.array('images', 50)(req, res, err => {
      if (!err) return next();
      cleanupUploadedFiles(req.files);
      const statusCode =
        err.statusCode ||
        (err.code === 'LIMIT_FILE_SIZE' || err.code === 'LIMIT_FILE_COUNT' ? 400 : 400);
      return res.status(statusCode).json({
        success: false,
        code: err.code || 'INVALID_UPLOAD',
        error: err.message || 'فشل رفع الملفات.',
      });
    });
  }

  router.post(
    '/upload-bulk',
    requireRole('admin', 'manager'),
    handleBulkUploadMiddleware,
    async (req, res) => {
      const processedFiles = new Set();
      try {
        const files = req.files;
        if (!files || files.length === 0) {
          return res.status(400).json({ error: 'No files uploaded' });
        }

        const products = db
          .prepare(
            "SELECT id, name, barcode, wholesaleBarcode, metadata FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived'))"
          )
          .all();

        const productById = new Map();
        const barcodeToProduct = new Map();
        const registerBarcode = (rawCode, product) => {
          if (rawCode === null || rawCode === undefined) return;
          const clean = String(rawCode).trim();
          if (clean && !barcodeToProduct.has(clean)) {
            barcodeToProduct.set(clean, product);
          }
        };

        for (const product of products) {
          productById.set(String(product.id), product);
          registerBarcode(product.barcode, product);
          registerBarcode(product.wholesaleBarcode, product);
          if (product.metadata) {
            try {
              const meta =
                typeof product.metadata === 'string'
                  ? JSON.parse(product.metadata)
                  : product.metadata;
              if (Array.isArray(meta?.additionalBarcodes)) {
                for (const extra of meta.additionalBarcodes) {
                  registerBarcode(extra, product);
                }
              }
              if (Array.isArray(meta?.packTiers)) {
                for (const tier of meta.packTiers) {
                  registerBarcode(tier?.barcode, product);
                }
              }
            } catch {
              /* ignore malformed metadata JSON */
            }
          }
        }

        // Parse optional explicit file -> productId mappings sent by the client dry-run UI
        const explicitByIndex = new Map();
        const explicitByFilename = new Map();
        if (req.body?.mappings) {
          try {
            const parsedMappings =
              typeof req.body.mappings === 'string'
                ? JSON.parse(req.body.mappings)
                : req.body.mappings;
            if (Array.isArray(parsedMappings)) {
              for (const item of parsedMappings) {
                if (!item || typeof item !== 'object') continue;
                const pid = item.productId != null ? String(item.productId) : '';
                if (!pid) continue;
                if (typeof item.index === 'number') explicitByIndex.set(item.index, pid);
                if (typeof item.file === 'string' && item.file)
                  explicitByFilename.set(item.file, pid);
              }
            } else if (parsedMappings && typeof parsedMappings === 'object') {
              for (const [key, val] of Object.entries(parsedMappings)) {
                if (val == null || val === '') continue;
                const pid = String(val);
                if (/^\d+$/.test(key)) explicitByIndex.set(Number(key), pid);
                explicitByFilename.set(key, pid);
              }
            }
          } catch {
            /* ignore malformed optional mappings and fall back to auto-match */
          }
        }

        const productNames = products.map(p => p.name).filter(Boolean);
        const results = [];
        const matchedProductIds = [];

        for (let fileIndex = 0; fileIndex < files.length; fileIndex++) {
          const file = files[fileIndex];
          const baseName = path.parse(file.originalname).name.trim();

          let matchedProduct = null;
          let matchType = 'unmatched';
          let matchRating = 0;

          const explicitId =
            explicitByIndex.get(fileIndex) || explicitByFilename.get(file.originalname);
          if (explicitId && productById.has(explicitId)) {
            matchedProduct = productById.get(explicitId);
            matchType = 'manual';
            matchRating = 1;
          } else if (baseName && barcodeToProduct.has(baseName)) {
            matchedProduct = barcodeToProduct.get(baseName);
            matchType = 'barcode';
            matchRating = 1;
          } else if (productNames.length > 0 && baseName) {
            const match = stringSimilarity.findBestMatch(baseName, productNames);
            matchRating = match.bestMatch.rating;
            if (match.bestMatch.rating > 0.4) {
              matchedProduct = products.find(p => p.name === match.bestMatch.target) || null;
              if (matchedProduct) {
                matchType = 'name';
              }
            }
          }

          if (matchedProduct) {
            try {
              const finalPath = await processImage(file.path);
              processedFiles.add(finalPath);
              const finalFileName = path.basename(finalPath);
              const imageUrl = `/uploads/${finalFileName}`;

              db.prepare(
                'UPDATE products SET imageUrl = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
              ).run(imageUrl, matchedProduct.id);
              matchedProductIds.push(matchedProduct.id);

              results.push({
                file: file.originalname,
                matchedProduct: matchedProduct.name,
                matchedProductId: matchedProduct.id,
                matchType,
                rating: matchRating,
                status: 'success',
                imageUrl,
              });
            } catch (err) {
              if (file?.path && fs.existsSync(file.path)) {
                try {
                  fs.unlinkSync(file.path);
                } catch {
                  /* ignore cleanup error */
                }
              }
              if (process.env.NODE_ENV !== 'test')
                console.error('Error processing bulk upload image:', err);
              results.push({
                file: file.originalname,
                matchedProduct: matchedProduct.name,
                matchedProductId: matchedProduct.id,
                matchType,
                status: 'failed',
                error: err.message,
              });
            }
          } else {
            if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);

            results.push({
              file: file.originalname,
              matchType: 'unmatched',
              status: 'unmatched',
              rating: matchRating,
            });
          }
        }

        if (matchedProductIds.length > 0) {
          const uniqueIds = [...new Set(matchedProductIds)];
          const placeholders = uniqueIds.map(() => '?').join(', ');
          const changedProducts = db
            .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
            .all(...uniqueIds);
          if (changedProducts.length > 0) {
            io.emit('products_delta', changedProducts);
          }
          if (typeof logAudit === 'function') {
            try {
              logAudit(
                req.user?.username || req.user?.fullName || 'system',
                'BULK_IMAGE_UPLOAD_COMPLETED',
                'products',
                `upload:${uniqueIds.length}`,
                { updatedCount: uniqueIds.length, totalFiles: files.length },
                req.ip
              );
            } catch {
              /* ignore audit failure */
            }
          }
        }

        res.json({ success: true, results });
      } catch (error) {
        cleanupUploadedFiles((req.files || []).filter(f => !processedFiles.has(f.path)));
        sendInternalError(res, error, 'Bulk Upload Error');
      }
    }
  );

  async function downloadAndProcessRemoteImage(imgUrl, uploadDir, filePrefix, options = {}) {
    let ext = path.extname(url.parse(imgUrl).pathname || '');
    if (!['.jpg', '.jpeg', '.png', '.gif', '.webp'].includes(ext.toLowerCase())) {
      ext = '.jpg';
    }
    const fileName = `${filePrefix}-${Date.now()}-${Math.floor(Math.random() * 1000)}${ext}`;
    const filePath = path.join(uploadDir, fileName);
    if (
      imageDownloadFn === downloadFile &&
      (options?.signal || typeof options?.deadlineAt === 'number')
    ) {
      await imageDownloadFn(
        imgUrl,
        filePath,
        0,
        EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
        options.signal,
        options.deadlineAt
      );
    } else {
      await imageDownloadFn(imgUrl, filePath);
    }
    const finalPath = await processImage(filePath);
    return `/uploads/${path.basename(finalPath)}`;
  }

  function ensureUploadsDir() {
    const uploadDir = uploadsDir;
    if (!fs.existsSync(uploadDir)) {
      try {
        fs.mkdirSync(uploadDir, { recursive: true });
      } catch (err) {
        console.warn(`[aiImageRoutes] mkdir error: ${err.message}`);
      }
    }
    return uploadDir;
  }

  router.get(
    '/products/smart-lookup-barcode',
    requireRole('admin', 'manager'),
    async (req, res) => {
      const controller = new AbortController();
      const deadlineAt = Date.now() + SMART_BARCODE_ROUTE_BUDGET_MS;
      const abortIfClosed = () => {
        if (!res.writableEnded) controller.abort();
      };
      res.on('close', abortIfClosed);
      try {
        const barcode = String(req.query.barcode || '').trim();
        if (!BARCODE_EAN_REGEX.test(barcode) || barcode === '999999999') {
          return res.json({ success: true, found: false });
        }
        const downloadImage =
          req.query.downloadImage !== '0' && req.query.downloadImage !== 'false';
        const routeOpts = { signal: controller.signal, deadlineAt };
        const lookup =
          barcodeLookupFn === lookupOpenProductFactsByBarcode
            ? await barcodeLookupFn(barcode, fetchTextWithTimeout, routeOpts)
            : await barcodeLookupFn(barcode);
        if (controller.signal.aborted || res.writableEnded) return;
        if (!lookup || !lookup.found) {
          return res.json({ success: true, found: false });
        }

        let localImageUrl = '';
        if (downloadImage && lookup.imageUrl && deadlineAt - Date.now() >= 1500) {
          try {
            const uploadDir = ensureUploadsDir();
            localImageUrl = await downloadAndProcessRemoteImage(
              lookup.imageUrl,
              uploadDir,
              `bc-${barcode}`,
              routeOpts
            );
          } catch (err) {
            if (process.env.NODE_ENV !== 'test') {
              console.warn(`Barcode image download warning for ${barcode}: ${err.message}`);
            }
          }
        }

        if (controller.signal.aborted || res.writableEnded) return;
        return res.json({
          success: true,
          found: true,
          source: lookup.source || 'openfoodfacts',
          name: lookup.name || '',
          brand: lookup.brand || '',
          quantityLabel: lookup.quantityLabel || '',
          categoryHint: lookup.categoryHint || '',
          imageUrl: localImageUrl,
          url: localImageUrl,
        });
      } catch (error) {
        if (!res.writableEnded) {
          sendInternalError(res, error, 'Smart Barcode Lookup Error');
        }
      } finally {
        res.off('close', abortIfClosed);
      }
    }
  );

  router.get('/fetch-temp-image', requireRole('admin', 'manager'), async (req, res) => {
    const controller = new AbortController();
    const deadlineAt = Date.now() + FETCH_TEMP_IMAGE_ROUTE_BUDGET_MS;
    const abortIfClosed = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.on('close', abortIfClosed);
    try {
      const q = String(req.query.q || '').trim();
      const barcode = String(req.query.barcode || '').trim();
      if (!q && !barcode) {
        return res.status(400).json({ error: 'Missing query parameter q or barcode' });
      }

      const routeOpts = { signal: controller.signal, deadlineAt };
      const uploadDir = ensureUploadsDir();
      let success = false;
      let localImageUrl = '';
      let source = 'search';

      // 1. Barcode-first lookup via OpenFoodFacts / OpenBeautyFacts / OpenProductsFacts
      const candidateBarcode = BARCODE_EAN_REGEX.test(barcode)
        ? barcode
        : BARCODE_EAN_REGEX.test(q)
          ? q
          : '';
      if (candidateBarcode && !controller.signal.aborted && deadlineAt - Date.now() >= 1500) {
        try {
          const lookup =
            barcodeLookupFn === lookupOpenProductFactsByBarcode
              ? await barcodeLookupFn(candidateBarcode, fetchTextWithTimeout, routeOpts)
              : await barcodeLookupFn(candidateBarcode);
          if (
            lookup?.found &&
            lookup.imageUrl &&
            !controller.signal.aborted &&
            deadlineAt - Date.now() >= 1500
          ) {
            localImageUrl = await downloadAndProcessRemoteImage(
              lookup.imageUrl,
              uploadDir,
              `temp-bc-${candidateBarcode}`,
              routeOpts
            );
            success = true;
            source = lookup.source || 'openfoodfacts';
          }
        } catch (err) {
          if (process.env.NODE_ENV !== 'test') {
            console.warn(
              `Barcode-first image fetch fallback (${candidateBarcode}): ${err.message}`
            );
          }
        }
      }

      // 2. Name / query search fallback
      if (!success && !controller.signal.aborted && deadlineAt - Date.now() >= 1500) {
        const searchQuery = q || barcode;
        const results =
          imageSearchFn === smartProductImageSearch
            ? await imageSearchFn(searchQuery, routeOpts)
            : await imageSearchFn(searchQuery);
        if (controller.signal.aborted || res.writableEnded) return;
        if (!Array.isArray(results) || results.length === 0) {
          return res.status(404).json({ error: 'No images found for this product' });
        }

        for (let i = 0; i < Math.min(results.length, 3); i++) {
          if (controller.signal.aborted || deadlineAt - Date.now() < 1500) break;
          const imgUrl = results[i].image;
          try {
            localImageUrl = await downloadAndProcessRemoteImage(
              imgUrl,
              uploadDir,
              'temp',
              routeOpts
            );
            success = true;
            break;
          } catch (err) {
            console.warn(`Failed to download temp image ${i}: ${imgUrl}. Error: ${err.message}`);
          }
        }
      }

      if (controller.signal.aborted || res.writableEnded) return;
      if (!success) {
        return res.status(500).json({ error: 'Failed to download any candidate image' });
      }

      res.json({ success: true, imageUrl: localImageUrl, url: localImageUrl, source });
    } catch (error) {
      if (!res.writableEnded) {
        sendInternalError(res, error, 'Fetch Temp Image Error');
      }
    } finally {
      res.off('close', abortIfClosed);
    }
  });

  router.post('/import-remote-image', requireRole('admin', 'manager'), async (req, res) => {
    try {
      const rawUrl = String(req.body?.imageUrl || '').trim();
      if (!rawUrl || !isSafeExternalUrl(rawUrl)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_IMAGE_URL',
          error: 'رابط الصورة غير صالح أو محظور لأسباب أمنية.',
        });
      }
      const uploadDir = ensureUploadsDir();
      try {
        const localUrl = await downloadAndProcessRemoteImage(rawUrl, uploadDir, 'prod-ext');
        return res.json({ success: true, imageUrl: localUrl, url: localUrl });
      } catch (dlErr) {
        return res.status(422).json({
          success: false,
          code: dlErr?.code || 'REMOTE_IMAGE_IMPORT_FAILED',
          error: 'تعذر تحميل الصورة من الرابط الخارجي أو أن الملف ليس صورة صالحة.',
        });
      }
    } catch (error) {
      sendInternalError(res, error, 'Import Remote Image Error', { includeSuccessFalse: true });
    }
  });

  let isBulkFetching = false;
  let cancelBulkFetchRequested = false;
  let bulkFetchProgress = {
    running: false,
    current: 0,
    total: 0,
    succeeded: 0,
    failed: 0,
    cancelled: false,
    lastProductName: '',
  };

  router.get(
    '/products/bulk-auto-fetch-images/status',
    requireRole('admin', 'manager'),
    (_req, res) => {
      res.json({ success: true, ...bulkFetchProgress, running: isBulkFetching });
    }
  );

  router.post(
    '/products/bulk-auto-fetch-images/cancel',
    requireRole('admin', 'manager'),
    (_req, res) => {
      if (isBulkFetching) {
        cancelBulkFetchRequested = true;
      }
      res.json({ success: true, cancelling: isBulkFetching });
    }
  );

  router.post(
    '/products/bulk-auto-fetch-images',
    requireRole('admin', 'manager'),
    async (req, res) => {
      try {
        if (isBulkFetching) {
          return res.json({
            success: false,
            count: 0,
            message: 'Bulk fetching is already running in the background.',
          });
        }

        const productsToUpdate = db
          .prepare(
            "SELECT * FROM products WHERE (status IS NULL OR (status != 'deleted' AND status != 'archived')) AND (imageUrl IS NULL OR imageUrl = '')"
          )
          .all();

        if (productsToUpdate.length === 0) {
          return res.json({
            success: true,
            count: 0,
            total: 0,
            message: 'All products already have images!',
          });
        }

        isBulkFetching = true;
        cancelBulkFetchRequested = false;
        bulkFetchProgress = {
          running: true,
          current: 0,
          total: productsToUpdate.length,
          succeeded: 0,
          failed: 0,
          cancelled: false,
          lastProductName: '',
        };
        let launchedBackground = false;
        try {
          res.json({
            success: true,
            total: productsToUpdate.length,
            message: 'Bulk image fetching started in the background.',
          });

          const actor = req.user?.username || req.user?.fullName || 'system';
          const reqIp = req.ip;
          launchedBackground = true;

          (async () => {
            try {
              const uploadDir = ensureUploadsDir();

              let current = 0;
              let succeeded = 0;
              let failed = 0;
              const total = productsToUpdate.length;
              const updatedIds = [];

              for (const prod of productsToUpdate) {
                if (cancelBulkFetchRequested) {
                  bulkFetchProgress.cancelled = true;
                  io.emit('bulk_image_progress', {
                    current,
                    total,
                    succeeded,
                    failed,
                    cancelled: true,
                    status: 'cancelled',
                    productId: prod.id,
                    productName: prod.name,
                    imageUrl: '',
                  });
                  break;
                }

                current++;
                let status = 'failed';
                let localImageUrl = '';

                try {
                  if (bulkDelayMs > 0) {
                    await new Promise(r => setTimeout(r, bulkDelayMs));
                  }

                  let success = false;
                  const cleanBc = String(prod.barcode || '').trim();
                  if (BARCODE_EAN_REGEX.test(cleanBc) && cleanBc !== '999999999') {
                    try {
                      const lookup = await barcodeLookupFn(cleanBc);
                      if (lookup?.found && lookup.imageUrl) {
                        localImageUrl = await downloadAndProcessRemoteImage(
                          lookup.imageUrl,
                          uploadDir,
                          `product-${prod.id}`
                        );
                        success = true;
                      }
                    } catch {
                      // fallback to name search below
                    }
                  }

                  if (!success) {
                    const results = await imageSearchFn(prod.name);
                    if (Array.isArray(results) && results.length > 0) {
                      for (let i = 0; i < Math.min(results.length, 5); i++) {
                        const imgUrl = results[i].image;
                        try {
                          localImageUrl = await downloadAndProcessRemoteImage(
                            imgUrl,
                            uploadDir,
                            `product-${prod.id}`
                          );
                          success = true;
                          break;
                        } catch (err) {
                          console.warn(
                            `Bulk download warning for image ${i}: ${imgUrl}. Error: ${err.message}`
                          );
                        }
                      }
                    }
                  }

                  if (success && localImageUrl) {
                    db.prepare(
                      'UPDATE products SET imageUrl = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?'
                    ).run(localImageUrl, prod.id);
                    updatedIds.push(prod.id);
                    status = 'success';
                    succeeded++;
                  } else {
                    failed++;
                  }
                } catch (err) {
                  failed++;
                  if (process.env.NODE_ENV !== 'test')
                    console.error(`Error auto-fetching for product ${prod.name}:`, err.message);
                }

                bulkFetchProgress = {
                  running: true,
                  current,
                  total,
                  succeeded,
                  failed,
                  cancelled: false,
                  lastProductName: prod.name || '',
                };

                io.emit('bulk_image_progress', {
                  current,
                  total,
                  succeeded,
                  failed,
                  cancelled: false,
                  productId: prod.id,
                  productName: prod.name,
                  status,
                  imageUrl: localImageUrl,
                });
              }

              if (updatedIds.length > 0) {
                const uniqueIds = [...new Set(updatedIds)];
                if (uniqueIds.length <= 200) {
                  const placeholders = uniqueIds.map(() => '?').join(', ');
                  const changed = db
                    .prepare(`SELECT * FROM products WHERE id IN (${placeholders})`)
                    .all(...uniqueIds);
                  if (changed.length > 0) io.emit('products_delta', changed);
                } else {
                  io.emit('products_updated', { refresh: true });
                }
                if (typeof logAudit === 'function') {
                  try {
                    logAudit(
                      actor,
                      'AI_BULK_IMAGE_FETCH_COMPLETED',
                      'products',
                      `bulk-img:${uniqueIds.length}`,
                      {
                        total,
                        updatedCount: uniqueIds.length,
                        cancelled: cancelBulkFetchRequested,
                      },
                      reqIp
                    );
                  } catch {
                    /* ignore audit error */
                  }
                }
              }
            } catch (err) {
              if (process.env.NODE_ENV !== 'test')
                console.error('Background bulk fetch error:', err);
            } finally {
              isBulkFetching = false;
              bulkFetchProgress = { ...bulkFetchProgress, running: false };
            }
          })();
        } finally {
          if (!launchedBackground) {
            isBulkFetching = false;
            bulkFetchProgress = { ...bulkFetchProgress, running: false };
          }
        }
      } catch (error) {
        if (!res.headersSent) {
          sendInternalError(res, error, 'Bulk Auto Fetch Image Error');
        }
      }
    }
  );

  return router;
}

module.exports = {
  EXTERNAL_IMAGE_HTTP_TIMEOUT_MS,
  BARCODE_LOOKUP_TIMEOUT_MS,
  SMART_BARCODE_ROUTE_BUDGET_MS,
  FETCH_TEMP_IMAGE_ROUTE_BUDGET_MS,
  createAiImageRouter,
  lookupOpenProductFactsByBarcode,
  fetchTextWithTimeout,
  getHtml,
  getJson,
  searchOpenFoodFactsByText,
  searchDuckDuckGoImage,
  smartProductImageSearch,
  isSafeExternalUrl,
  downloadFile,
  ssrfSafeLookup,
  isPrivateOrReservedIp,
  isPrivateOrReservedIpv4,
};
