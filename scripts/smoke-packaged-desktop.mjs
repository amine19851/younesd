import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { spawn, execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * Validates the asarUnpack section specifically within electron-builder configuration.
 * Does not rely on external YAML parsers.
 */
export function validateAsarUnpackConfig(yamlContent) {
  if (typeof yamlContent !== 'string' || !yamlContent.trim()) {
    throw new Error('YAML content must be a non-empty string.');
  }

  // Extract the asarUnpack section specifically
  const unpackMatch = yamlContent.match(/(?:^|\n)asarUnpack:\s*\n((?:[ \t]+-[^\n]*\n?)+)/);
  if (!unpackMatch) {
    throw new Error('Missing asarUnpack section in electron-builder configuration.');
  }

  const unpackEntries = unpackMatch[1]
    .split('\n')
    .map(line =>
      line
        .replace(/^[ \t]*-[ \t]*['"]?/, '')
        .replace(/['"]?\s*$/, '')
        .trim()
    )
    .filter(Boolean);

  if (!unpackEntries.includes('server/**/*')) {
    throw new Error('asarUnpack section is missing required entry: server/**/*');
  }
  if (!unpackEntries.includes('dist/**/*')) {
    throw new Error('asarUnpack section is missing required entry: dist/**/*');
  }

  // Also verify dist is included in files
  const filesMatch = yamlContent.match(/(?:^|\n)files:\s*\n((?:[ \t]+-[^\n]*\n?)+)/);
  if (!filesMatch) {
    throw new Error('Missing files section in electron-builder configuration.');
  }

  const filesEntries = filesMatch[1]
    .split('\n')
    .map(line =>
      line
        .replace(/^[ \t]*-[ \t]*['"]?/, '')
        .replace(/['"]?\s*$/, '')
        .trim()
    )
    .filter(Boolean);

  if (!filesEntries.includes('dist/**/*')) {
    throw new Error('files section is missing required entry: dist/**/*');
  }

  return { unpackEntries, filesEntries };
}

/**
 * Validates existence of required packaged payload paths on the real filesystem.
 * Fails closed on any missing artifact.
 */
export function validatePackagePaths(resourcesDir) {
  if (!resourcesDir || typeof resourcesDir !== 'string' || resourcesDir.trim() === '') {
    throw new Error('Resources directory must be a non-empty string path.');
  }

  const resolvedResources = path.resolve(resourcesDir);
  if (!fs.existsSync(resolvedResources)) {
    throw new Error(`Packaged resources directory does not exist: ${resolvedResources}`);
  }

  const paths = {
    nodeExe: path.join(resolvedResources, 'bin', 'node.exe'),
    serverIndex: path.join(resolvedResources, 'app.asar.unpacked', 'server', 'index.js'),
    distIndex: path.join(resolvedResources, 'app.asar.unpacked', 'dist', 'index.html'),
  };

  const missing = [];
  if (!fs.existsSync(paths.nodeExe)) missing.push(`bin/node.exe at ${paths.nodeExe}`);
  if (!fs.existsSync(paths.serverIndex)) {
    missing.push(`server/index.js at ${paths.serverIndex}`);
  }
  if (!fs.existsSync(paths.distIndex)) {
    missing.push(`dist/index.html at ${paths.distIndex}`);
  }

  if (missing.length > 0) {
    throw new Error(`Packaged payload is missing required file(s):\n  - ${missing.join('\n  - ')}`);
  }

  return paths;
}

/**
 * Executes the bundled node.exe and asserts version matches repository .nvmrc.
 * Does not fall back to system Node. Fails closed if .nvmrc is missing or empty.
 */
export function validateBundledNodeVersion(bundledNodeExe, nvmrcPath) {
  if (!bundledNodeExe || !fs.existsSync(bundledNodeExe)) {
    throw new Error(`Bundled node executable not found at: ${bundledNodeExe}`);
  }

  if (!nvmrcPath || !fs.existsSync(nvmrcPath)) {
    throw new Error(`Required .nvmrc file not found at: ${nvmrcPath}`);
  }

  const expectedVersion = fs.readFileSync(nvmrcPath, 'utf8').trim();
  if (!expectedVersion) {
    throw new Error(`Required .nvmrc file at ${nvmrcPath} is empty.`);
  }

  let rawVersion;
  try {
    rawVersion = execFileSync(bundledNodeExe, ['-v'], {
      encoding: 'utf8',
      timeout: 15000,
      env: {
        PATH: process.env.PATH || '',
        SystemRoot: process.env.SystemRoot || '',
        TEMP: process.env.TEMP || '',
        TMP: process.env.TMP || '',
      },
    }).trim();
  } catch (err) {
    throw new Error(`Failed to execute bundled node.exe: ${err.message}`);
  }

  const normalizedExpected = expectedVersion.startsWith('v')
    ? expectedVersion
    : `v${expectedVersion}`;
  if (rawVersion !== normalizedExpected) {
    throw new Error(
      `Bundled Node version mismatch: expected ${normalizedExpected}, got ${rawVersion}`
    );
  }

  return rawVersion;
}

/**
 * Checks whether childPath is strictly within parentPath using canonical paths.
 */
export function isSubpath(parentPath, childPath) {
  const rel = path.relative(path.resolve(parentPath), path.resolve(childPath));
  return !rel.startsWith('..') && !path.isAbsolute(rel) && rel !== '';
}

/**
 * Scans application payload locations for unexpected .env or populated data files.
 */
export function scanForPayloadPollution(resourcesDir) {
  const unpackedDir = path.join(resourcesDir, 'app.asar.unpacked');
  if (!fs.existsSync(unpackedDir)) return [];

  const violations = [];
  function recurse(current) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(current, ent.name);
      if (ent.isDirectory()) {
        if (ent.name === 'node_modules') continue;
        recurse(full);
      } else if (ent.isFile()) {
        if (ent.name.startsWith('.env') && ent.name !== '.env.example') {
          violations.push(path.relative(resourcesDir, full));
        } else if (/\.(sqlite|db)$/i.test(ent.name)) {
          violations.push(path.relative(resourcesDir, full));
        }
      }
    }
  }

  recurse(unpackedDir);

  const serverNmDir = path.join(unpackedDir, 'server', 'node_modules');
  const forbiddenDevPackages = [
    'vitest',
    '@vitest',
    'supertest',
    'socket.io-client',
    'playwright',
    '@playwright',
  ];
  for (const pkg of forbiddenDevPackages) {
    const candidate = path.join(serverNmDir, pkg);
    if (fs.existsSync(candidate)) {
      violations.push(path.relative(resourcesDir, candidate));
    }
  }

  return violations;
}

/**
 * Validates that packaged dependencies resolve strictly from within the package
 * and that better-sqlite3 loads and executes with the bundled Node ABI.
 */
export function validatePackagedNativeDependencies(bundledNodeExe, resourcesDir) {
  const resolvedResources = path.resolve(resourcesDir);
  const serverDir = path.join(resolvedResources, 'app.asar.unpacked', 'server');
  const serverIndex = path.join(serverDir, 'index.js');

  const testScript = `
    const path = require('path');
    const { createRequire } = require('module');
    const serverRequire = createRequire(${JSON.stringify(serverIndex)});
    
    let resolvedPkg = '';
    let nativeBinding = null;
    let queryOk = false;
    
    try {
      resolvedPkg = serverRequire.resolve('better-sqlite3');
      const Database = serverRequire('better-sqlite3');
      const db = new Database(':memory:');
      const row = db.prepare('SELECT 1 AS ok').get();
      db.close();
      queryOk = Boolean(row && row.ok === 1);
    } catch (e) {
      process.stdout.write(JSON.stringify({ error: e.message, stack: e.stack }));
      process.exit(1);
    }

    try {
      nativeBinding = serverRequire.resolve('better-sqlite3/build/Release/better_sqlite3.node');
    } catch {
      nativeBinding = null;
    }

    process.stdout.write(JSON.stringify({
      success: queryOk,
      resolvedPkg,
      nativeBinding,
    }));
  `;

  let outputRaw;
  try {
    outputRaw = execFileSync(bundledNodeExe, ['-e', testScript], {
      cwd: os.tmpdir(),
      encoding: 'utf8',
      timeout: 15000,
      env: {
        PATH: process.env.PATH || '',
        SystemRoot: process.env.SystemRoot || '',
        TEMP: process.env.TEMP || '',
        TMP: process.env.TMP || '',
      },
    }).trim();
  } catch (runErr) {
    throw new Error(
      `Packaged native dependency execution failed with exit code: ${runErr.message}\nOutput: ${runErr.stdout || runErr.stderr}`
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(outputRaw);
  } catch {
    throw new Error(`Failed to parse native dependency verification output: ${outputRaw}`);
  }

  if (parsed.error) {
    throw new Error(`Packaged better-sqlite3 execution error: ${parsed.error}`);
  }

  if (!parsed.success) {
    throw new Error('Packaged better-sqlite3 in-memory query failed to return expected result.');
  }

  const realResources = fs.realpathSync(path.resolve(resourcesDir));
  const realPkg = fs.realpathSync(path.resolve(parsed.resolvedPkg));

  if (!isSubpath(realResources, realPkg)) {
    throw new Error(
      `Packaged better-sqlite3 resolved outside package resources directory!\n  Resolved: ${realPkg}\n  Package:  ${realResources}`
    );
  }

  if (!parsed.nativeBinding) {
    throw new Error('Native addon (better_sqlite3.node) could not be resolved in package.');
  }

  const realNative = fs.realpathSync(path.resolve(parsed.nativeBinding));
  if (!isSubpath(realResources, realNative)) {
    throw new Error(
      `Packaged native addon resolved outside package resources directory!\n  Resolved: ${realNative}\n  Package:  ${realResources}`
    );
  }

  return parsed;
}

/**
 * Asserts that an asset HTTP response has appropriate MIME type, is not HTML fallback,
 * and matches the actual package file on disk byte-for-byte.
 */
export function validateAssetResponse(urlPath, rawContentType, bodyBuffer, expectedDiskPath) {
  if (!rawContentType || typeof rawContentType !== 'string' || !rawContentType.trim()) {
    throw new Error(`Asset ${urlPath} is missing required Content-Type header.`);
  }

  const mimeType = rawContentType.split(';')[0].trim().toLowerCase();

  // Validate MIME type based on requested resource
  if (urlPath.endsWith('.js')) {
    const validJsTypes = ['application/javascript', 'text/javascript', 'application/x-javascript'];
    if (!validJsTypes.includes(mimeType)) {
      throw new Error(
        `Invalid Content-Type "${rawContentType}" for JavaScript asset ${urlPath}. Expected application/javascript or text/javascript.`
      );
    }
  } else if (urlPath.endsWith('.css')) {
    if (mimeType !== 'text/css') {
      throw new Error(
        `Invalid Content-Type "${rawContentType}" for CSS asset ${urlPath}. Expected text/css.`
      );
    }
  } else if (urlPath === '/' || urlPath.endsWith('.html')) {
    if (mimeType !== 'text/html') {
      throw new Error(
        `Invalid Content-Type "${rawContentType}" for HTML document ${urlPath}. Expected text/html.`
      );
    }
  }

  // Reject HTML fallback bodies for static assets
  const isHtmlTarget = urlPath === '/' || urlPath.endsWith('.html');
  if (!isHtmlTarget && bodyBuffer && bodyBuffer.length > 0) {
    const textPreview = bodyBuffer.subarray(0, 100).toString('utf8').trim().toLowerCase();
    if (textPreview.startsWith('<!doctype') || textPreview.startsWith('<html')) {
      throw new Error(`Asset ${urlPath} returned HTML markup instead of asset content.`);
    }
  }

  // Validate byte-for-byte match against package disk artifact
  if (expectedDiskPath) {
    if (!fs.existsSync(expectedDiskPath)) {
      throw new Error(`Expected asset file does not exist on disk: ${expectedDiskPath}`);
    }
    const diskContent = fs.readFileSync(expectedDiskPath);
    if (!bodyBuffer || !diskContent.equals(bodyBuffer)) {
      throw new Error(`Asset ${urlPath} content does not match package file on disk.`);
    }
  }

  return true;
}

/**
 * Finds an available TCP port on 127.0.0.1.
 */
export function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

/**
 * Executes an HTTP GET request with an absolute overall deadline.
 */
export function fetchHttp(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    let settled = false;
    let activeReq = null;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        if (activeReq) {
          try {
            activeReq.destroy();
          } catch {
            /* ignore */
          }
        }
        reject(new Error(`Absolute HTTP timeout of ${timeoutMs}ms exceeded for ${url}`));
      }
    }, timeoutMs);

    function attempt() {
      if (settled) return;

      const req = http.get(url, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', err => {
          if (settled) return;
          if (Date.now() - start + 250 < timeoutMs) {
            setTimeout(attempt, 250);
          } else {
            settled = true;
            clearTimeout(timer);
            reject(err);
          }
        });
      });

      activeReq = req;
      req.setTimeout(5000, () => {
        req.destroy();
      });

      req.on('error', err => {
        if (settled) return;
        if (Date.now() - start + 250 < timeoutMs) {
          setTimeout(attempt, 250);
        } else {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`HTTP request to ${url} failed: ${err.message}`));
        }
      });
    }

    attempt();
  });
}

