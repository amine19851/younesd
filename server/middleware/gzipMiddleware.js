const zlib = require('node:zlib');

const COMPRESSIBLE_RE =
  /^(?:application\/(?:json|javascript|x-javascript|xml|wasm)|text\/|image\/svg\+xml)/i;

function acceptsGzip(req) {
  const enc = String(req.headers['accept-encoding'] || '').toLowerCase();
  return enc.includes('gzip');
}

function isCompressible(contentType) {
  if (!contentType) return false;
  return COMPRESSIBLE_RE.test(String(contentType).split(';')[0].trim());
}

/**
 * Lightweight zero-dependency gzip middleware using Node built-in zlib.
 * Only compresses responses when client explicitly sends Accept-Encoding: gzip
 * and payload size >= threshold (default 1024 bytes). Preserves byte-for-byte
 * disk identity when Accept-Encoding omits gzip (e.g. desktop smoke check).
 */
function gzipMiddleware({ threshold = 1024 } = {}) {
  return function gzipHandler(req, res, next) {
    if (req.method === 'HEAD' || !acceptsGzip(req)) {
      return next();
    }

    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);
    const origSetHeader = res.setHeader.bind(res);
    const chunks = [];
    let ended = false;
    let bypassed = false;

    const existingVary = res.getHeader('Vary');
    if (!existingVary) {
      origSetHeader('Vary', 'Accept-Encoding');
    } else if (!String(existingVary).toLowerCase().includes('accept-encoding')) {
      origSetHeader('Vary', `${existingVary}, Accept-Encoding`);
    }

    function restoreAndFlushRaw(extraChunk, encoding, cb) {
      bypassed = true;
      res.write = origWrite;
      res.end = origEnd;
      for (const c of chunks) origWrite(c);
      chunks.length = 0;
      return origEnd(extraChunk, encoding, cb);
    }

    res.write = function wrappedWrite(chunk, encoding, cb) {
      if (bypassed) return origWrite(chunk, encoding, cb);
      if (res.getHeader('Content-Encoding') || req.headers.range) {
        bypassed = true;
        res.write = origWrite;
        res.end = origEnd;
        for (const c of chunks) origWrite(c);
        chunks.length = 0;
        return origWrite(chunk, encoding, cb);
      }
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }
      if (typeof cb === 'function') cb();
      return true;
    };

    res.end = function wrappedEnd(chunk, encoding, cb) {
      if (typeof chunk === 'function') {
        cb = chunk;
        chunk = undefined;
        encoding = undefined;
      } else if (typeof encoding === 'function') {
        cb = encoding;
        encoding = undefined;
      }

      if (ended || bypassed) return origEnd(chunk, encoding, cb);
      ended = true;

      if (res.statusCode === 204 || res.statusCode === 304 || res.getHeader('Content-Encoding')) {
        return restoreAndFlushRaw(chunk, encoding, cb);
      }

      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding || 'utf8'));
      }

      const rawBuffer = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      chunks.length = 0;

      const contentType = res.getHeader('Content-Type');
      if (rawBuffer.length < threshold || !isCompressible(contentType)) {
        res.write = origWrite;
        res.end = origEnd;
        return rawBuffer.length > 0 ? origEnd(rawBuffer, cb) : origEnd(cb);
      }

      zlib.gzip(rawBuffer, { level: zlib.constants.Z_BEST_SPEED }, (err, compressed) => {
        res.write = origWrite;
        res.end = origEnd;
        if (err || !compressed) {
          return origEnd(rawBuffer, cb);
        }
        res.removeHeader('Content-Length');
        origSetHeader('Content-Encoding', 'gzip');
        origSetHeader('Content-Length', compressed.length);
        return origEnd(compressed, cb);
      });
      return res;
    };

    next();
  };
}

module.exports = { gzipMiddleware };
