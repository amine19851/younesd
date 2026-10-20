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
 * Validates existence of required packaged payload paths on the real filesystem.
 * Fails closed on any missing artifact.
 */
export function validatePackagePaths(resourcesDir) {
  if (!resourcesDir || typeof resourcesDir !== 'string') {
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
 * Does not fall back to system Node.
 */
export function validateBundledNodeVersion(bundledNodeExe, nvmrcPath) {
  if (!fs.existsSync(bundledNodeExe)) {
    throw new Error(`Bundled node executable not found at: ${bundledNodeExe}`);
  }

  let expectedVersion = '';
  if (nvmrcPath && fs.existsSync(nvmrcPath)) {
    expectedVersion = fs.readFileSync(nvmrcPath, 'utf8').trim();
  }

  let rawVersion;
  try {
    rawVersion = execFileSync(bundledNodeExe, ['-v'], {
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH || '',
        SystemRoot: process.env.SystemRoot || '',
      },
    }).trim();
  } catch (err) {
    throw new Error(`Failed to execute bundled node.exe: ${err.message}`);
  }

  if (expectedVersion) {
    const normalizedExpected = expectedVersion.startsWith('v')
      ? expectedVersion
      : `v${expectedVersion}`;
    if (rawVersion !== normalizedExpected) {
      throw new Error(
        `Bundled Node version mismatch: expected ${normalizedExpected}, got ${rawVersion}`
      );
    }
  }

  return rawVersion;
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
  return violations;
}

/**
 * Validates that packaged dependencies resolve strictly from within the package
 * and that better-sqlite3 loads and executes with the bundled Node ABI.
 */
export function validatePackagedNativeDependencies(bundledNodeExe, resourcesDir) {
  const serverDir = path.join(resourcesDir, 'app.asar.unpacked', 'server');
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
      env: {
        PATH: process.env.PATH || '',
        SystemRoot: process.env.SystemRoot || '',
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

  const resolvedPkgPath = path.resolve(parsed.resolvedPkg);
  const resolvedResourcesPath = path.resolve(resourcesDir);

  if (!resolvedPkgPath.startsWith(resolvedResourcesPath)) {
    throw new Error(
      `Packaged better-sqlite3 resolved outside package resources directory!\n  Resolved: ${resolvedPkgPath}\n  Package:  ${resolvedResourcesPath}`
    );
  }

  return parsed;
}

/**
 * Asserts that an asset HTTP response corresponds to a real disk file and is not the SPA fallback.
 */
export function validateAssetResponse(urlPath, contentType, bodyBuffer, expectedDiskPath) {
  if (contentType && contentType.includes('text/html')) {
    throw new Error(
      `Asset ${urlPath} returned Content-Type text/html (SPA fallback detected instead of actual asset).`
    );
  }

  const textPreview = bodyBuffer.subarray(0, 100).toString('utf8').trim().toLowerCase();
  if (textPreview.startsWith('<!doctype') || textPreview.startsWith('<html')) {
    throw new Error(`Asset ${urlPath} returned HTML markup instead of asset content.`);
  }

  if (expectedDiskPath) {
    if (!fs.existsSync(expectedDiskPath)) {
      throw new Error(`Expected asset file does not exist on disk: ${expectedDiskPath}`);
    }
    const diskContent = fs.readFileSync(expectedDiskPath);
    if (!diskContent.equals(bodyBuffer)) {
      throw new Error(`Asset ${urlPath} content does not match package file on disk.`);
    }
  }

  return true;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

function fetchHttp(url, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    function tryRequest() {
      const req = http.get(url, res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      });
      req.on('error', err => {
        if (Date.now() - start > timeoutMs) {
          return reject(new Error(`HTTP request to ${url} timed out: ${err.message}`));
        }
        setTimeout(tryRequest, 250);
      });
      req.setTimeout(5000, () => {
        req.destroy();
      });
    }
    tryRequest();
  });
}

