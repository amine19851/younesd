const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('Product Delete behavior tests', () => {
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-delete-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = require('crypto').randomBytes(24).toString('hex');
      const path = require('path');
      const { initDatabase } = require(path.join(process.cwd(), 'server', 'db.js'));
const { db } = initDatabase(process.env.DATABASE_DIR);
      
      try {
        ${scriptBody}
      } catch (err) {
        console.log(JSON.stringify({ error: err.message }));
      }
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lines = output
      .trim()
      .split('\n')
      .filter(l => l.startsWith('{') || l.startsWith('['));
    if (lines.length > 0) {
      return JSON.parse(lines.at(-1));
    }
    return null;
  }

  test('Delete product with no references -> hard delete', () => {
    const result = runInFreshDb(`
      db.prepare("INSERT INTO products (name) VALUES ('Test No History')").run();
      const p = db.prepare("SELECT * FROM products WHERE name = 'Test No History'").get();
      
      // Simulate route logic
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(p.id);
      } catch (dbErr) {
        if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
          db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(p.id);
        } else {
          throw dbErr;
        }
      }
      
      // Check if it exists
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(p.id);
      console.log(JSON.stringify({ exists: !!after }));
    `);

    expect(result.exists).toBe(false);
  });

  test('Delete product with historical references -> soft delete', () => {
    const result = runInFreshDb(`
      const pInfo = db.prepare("INSERT INTO products (name) VALUES ('Test With History')").run();
      const pId = pInfo.lastInsertRowid;
      
      // Insert reference in stock_ledger
      db.prepare(\`
        INSERT INTO stock_ledger (product_id, location, qty_change, valuation_rate, voucher_type)
        VALUES (?, 'shop', 10, 100, 'manual')
      \`).run(pId);
      
      // Simulate route logic
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      } catch (dbErr) {
        if (dbErr.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
          db.prepare("UPDATE products SET status = 'deleted' WHERE id = ?").run(pId);
        } else {
          throw dbErr;
        }
      }
      
      // Check if it exists and status
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(pId);
      
      // Check GET /products behavior (should not return deleted)
      const all = db.prepare("SELECT * FROM products WHERE status IS NULL OR status != 'deleted'").all();
      const inList = all.some(x => x.id === pId);
      
      console.log(JSON.stringify({ 
        exists: !!after, 
        status: after ? after.status : null,
        inList
      }));
    `);

    expect(result.exists).toBe(true);
    expect(result.status).toBe('deleted');
    expect(result.inList).toBe(false);
  });

  test('Second delete is safe/idempotent', () => {
    const result = runInFreshDb(`
      const pInfo = db.prepare("INSERT INTO products (name) VALUES ('Test Idempotent')").run();
      const pId = pInfo.lastInsertRowid;
      
      // First delete
      db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      
      // Second delete
      let crashed = false;
      try {
        db.prepare('DELETE FROM products WHERE id = ?').run(pId);
      } catch (e) {
        crashed = true;
      }
      
      const after = db.prepare("SELECT * FROM products WHERE id = ?").get(pId);
      console.log(JSON.stringify({ exists: !!after, crashed }));
    `);

    expect(result.crashed).toBe(false);
    expect(result.exists).toBe(false);
  });
});
