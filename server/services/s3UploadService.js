const fs = require('fs');
const crypto = require('crypto');
const path = require('path');

function hmacSha256(key, data) {
  return crypto.createHmac('sha256', key).update(data).digest();
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function toAmzDates(date = new Date()) {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dateStamp = iso.slice(0, 10).replace(/-/g, '');
  const amzDate = `${dateStamp}T${iso.slice(11, 19).replace(/:/g, '')}Z`;
  return { dateStamp, amzDate };
}

function encodeRfc3986Path(rawPath) {
  return rawPath
    .split('/')
    .map(seg =>
      encodeURIComponent(seg).replace(
        /[!'()*]/g,
        c => '%' + c.charCodeAt(0).toString(16).toUpperCase()
      )
    )
    .join('/');
}

/**
 * Signs an S3/R2 HTTP request with AWS Signature Version 4.
 */
function signAwsV4Request({
  method,
  endpointUrl,
  region = 'auto',
  accessKeyId,
  secretAccessKey,
  payloadHash,
  contentType = 'application/octet-stream',
  now = new Date(),
}) {
  const parsed = new URL(endpointUrl);
  const { dateStamp, amzDate } = toAmzDates(now);
  const canonicalUri = encodeRfc3986Path(parsed.pathname || '/');
  const queryPairs = [];
  for (const [k, v] of parsed.searchParams.entries()) {
    queryPairs.push([encodeURIComponent(k), encodeURIComponent(v)]);
  }
  queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

  const host = parsed.host;
  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  return {
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    'x-amz-date': amzDate,
    'x-amz-content-sha256': payloadHash,
    'Content-Type': contentType,
  };
}

const DEFAULT_S3_UPLOAD_TIMEOUT_MS = 60000;

/**
 * Uploads a single file to an S3-compatible bucket (AWS S3, Cloudflare R2, MinIO).
 * Uses path-style addressing (<endpoint>/<bucket>/<key>) for universal provider compatibility.
 */
async function uploadFileToS3Compatible(
  localFilePath,
  objectKey,
  config,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_S3_UPLOAD_TIMEOUT_MS } = {}
) {
  if (
    !config ||
    !config.endpoint ||
    !config.bucket ||
    !config.accessKeyId ||
    !config.secretAccessKey
  ) {
    throw new Error('CLOUD_S3_NOT_CONFIGURED: Incomplete S3/R2 endpoint or credentials');
  }
  const baseEndpoint = String(config.endpoint).trim().replace(/\/+$/, '');
  const bucket = String(config.bucket)
    .trim()
    .replace(/^\/+|\/+$/g, '');
  const cleanKey = String(objectKey || path.basename(localFilePath))
    .trim()
    .replace(/^\/+/, '');
  const region = String(config.region || 'auto').trim() || 'auto';

  const targetUrl = `${baseEndpoint}/${bucket}/${cleanKey}`;
  const parsed = new URL(targetUrl);
  if (!['https:', 'http:'].includes(parsed.protocol)) {
    throw new Error('CLOUD_S3_INVALID_ENDPOINT');
  }

  const bodyBuf = await fs.promises.readFile(localFilePath);
  const payloadHash = sha256Hex(bodyBuf);
  const contentType = cleanKey.endsWith('.json') ? 'application/json' : 'application/octet-stream';

  const headers = signAwsV4Request({
    method: 'PUT',
    endpointUrl: targetUrl,
    region,
    accessKeyId: String(config.accessKeyId).trim(),
    secretAccessKey: String(config.secretAccessKey).trim(),
    payloadHash,
    contentType,
  });

  if (typeof fetchImpl !== 'function') {
    throw new Error('FETCH_UNAVAILABLE');
  }

  const hasValidTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0;
  let signal;
  let fallbackController = null;
  let fallbackTimer = null;
  if (
    hasValidTimeout &&
    typeof AbortSignal !== 'undefined' &&
    typeof AbortSignal.timeout === 'function'
  ) {
    signal = AbortSignal.timeout(timeoutMs);
  } else if (hasValidTimeout && typeof AbortController !== 'undefined') {
    fallbackController = new AbortController();
    fallbackTimer = setTimeout(() => fallbackController.abort(), timeoutMs);
    signal = fallbackController.signal;
  }

  let response;
  try {
    response = await fetchImpl(targetUrl, {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Length': String(bodyBuf.length),
      },
      body: bodyBuf,
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(`CLOUD_S3_UPLOAD_TIMEOUT: Upload timed out after ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    if (fallbackTimer) clearTimeout(fallbackTimer);
  }

  if (!response.ok) {
    const errText =
      typeof response.text === 'function' ? await response.text().catch(() => '') : '';
    throw new Error(`CLOUD_S3_UPLOAD_FAILED: HTTP ${response.status} ${errText.slice(0, 200)}`);
  }

  return {
    ok: true,
    url: targetUrl,
    key: cleanKey,
    sha256: payloadHash,
    sizeBytes: bodyBuf.length,
  };
}

module.exports = {
  signAwsV4Request,
  uploadFileToS3Compatible,
};