function shutdownChildViaIPC(child, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    if (!child || child.exitCode !== null) {
      return resolve({
        exitCode: child ? child.exitCode : null,
        signal: child ? child.signalCode : null,
        forcedTermination: false,
      });
    }

    let forcedTermination = false;
    const timer = setTimeout(() => {
      if (child.exitCode === null) {
        forcedTermination = true;
        try {
          child.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    }, timeoutMs);

    child.once('exit', (code, signal) => {
      clearTimeout(timer);
      if (forcedTermination) {
        return reject(
          new Error(
            `Child process failed to exit gracefully within ${timeoutMs}ms and required forced termination.`
          )
        );
      }
      resolve({
        exitCode: code,
        signal,
        forcedTermination: false,
      });
    });

    try {
      if (child.connected) {
        child.send({ type: 'SHUTDOWN' });
      } else {
        forcedTermination = true;
        child.kill();
      }
    } catch {
      forcedTermination = true;
      child.kill();
    }
  });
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
 */
export async function runPackagedSmoke(resourcesDir, options = {}) {
  const startTime = Date.now();
  console.log('[smoke-desktop] Starting packaged desktop runtime smoke test...');
  console.log(`[smoke-desktop] Target resources directory: ${resourcesDir}`);

  if (process.platform !== 'win32') {
    throw new Error(
      `Packaged desktop smoke test targets Windows artifacts; current platform is ${process.platform}.`
    );
  }

  // 1. Filesystem presence
  const paths = validatePackagePaths(resourcesDir);
  console.log(
    '[smoke-desktop] 1. Filesystem presence: verified (node.exe, server/index.js, dist/index.html).'
  );

  // 2. Bundled Node version
  const rootNvmrc = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.nvmrc');
  const nodeVersion = validateBundledNodeVersion(paths.nodeExe, rootNvmrc);
  console.log(`[smoke-desktop] 2. Bundled Node version: ${nodeVersion} (matches .nvmrc).`);

  // 3. Native ABI and package dependency resolution
  const nativeCheck = validatePackagedNativeDependencies(paths.nodeExe, resourcesDir);
  console.log(
    `[smoke-desktop] 3. Native ABI compatibility: better-sqlite3 loaded and queried in-memory successfully.`
  );
  console.log(`[smoke-desktop]    Resolved package: ${nativeCheck.resolvedPkg}`);
  console.log(`[smoke-desktop]    Native addon:    ${nativeCheck.nativeBinding || 'standard'}`);

  // 4. Payload pollution check
  const pollution = scanForPayloadPollution(resourcesDir);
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

  let childProcess = null;
  let capturedLogs = '';
  let secretKey = '';

  try {
    const helper = loadPackagedSecretHelper(resourcesDir, tempRunDir);
    secretKey = helper.getOrCreateDesktopJwtSecret(tempUserData);
    const isHex64 = typeof secretKey === 'string' && /^[0-9a-fA-F]{64}$/.test(secretKey);
    console.log(
      `[smoke-desktop] 5. Packaged Q-88 secret helper: initialized (valid 64-hex key: ${isHex64}).`
    );
    if (!isHex64) throw new Error('Helper generated an invalid secret key format.');

    const testPort = await getFreePort();
    console.log(`[smoke-desktop]    Assigned test port: ${testPort}`);

    // 6. Launch packaged backend
    const minimalEnv = {
      PATH: process.env.PATH || '',
      SystemRoot: process.env.SystemRoot || '',
      TEMP: process.env.TEMP || '',
      TMP: process.env.TMP || '',
      NODE_ENV: 'production',
      JWT_SECRET: secretKey,
      DATABASE_DIR: tempDbDir,
      PORT: String(testPort),
      HOST: '127.0.0.1',
    };

    childProcess = spawn(paths.nodeExe, [paths.serverIndex], {
      cwd: tempRunDir,
      env: minimalEnv,
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });

    childProcess.stdout.on('data', d => {
      capturedLogs += d.toString();
    });
    childProcess.stderr.on('data', d => {
      capturedLogs += d.toString();
    });

    childProcess.on('error', err => {
      console.error('[smoke-desktop] Backend process spawn error:', err.message);
    });

    // 7. Assert HTTP responses
    const healthUrl = `http://127.0.0.1:${testPort}/api/health`;
    const healthRes = await fetchHttp(healthUrl, 20000);
    if (healthRes.statusCode !== 200) {
      throw new Error(`GET /api/health returned HTTP ${healthRes.statusCode}`);
    }
    const healthJson = JSON.parse(healthRes.body.toString('utf8'));
    if (healthJson.status !== 'ok') {
      throw new Error(`GET /api/health JSON status is not 'ok': ${healthJson.status}`);
    }
    console.log(`[smoke-desktop] 7a. GET /api/health: HTTP 200 (status: ok).`);

    const rootUrl = `http://127.0.0.1:${testPort}/`;
    const rootRes = await fetchHttp(rootUrl, 10000);
    if (rootRes.statusCode !== 200) {
      throw new Error(`GET / returned HTTP ${rootRes.statusCode}`);
    }
    const rootContentType = rootRes.headers['content-type'] || '';
    if (!rootContentType.includes('text/html')) {
      throw new Error(`GET / returned Content-Type ${rootContentType}, expected text/html`);
    }
    const rootHtml = rootRes.body.toString('utf8');
    if (!/<div[^>]*\bid=["']root["'][^>]*>/i.test(rootHtml)) {
      throw new Error('GET / HTML body does not contain <div id="root"> root mount element.');
    }
    console.log(`[smoke-desktop] 7b. GET /: HTTP 200 text/html (root mount element verified).`);

    // Extract JS and CSS asset references from HTML
    const jsMatch = rootHtml.match(/<script[^>]*\bsrc=["'](\/?[^"']+\.js)["']/i);
    const cssMatch = rootHtml.match(/<link[^>]*\bhref=["'](\/?[^"']+\.css)["']/i);

    if (!jsMatch || !cssMatch) {
      throw new Error('Could not find both JS and CSS asset references in generated index.html');
    }

    const jsAssetPath = jsMatch[1].replace(/^\//, '');
    const cssAssetPath = cssMatch[1].replace(/^\//, '');

    const jsRes = await fetchHttp(`http://127.0.0.1:${testPort}/${jsAssetPath}`, 10000);
    if (jsRes.statusCode !== 200) {
      throw new Error(`GET /${jsAssetPath} returned HTTP ${jsRes.statusCode}`);
    }
    const distJsDiskPath = path.join(resourcesDir, 'app.asar.unpacked', 'dist', jsAssetPath);
    validateAssetResponse(jsAssetPath, jsRes.headers['content-type'], jsRes.body, distJsDiskPath);
    console.log(
      `[smoke-desktop] 7c. GET /${jsAssetPath}: HTTP 200 (matches disk payload, no SPA fallback).`
    );

    const cssRes = await fetchHttp(`http://127.0.0.1:${testPort}/${cssAssetPath}`, 10000);
    if (cssRes.statusCode !== 200) {
      throw new Error(`GET /${cssAssetPath} returned HTTP ${cssRes.statusCode}`);
    }
    const distCssDiskPath = path.join(resourcesDir, 'app.asar.unpacked', 'dist', cssAssetPath);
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
    const shutdownResult = await shutdownChildViaIPC(childProcess, 8000);
    childProcess = null;
    assertShutdownResult(
      shutdownResult.exitCode,
      shutdownResult.signal,
      shutdownResult.forcedTermination
    );
    console.log(
      `[smoke-desktop] 8. IPC Shutdown: exitCode=${shutdownResult.exitCode}, signal=${shutdownResult.signal === null ? 'null' : shutdownResult.signal}, forcedTermination=${shutdownResult.forcedTermination}`
    );

    // 9. Key disclosure scan
    const keyDisclosed = capturedLogs.includes(secretKey);
    console.log(
      `[smoke-desktop] 9. Secret key memory disclosure scan: ${keyDisclosed ? 'FAIL (LEAK DETECTED)' : 'PASS (CLEAN)'}`
    );
    console.log(
      '   (Note: This check verifies that the generated 64-hex key was not written to stdout/stderr; it is not a comprehensive security audit).'
    );

    if (keyDisclosed) {
      throw new Error(
        'Security failure: generated JWT secret was disclosed in captured backend logs.'
      );
    }

    const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`[smoke-desktop] ALL PACKAGED DESKTOP SMOKE CHECKS PASSED in ${elapsedSec}s.`);

    return {
      success: true,
      nodeVersion,
      nativeBinding: nativeCheck.nativeBinding,
      exitCode: shutdownResult.exitCode,
      signal: shutdownResult.signal,
      forcedTermination: shutdownResult.forcedTermination,
      keyDisclosed,
    };
  } finally {
    if (childProcess) {
      try {
        childProcess.kill('SIGKILL');
      } catch {
        /* ignore */
      }
    }

    // 10. Clean up only test-owned resources
    try {
      fs.rmSync(tempRunDir, { recursive: true, force: true });
    } catch (e) {
      console.warn(`[smoke-desktop] Warning: failed to clean tempRunDir: ${e.message}`);
    }
    try {
      fs.rmSync(tempUserData, { recursive: true, force: true });
    } catch (e) {
      console.warn(`[smoke-desktop] Warning: failed to clean tempUserData: ${e.message}`);
    }
  }
}

// CLI entry point
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const arg1 = process.argv[2];

  // CLI test hooks for contract unit testing without in-process v8 coverage pollution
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
