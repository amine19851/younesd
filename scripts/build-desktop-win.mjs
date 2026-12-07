#!/usr/bin/env node

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build, Platform } from 'electron-builder';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * Collects top-level package names inside `server/node_modules/` that are
 * strictly marked `dev: true` in `server/package-lock.json` (plus declared
 * `devDependencies` not required at runtime), so desktop packaging excludes
 * vitest/supertest/rolldown bloat even when built from a developer workspace.
 */
export function collectServerDevPackages(
  lockfilePath = path.join(rootDir, 'server', 'package-lock.json'),
  serverPkgPath = path.join(rootDir, 'server', 'package.json')
) {
  const prodPackages = new Set();
  const devPackages = new Set();

  if (fs.existsSync(lockfilePath)) {
    const lock = JSON.parse(fs.readFileSync(lockfilePath, 'utf8'));
    for (const [pkgPath, meta] of Object.entries(lock.packages || {})) {
      if (!pkgPath.startsWith('node_modules/')) continue;
      const pkgName = pkgPath.slice('node_modules/'.length);
      if (!pkgName || pkgName.includes('node_modules/')) continue;
      if (meta && meta.dev === true) {
        devPackages.add(pkgName);
      } else {
        prodPackages.add(pkgName);
      }
    }
  }

  if (fs.existsSync(serverPkgPath)) {
    const serverPkg = JSON.parse(fs.readFileSync(serverPkgPath, 'utf8'));
    for (const dep of Object.keys(serverPkg.devDependencies || {})) {
      if (!prodPackages.has(dep)) {
        devPackages.add(dep);
      }
    }
  }

  // Never exclude anything explicitly reachable as a production dependency
  for (const p of prodPackages) {
    devPackages.delete(p);
  }

  return Array.from(devPackages).sort();
}

export function extractFilesEntriesFromBuilderYml(ymlContent) {
  const filesMatch = String(ymlContent || '').match(/(?:^|\n)files:\s*\n((?:[ \t]+-[^\n]*\n?)+)/);
  if (!filesMatch) {
    throw new Error('Missing files section in electron-builder configuration.');
  }
  return filesMatch[1]
    .split('\n')
    .map(line =>
      line
        .replace(/^[ \t]*-[ \t]*['"]?/, '')
        .replace(/['"]?\s*$/, '')
        .trim()
    )
    .filter(Boolean);
}

export function createProdFilesList(ymlContent, devPackages) {
  const baseFiles = extractFilesEntriesFromBuilderYml(ymlContent);
  const devExcludes = devPackages.map(pkg => `!server/node_modules/${pkg}/**`);
  const merged = [...baseFiles];
  for (const pattern of devExcludes) {
    if (!merged.includes(pattern)) {
      merged.push(pattern);
    }
  }
  return merged;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  const ymlPath = path.join(rootDir, 'electron-builder.yml');
  const ymlContent = fs.readFileSync(ymlPath, 'utf8');
  const devPackages = collectServerDevPackages();
  const filesList = createProdFilesList(ymlContent, devPackages);

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-eb-prod-'));
  const tempConfigPath = path.join(tempDir, 'electron-builder.prod.json');

  const configObj = {
    extends: ymlPath,
    files: filesList,
  };
  fs.writeFileSync(tempConfigPath, JSON.stringify(configObj, null, 2), 'utf8');

  console.log(
    `[build-desktop-win] Excluding ${devPackages.length} server dev package(s) from packaged installer.`
  );

  try {
    await build({
      targets: Platform.WINDOWS.createTarget(),
      publish: 'never',
      config: tempConfigPath,
    });
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch {
      /* ignore temp cleanup errors */
    }
  }
}
