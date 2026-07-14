const fs = require('fs');
const { execSync } = require('child_process');

const files = execSync('dir /s /b src\\modules\\*.test.ts')
  .toString()
  .split('\r\n')
  .filter(Boolean);

for (const p of files) {
  if (!fs.existsSync(p)) continue;
  let c = fs.readFileSync(p, 'utf8');

  if (!c.includes('import serverModule')) continue;

  // Replace import
  c = c.replace(
    /\/\/\s*@ts-expect-error.*?\r?\nimport serverModule from '([^']+)\/server\/index\.js';\r?\nconst \{ app, db \} = serverModule;/s,
    "import { createTestApp } from '$1/server/testUtils/createTestApp.js';"
  );
  // Also match if no ts-expect-error
  c = c.replace(
    /import serverModule from '([^']+)\/server\/index\.js';\r?\nconst \{ app, db \} = serverModule;/s,
    "import { createTestApp } from '$1/server/testUtils/createTestApp.js';"
  );

  // Add app, db, cleanup to describe block
  // Find describe('...', () => {
  c = c.replace(
    /(describe\([^,]+,\s*\(\)\s*=>\s*\{)/,
    '$1\n  let app: any, db: any, cleanup: any;'
  );

  // Update beforeAll
  c = c.replace(
    /beforeAll\(async\s*\(\)\s*=>\s*\{\r?\n\s*await new Promise<void>\(resolve => \{/s,
    'beforeAll(async () => {\n    const testApp = createTestApp();\n    app = testApp.app;\n    db = testApp.db;\n    cleanup = testApp.cleanup;\n    await new Promise<void>(resolve => {'
  );

  // Update afterAll
  c = c.replace(
    /afterAll\(async\s*\(\)\s*=>\s*\{\r?\n\s*await new Promise<void>\(resolve => \{\r?\n\s*testServer\.close\(\(\) => resolve\(\)\);\r?\n\s*\}\);\r?\n\s*\}\);/s,
    "afterAll(async () => {\n    if (cleanup) cleanup();\n    await new Promise<void>(resolve => {\n      if (typeof testServer !== 'undefined' && testServer) testServer.close(() => resolve());\n      else resolve();\n    });\n  });"
  );

  fs.writeFileSync(p, c, 'utf8');
}