/**
 * Manages child process lifecycle, error tracking, and graceful IPC shutdown.
 */
export class ManagedProcess {
  constructor(child) {
    this.child = child;
    this.error = null;
    this.exitCode = null;
    this.signal = null;
    this.closed = false;
    this.stdout = '';
    this.stderr = '';
    this.allLogs = '';

    this.closedPromise = new Promise(resolve => {
      this._resolveClosed = resolve;
    });

    if (!child) return;

    child.on('error', err => {
      this.error = err;
    });

    child.on('exit', (code, sig) => {
      this.exitCode = code;
      this.signal = sig;
    });

    child.on('close', (code, sig) => {
      this.exitCode = code;
      this.signal = sig;
      this.closed = true;
      this._resolveClosed({ exitCode: code, signal: sig });
    });

    if (child.stdout) {
      child.stdout.on('data', d => {
        const text = d.toString();
        this.stdout += text;
        this.allLogs += text;
      });
    }

    if (child.stderr) {
      child.stderr.on('data', d => {
        const text = d.toString();
        this.stderr += text;
        this.allLogs += text;
      });
    }
  }

  isAlive() {
    return !this.closed && this.child && this.child.exitCode === null;
  }

  async awaitClose(timeoutMs = 5000) {
    if (this.closed) {
      return { exitCode: this.exitCode, signal: this.signal };
    }
    let timer = null;
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`Timed out waiting ${timeoutMs}ms for process close.`)),
        timeoutMs
      );
    });
    try {
      return await Promise.race([this.closedPromise, timeoutPromise]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async shutdown(timeoutMs = 8000) {
    if (this.closed) {
      return {
        exitCode: this.exitCode,
        signal: this.signal,
        forcedTermination: false,
      };
    }

    let forcedTermination = false;
    let timer = null;

    const timeoutPromise = new Promise(resolve => {
      timer = setTimeout(() => {
        forcedTermination = true;
        resolve('TIMEOUT');
      }, timeoutMs);
    });

    try {
      if (this.child.connected) {
        this.child.send({ type: 'SHUTDOWN' });
      } else {
        forcedTermination = true;
        this.child.kill();
      }
    } catch {
      forcedTermination = true;
      this.child.kill();
    }

    const outcome = await Promise.race([this.closedPromise, timeoutPromise]);
    clearTimeout(timer);

    if (outcome === 'TIMEOUT') {
      try {
        this.child.kill('SIGKILL');
      } catch {
        /* ignore */
      }

      // Secondary bounded wait for process close after SIGKILL
      let killTimer = null;
      const killPromise = new Promise((_, reject) => {
        killTimer = setTimeout(
          () => reject(new Error('Process failed to close within deadline after SIGKILL.')),
          5000
        );
      });

      try {
        await Promise.race([this.closedPromise, killPromise]);
      } finally {
        if (killTimer) clearTimeout(killTimer);
      }
    }

    return {
      exitCode: this.exitCode,
      signal: this.signal,
      forcedTermination,
    };
  }
}

/**
 * Asserts shutdown parameters are valid (exitCode=0, signal=null, forcedTermination=false).
 */
export function assertShutdownResult(exitCode, signal, forcedTermination) {
  if (forcedTermination) {
    throw new Error('Forced termination occurred: process did not shut down gracefully.');
  }
  if (exitCode !== 0) {
    throw new Error(`Backend process exited with non-zero exit code: ${exitCode}`);
  }
  if (signal !== null && signal !== undefined && signal !== 'null') {
    throw new Error(`Backend process exited with unexpected signal: ${signal}`);
  }
  return true;
}

/**
 * Loads the Q-88 secret helper from the actual package.
 */
export function loadPackagedSecretHelper(resourcesDir, tempRunDir) {
  const unpackedHelper = path.join(resourcesDir, 'app.asar.unpacked', 'electron-secret-helper.cjs');
  if (fs.existsSync(unpackedHelper)) {
    return require(unpackedHelper);
  }

  const asarPath = path.join(resourcesDir, 'app.asar');
  if (fs.existsSync(asarPath)) {
    let asarModule;
    try {
      asarModule = require('@electron/asar');
    } catch {
      try {
        asarModule = require('asar');
      } catch {
        throw new Error(
          'Package stores electron-secret-helper.cjs inside app.asar, but neither @electron/asar nor asar is available to unpack it.'
        );
      }
    }

    const helperBuf = asarModule.extractFile(asarPath, 'electron-secret-helper.cjs');
    const tempHelperPath = path.join(tempRunDir, 'extracted-electron-secret-helper.cjs');
    fs.writeFileSync(tempHelperPath, helperBuf);
    return require(tempHelperPath);
  }

  throw new Error(
    `Cannot locate electron-secret-helper.cjs: neither ${unpackedHelper} nor ${asarPath} found.`
  );
}

/**
 * Runs the full packaged desktop runtime smoke test against an unpacked resources directory.
 * Supports injected options for thorough in-process testing.
 */
export async function runPackagedSmoke(resourcesDir, options = {}) {
  const startTime = Date.now();
  console.log('[smoke-desktop] Starting packaged desktop runtime smoke test...');

  if (!resourcesDir || typeof resourcesDir !== 'string' || resourcesDir.trim() === '') {
    throw new Error('Resources directory must be a non-empty string path.');
  }

  const resolvedResourcesDir = path.resolve(resourcesDir);
  console.log(`[smoke-desktop] Target resources directory: ${resolvedResourcesDir}`);

  if (process.platform !== 'win32' && !options.skipPlatformCheck) {
    throw new Error(
      `Packaged desktop smoke test targets Windows artifacts; current platform is ${process.platform}.`
    );
  }

  const validatePathsFn = options.validatePathsFn || validatePackagePaths;
  const validateNodeFn = options.validateNodeFn || validateBundledNodeVersion;
  const validateNativeFn = options.validateNativeFn || validatePackagedNativeDependencies;
  const scanPollutionFn = options.scanPollutionFn || scanForPayloadPollution;
  const loadSecretHelperFn = options.loadSecretHelperFn || loadPackagedSecretHelper;
  const getFreePortFn = options.getFreePortFn || getFreePort;
  const fetchHttpFn = options.fetchHttpFn || fetchHttp;
  const spawnFn = options.spawnFn || spawn;

  // 1. Filesystem presence
  const paths = validatePathsFn(resolvedResourcesDir);
  console.log(
    '[smoke-desktop] 1. Filesystem presence: verified (node.exe, server/index.js, dist/index.html).'
  );

  // 2. Bundled Node version
  const nvmrcPath =
    options.nvmrcPath || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.nvmrc');
  const nodeVersion = validateNodeFn(paths.nodeExe, nvmrcPath);
  console.log(`[smoke-desktop] 2. Bundled Node version: ${nodeVersion} (matches .nvmrc).`);

  // 3. Native ABI and package dependency resolution
  const nativeCheck = validateNativeFn(paths.nodeExe, resolvedResourcesDir);
  console.log(
    `[smoke-desktop] 3. Native ABI compatibility: better-sqlite3 loaded and queried in-memory successfully.`
  );
  console.log(`[smoke-desktop]    Resolved package: ${nativeCheck.resolvedPkg}`);
  console.log(`[smoke-desktop]    Native addon:    ${nativeCheck.nativeBinding || 'standard'}`);

  // 4. Payload pollution check
  const pollution = scanPollutionFn(resolvedResourcesDir);
  if (pollution.length > 0) {
    throw new Error(`Unexpected payload pollution detected: ${pollution.join(', ')}`);
  }
  console.log(
    '[smoke-desktop] 4. Payload pollution check: clean (no .env or database files in payload).'
  );

  // 5. Test directories and Q-88 secret helper
  const tempRunDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-packaged-smoke-run-'));
  const tempUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-packaged-smoke-user-'));
  const tempDbDir = path.join(tempUserData, 'data');
  fs.mkdirSync(tempDbDir, { recursive: true });

  let managedChild = null;
  let secretKey = '';
  let auditChainKey = '';
  let runSuccess = false;
  let smokeResult = null;
  let mainError = null;
  let finallyError = null;

  try {
    const helper = loadSecretHelperFn(resolvedResourcesDir, tempRunDir);
    secretKey = helper.getOrCreateDesktopJwtSecret(tempUserData);
    const isHex64 = typeof secretKey === 'string' && /^[0-9a-fA-F]{64}$/.test(secretKey);
    if (typeof helper.getOrCreateDesktopAuditChainKey !== 'function') {
      throw new Error('Helper is missing getOrCreateDesktopAuditChainKey.');
    }
    auditChainKey = helper.getOrCreateDesktopAuditChainKey(tempUserData);
    const isAuditHex64 =
      typeof auditChainKey === 'string' && /^[0-9a-fA-F]{64}$/.test(auditChainKey);
    console.log(
      `[smoke-desktop] 5. Packaged Q-88 secret helper: initialized (JWT 64-hex: ${isHex64}, AuditChain 64-hex: ${isAuditHex64}).`
    );
    if (!isHex64 || !isAuditHex64) {
      throw new Error('Helper generated an invalid secret key format.');
    }

    const testPort = await getFreePortFn();
    console.log(`[smoke-desktop]    Assigned test port: ${testPort}`);

    // 6. Launch packaged backend
    const minimalEnv = {
      PATH: process.env.PATH || '',
      SystemRoot: process.env.SystemRoot || '',
      TEMP: process.env.TEMP || '',
      TMP: process.env.TMP || '',
      NODE_ENV: 'production',
      JWT_SECRET: secretKey,
      AUDIT_CHAIN_KEY: auditChainKey,
      DATABASE_DIR: tempDbDir,
      PORT: String(testPort),
      HOST: '127.0.0.1',
    };

    const rawChild = spawnFn(paths.nodeExe, [paths.serverIndex], {
      cwd: tempRunDir,
      env: minimalEnv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    managedChild = new ManagedProcess(rawChild);

    // Promptly verify spawn did not error immediately
    if (managedChild.error) {
      throw new Error(`Backend process spawn error: ${managedChild.error.message}`);
    }

    // 7. Assert HTTP responses
    const healthUrl = `http://127.0.0.1:${testPort}/api/health`;

    // Wait for health check while monitoring for premature exit
    const healthRes = await (async () => {
      const deadline = Date.now() + 20000;
      while (Date.now() < deadline) {
        if (managedChild.closed || (managedChild.child && managedChild.child.exitCode !== null)) {
          const code = managedChild.exitCode !== null ? managedChild.exitCode : 'unknown';
          const sig = managedChild.signal !== null ? managedChild.signal : 'none';
          throw new Error(
            `Backend process exited prematurely with exitCode=${code}, signal=${sig} during health check stage.`
          );
        }
        try {
          const res = await fetchHttpFn(healthUrl, 1000);
          if (res.statusCode === 200) return res;
        } catch {
          // Retry until deadline
        }
        await new Promise(r => setTimeout(r, 200));
      }
      throw new Error(`Backend process failed to respond to /api/health within 20s.`);
    })();

    const healthJson = JSON.parse(healthRes.body.toString('utf8'));
    if (healthJson.status !== 'ok') {
      throw new Error(`GET /api/health JSON status is not 'ok': ${healthJson.status}`);
    }
    console.log(`[smoke-desktop] 7a. GET /api/health: HTTP 200 (status: ok).`);

    const rootUrl = `http://127.0.0.1:${testPort}/`;
    const rootRes = await fetchHttpFn(rootUrl, 10000);
    if (rootRes.statusCode !== 200) {
      throw new Error(`GET / returned HTTP ${rootRes.statusCode}`);
    }

    // Verify GET / matches the packaged dist/index.html byte-for-byte and has root mount
    validateAssetResponse('/', rootRes.headers['content-type'], rootRes.body, paths.distIndex);

    const rootHtml = rootRes.body.toString('utf8');
    if (!/<div[^>]*\bid=["']root["'][^>]*>/i.test(rootHtml)) {
      throw new Error('GET / HTML body does not contain <div id="root"> root mount element.');
    }
    console.log(
      `[smoke-desktop] 7b. GET /: HTTP 200 text/html (root mount element verified, matches dist/index.html).`
    );

    // Extract JS and CSS asset references from HTML
    const jsMatch = rootHtml.match(/<script[^>]*\bsrc=["'](\/?[^"']+\.js)["']/i);
    const cssMatch = rootHtml.match(/<link[^>]*\bhref=["'](\/?[^"']+\.css)["']/i);

    if (!jsMatch || !cssMatch) {
      throw new Error('Could not find both JS and CSS asset references in generated index.html');
    }

    const jsAssetPath = jsMatch[1].replace(/^\//, '');
    const cssAssetPath = cssMatch[1].replace(/^\//, '');

    const jsRes = await fetchHttpFn(`http://127.0.0.1:${testPort}/${jsAssetPath}`, 10000);
    if (jsRes.statusCode !== 200) {
      throw new Error(`GET /${jsAssetPath} returned HTTP ${jsRes.statusCode}`);
    }
    const distJsDiskPath = path.join(
      resolvedResourcesDir,
      'app.asar.unpacked',
      'dist',
      jsAssetPath
    );
    validateAssetResponse(jsAssetPath, jsRes.headers['content-type'], jsRes.body, distJsDiskPath);
    console.log(
      `[smoke-desktop] 7c. GET /${jsAssetPath}: HTTP 200 (matches disk payload, no SPA fallback).`
    );

    const cssRes = await fetchHttpFn(`http://127.0.0.1:${testPort}/${cssAssetPath}`, 10000);
    if (cssRes.statusCode !== 200) {
      throw new Error(`GET /${cssAssetPath} returned HTTP ${cssRes.statusCode}`);
    }
    const distCssDiskPath = path.join(
      resolvedResourcesDir,
      'app.asar.unpacked',
      'dist',
      cssAssetPath
    );
    validateAssetResponse(
      cssAssetPath,
      cssRes.headers['content-type'],
      cssRes.body,
      distCssDiskPath
    );
    console.log(
      `[smoke-desktop] 7d. GET /${cssAssetPath}: HTTP 200 (matches disk payload, no SPA fallback).`
    );

    // 8. IPC Shutdown
    const shutdownResult = await managedChild.shutdown(8000);
    assertShutdownResult(
      shutdownResult.exitCode,
      shutdownResult.signal,
      shutdownResult.forcedTermination
    );
    console.log(
      `[smoke-desktop] 8. IPC Shutdown: exitCode=${shutdownResult.exitCode}, signal=${shutdownResult.signal === null ? 'null' : shutdownResult.signal}, forcedTermination=${shutdownResult.forcedTermination}`
    );

    // 9. Key disclosure scan (only performed after streams are drained and closed)
    const jwtDisclosed = managedChild.allLogs.includes(secretKey);
    const auditDisclosed = Boolean(auditChainKey) && managedChild.allLogs.includes(auditChainKey);
    const keyDisclosed = jwtDisclosed || auditDisclosed;
    console.log(
      `[smoke-desktop] 9. Secret key memory disclosure scan: ${keyDisclosed ? 'FAIL (LEAK DETECTED)' : 'PASS (CLEAN)'}`
    );
    console.log(
      '   (Note: This check verifies that the generated 64-hex keys were not written to stdout/stderr; it is not a comprehensive security audit).'
    );

    if (keyDisclosed) {
      throw new Error(
        jwtDisclosed
          ? 'Security failure: generated JWT secret was disclosed in captured backend logs.'
          : 'Security failure: generated AUDIT_CHAIN_KEY was disclosed in captured backend logs.'
      );
    }

    runSuccess = true;

    smokeResult = {
      success: true,
      nodeVersion,
      nativeBinding: nativeCheck.nativeBinding,
      exitCode: shutdownResult.exitCode,
      signal: shutdownResult.signal,
      forcedTermination: shutdownResult.forcedTermination,
      keyDisclosed,
    };
  } catch (err) {
    mainError = err;
  } finally {
    // 10. Clean up only test-owned resources, safely awaiting process termination
    if (managedChild && !managedChild.closed) {
      try {
        if (managedChild.child && managedChild.child.exitCode !== null) {
          await managedChild.awaitClose(3000);
        } else {
          await managedChild.shutdown(3000);
        }
      } catch (closeErr) {
        console.warn(`[smoke-desktop] Warning awaiting process closure: ${closeErr.message}`);
      }
    }

    const isConfirmedClosed = managedChild ? managedChild.closed : true;
    if (!isConfirmedClosed) {
      console.error(
        `[smoke-desktop CRITICAL]: Process closure could not be confirmed! Preserving temporary directories:\n  - tempRunDir: ${tempRunDir}\n  - tempUserData: ${tempUserData}`
      );
      finallyError = new Error(
        `Process closure could not be confirmed within deadline. Preserved temporary directories to prevent deletion beneath live process.`
      );
    } else {
      let cleanupError = null;
      try {
        if (tempRunDir && fs.existsSync(tempRunDir)) {
          fs.rmSync(tempRunDir, { recursive: true, force: true });
        }
      } catch (e) {
        cleanupError = e;
        console.warn(`[smoke-desktop] Warning: failed to clean tempRunDir: ${e.message}`);
      }
      try {
        if (tempUserData && fs.existsSync(tempUserData)) {
          fs.rmSync(tempUserData, { recursive: true, force: true });
        }
      } catch (e) {
        if (!cleanupError) cleanupError = e;
        console.warn(`[smoke-desktop] Warning: failed to clean tempUserData: ${e.message}`);
      }

      if (cleanupError) {
        finallyError = new Error(
          `Smoke test temporary resource cleanup failed: ${cleanupError.message}`
        );
      } else if (runSuccess) {
        const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
        console.log(`[smoke-desktop] ALL PACKAGED DESKTOP SMOKE CHECKS PASSED in ${elapsedSec}s.`);
      }
    }
  }
  if (finallyError) {
    throw finallyError;
  }
  if (mainError) {
    throw mainError;
  }
  return smokeResult;
}

// CLI entry point
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg1 = process.argv[2];

  if (arg1 === '--validate-paths') {
    try {
      validatePackagePaths(process.argv[3]);
      process.stdout.write('OK\n');
      process.exit(0);
    } catch (err) {
      process.stderr.write(err.message + '\n');
      process.exit(1);
    }
  } else if (arg1 === '--validate-asset-response') {
    const [, , , urlPath, contentType, bodyText, expectedDisk] = process.argv;
    try {
      validateAssetResponse(
        urlPath,
        contentType,
        Buffer.from(bodyText || '', 'utf8'),
        expectedDisk || null
      );
      process.stdout.write('OK\n');
      process.exit(0);
    } catch (err) {
      process.stderr.write(err.message + '\n');
      process.exit(1);
    }
  } else if (arg1 === '--assert-shutdown') {
    const exitCode = parseInt(process.argv[3], 10);
    const signal = process.argv[4] === 'null' ? null : process.argv[4];
    const forced = process.argv[5] === 'true';
    try {
      assertShutdownResult(exitCode, signal, forced);
      process.stdout.write('OK\n');
      process.exit(0);
    } catch (err) {
      process.stderr.write(err.message + '\n');
      process.exit(1);
    }
  } else {
    let targetDir = arg1;
    if (!targetDir) {
      const defaultWinUnpacked = path.resolve('release', 'win-unpacked', 'resources');
      if (fs.existsSync(defaultWinUnpacked)) {
        targetDir = defaultWinUnpacked;
      }
    }

    if (!targetDir) {
      console.error(
        'Error: resources directory must be provided as argument or exist at release/win-unpacked/resources.'
      );
      process.exit(1);
    }

    runPackagedSmoke(targetDir)
      .then(() => {
        process.exit(0);
      })
      .catch(err => {
        console.error('\n[smoke-desktop FATAL ERROR]:', err.message);
        process.exit(1);
      });
  }
}
