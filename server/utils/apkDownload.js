const fs = require('fs');
const path = require('path');

function resolveDownloadableApkPath() {
  const candidates = [
    path.join(__dirname, '..', '..', 'public', 'app.apk'),
    path.join(__dirname, '..', '..', 'release', 'YounesPOS.apk'),
  ];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath.trim()) {
    candidates.push(
      path.join(process.resourcesPath, 'YounesPOS.apk'),
      path.join(process.resourcesPath, 'app.apk')
    );
  }
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch {
      // ignore unreadable path
    }
  }
  return null;
}

module.exports = { resolveDownloadableApkPath };
