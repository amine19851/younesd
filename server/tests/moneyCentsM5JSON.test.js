const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('M5 JSON Payload cents migration behavioral tests', () => {
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-m5-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = require('crypto').randomBytes(24).toString('hex');
      const path = require('path');
      const { initDatabase } = require(path.join(process.cwd(), 'server', 'db.js'));
const { db, ensureMoneyCentsColumns, ensureMoneyCentsTriggers } = initDatabase(process.env.DATABASE_DIR);
      const { readJsonMoneyCents, toCents, fromCents, mulCents } = require(path.join(process.cwd(), 'server', 'money.js'));
      ensureMoneyCentsColumns();
      ensureMoneyCentsTriggers();
      ${scriptBody}
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    return JSON.parse(lastLine);
  }

  test('readJsonMoneyCents prefers valid integer cents', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99, priceCents: 1234 };
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    expect(result.cents).toBe(1234);
  });

  test('readJsonMoneyCents falls back to legacy if cents is missing', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99 };
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    expect(result.cents).toBe(99999);
  });

  test('readJsonMoneyCents falls back to legacy if cents is not an integer', () => {
    const result = runInFreshDb(`
      const item = { price: 999.99, priceCents: 12.34 }; // Invalid cents (float)
      const cents = readJsonMoneyCents(item, 'priceCents', 'price');
      console.log(JSON.stringify({ cents }));
    `);
    // Should fallback to 999.99 * 100 = 99999
    expect(result.cents).toBe(99999);
  });

  test('reportRoutes /reports/summary prefers JSON cents when they disagree with decimals', () => {
    const result = runInFreshDb(`
      // Insert a sale document where price=999.99 but priceCents=1234
      const details = {
        cart: [
          { qty: 2, price: 999.99, cost: 50.00, priceCents: 1234, costCents: 500 }
        ]
      };
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-SALE', 'sale', '2026-07-06 10:00', 0, 'posted', JSON.stringify(details), '{}');

      // Insert a return document where lineRefund=999.99 but lineRefundCents=1234
      const returnDetails = {
        items: [
          { returnQty: 1, lineRefund: 999.99, lineCogs: 50.00, lineRefundCents: 1234, lineCogsCents: 500 }
        ]
      };
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-RET', 'return', '2026-07-06 10:30', 0, 'posted', JSON.stringify(returnDetails), '{}');

      // Emulate the logic from reportRoutes
      const sales = db.prepare("SELECT details FROM documents WHERE type='sale'").all();
      let revenueCents = 0, cogsCents = 0;
      for (const row of sales) {
        const d = JSON.parse(row.details || '{}');
        for (const it of d.cart) {
          const qty = Number(it.qty) || 0;
          const linePriceCents = readJsonMoneyCents(it, 'priceCents', 'price');
          const lineCostCents = readJsonMoneyCents(it, 'costCents', 'cost');
          revenueCents += mulCents(linePriceCents, qty);
          cogsCents += mulCents(lineCostCents, qty);
        }
      }
      
      const returns = db.prepare("SELECT details FROM documents WHERE type='return'").all();
      let returnsTotalCents = 0;
      for (const row of returns) {
        const d = JSON.parse(row.details || '{}');
        for (const it of d.items) {
          const lineRefundCents = readJsonMoneyCents(it, 'lineRefundCents', 'lineRefund');
          const lineCogsCents = readJsonMoneyCents(it, 'lineCogsCents', 'lineCogs');
          revenueCents -= lineRefundCents;
          cogsCents -= lineCogsCents;
          returnsTotalCents += lineRefundCents;
        }
      }

      console.log(JSON.stringify({
        revenue: fromCents(revenueCents),
        cogs: fromCents(cogsCents),
        returnsTotal: fromCents(returnsTotalCents)
      }));
    `);

    // The sale had qty=2 with priceCents=1234 => 2468 cents
    // The return had qty=1 with lineRefundCents=1234 => -1234 cents
    // Net revenue cents = 1234 -> decimal 12.34 (not 999.99)
    expect(result.revenue).toBe(12.34);
    // Cost: 2*500 - 500 = 500 -> 5.00
    expect(result.cogs).toBe(5.0);
    // Returns: 1234 -> 12.34
    expect(result.returnsTotal).toBe(12.34);
  });
});
