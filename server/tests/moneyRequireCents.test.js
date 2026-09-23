const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('Require Cents Guard', () => {
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-require-cents-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = '12345678901234567890123456789012';
      const path = require('path');
      const { db } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      const { createSale } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'services', 'posService.js'));
      
      try {
        ${scriptBody}
      } catch (e) {
        console.log(JSON.stringify({ error: e.message }));
      }
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    return JSON.parse(lastLine);
  }

  test('createSale throws error when product is missing buyPriceCents', () => {
    const result = runInFreshDb(`
      db.prepare("INSERT INTO products (name, barcode, buyPrice, sellPrice) VALUES (?, ?, ?, ?)").run('منتج تجريبي', '12345', 10.50, 15.00);
      db.prepare("UPDATE products SET buyPriceCents = NULL").run();
      const product = db.prepare("SELECT * FROM products LIMIT 1").get();
      
      const payload = {
        cart: [
          { id: product.id, barcode: '12345', qty: 1 }
        ],
        amountPaid: 15,
        idempotencyKey: 'test-sale-1',
        paymentMethod: 'cash'
      };
      
      const ctx = {
        db,
        req: { ip: '127.0.0.1' },
        io: { emit: () => {} },
        broadcastLiveTicker: () => {}
      };
      
      createSale(payload, ctx);
      console.log(JSON.stringify({ success: true }));
    `);

    expect(result.error).toBeDefined();
    expect(result.error).toMatch(/القيمة المالية buyPriceCents مفقودة لـ منتج منتج تجريبي/);
    expect(result.error).toMatch(/تحقق من ترحيل البيانات قبل البيع/);
  });
});
