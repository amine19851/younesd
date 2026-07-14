const fs = require('fs');
const path = require('path');
const dir = 'server/tests';
const files = [
  'moneyCentsM4Behavioral.test.js',
  'moneyCentsM5JSON.test.js',
  'moneyCentsSchema.test.js',
  'moneyCentsTriggers.test.js',
  'productDelete.test.js',
  'supermarketSalePrice.test.js',
];
for (const file of files) {
  const p = path.join(dir, file);
  if (!fs.existsSync(p)) continue;
  let c = fs.readFileSync(p, 'utf8');

  // Clean up any literal backslashes from python's mistake
  c = c.replace(/\\'server\\'/g, "'server'");
  c = c.replace(/\\'db\.js\\'/g, "'db.js'");

  // Fix the require back to initDatabase
  c = c.replace(
    /const {[^}]+} = require\(path\.join\(process\.cwd\(\), 'server', 'db\.js'\)\);/g,
    match => {
      if (match.includes('initDatabase')) return match;
      const vars = match.substring(match.indexOf('{'), match.indexOf('}') + 1);
      return `const { initDatabase } = require(path.join(process.cwd(), 'server', 'db.js'));\nconst ${vars} = initDatabase(process.env.DATABASE_DIR);`;
    }
  );

  fs.writeFileSync(p, c, 'utf8');
}
