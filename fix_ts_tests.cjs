const fs = require('fs');
const { execSync } = require('child_process');

const files = execSync('dir /s /b src\\modules\\*.test.ts')
  .toString()
  .split('\r\n')
  .filter(Boolean);
files.push('server/__tests__/backup.test.js'); // and the backup test

for (const p of files) {
  if (!fs.existsSync(p)) continue;
  let c = fs.readFileSync(p, 'utf8');

  // replace "});\r\n  });\r\n\r\n  it(" with "});\r\n\r\n  it("
  c = c.replace(/  \}\);(?:\r?\n)  \}\);(?:\r?\n)(?:\r?\n)  it\(/g, '  });\n\n  it(');
  c = c.replace(/  \}\);(?:\r?\n)  \}\);(?:\r?\n)(?:\r?\n)  test\(/g, '  });\n\n  test(');

  fs.writeFileSync(p, c, 'utf8');
}
