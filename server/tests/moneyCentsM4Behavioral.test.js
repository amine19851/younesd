const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

describe('M4 behavioral tests: cents columns preferred over legacy REAL', () => {
  /**
   * Helper: spawns a child process with a fresh temp DB,
   * runs the given script body, and returns parsed JSON from its last stdout line.
   */
  function runInFreshDb(scriptBody) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-m4-'));
    const fullScript = `
      process.env.DATABASE_DIR = ${JSON.stringify(tempDir)};
      process.env.JWT_SECRET = '12345678901234567890123456789012';
      const path = require('path');
      const { db } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      const { readMoneyCents, fromCents, toCents, mulCents } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'money.js'));
      ${scriptBody}
    `;
    const output = execFileSync(process.execPath, ['-e', fullScript], {
      cwd: process.cwd(),
      encoding: 'utf8',
    });
    const lastLine = output.trim().split('\n').at(-1);
    return JSON.parse(lastLine);
  }

  test('readMoneyCents prefers buyPriceCents over buyPrice when they disagree', () => {
    const result = runInFreshDb(`
      // Insert product with normal prices
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice)
        VALUES (?, ?, ?)
      \`).run('Test Product', 10.50, 20.00);

      // Manually set buyPriceCents to a DIFFERENT value (1234 cents = $12.34)
      // while buyPrice remains 10.50 (trigger would normally set it to 1050)
      db.prepare('UPDATE products SET buyPriceCents = ? WHERE name = ?')
        .run(1234, 'Test Product');

      const product = db.prepare('SELECT * FROM products WHERE name = ?')
        .get('Test Product');

      const centsResult = readMoneyCents(product, 'buyPriceCents', 'buyPrice');
      console.log(JSON.stringify({
        buyPrice: product.buyPrice,
        buyPriceCents: product.buyPriceCents,
        readResult: centsResult,
        asDecimal: fromCents(centsResult)
      }));
    `);

    // The cents column should be preferred even though it disagrees with REAL
    expect(result.buyPriceCents).toBe(1234);
    expect(result.readResult).toBe(1234);
    expect(result.asDecimal).toBe(12.34);
  });

  test('readMoneyCents prefers debitCents/creditCents over debit/credit when they disagree', () => {
    const result = runInFreshDb(`
      // Insert a document for the ledger entry to reference
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-M4-TEST2', 'sale', '2026-07-06 10:00', 100, 'posted', '{}', '{}');

      db.prepare(\`
        INSERT INTO ledger (id, date, account, debit, credit, description, documentRef)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('LED-M4-TEST2', '2026-07-06 10:00', 'Cash', 50, 0, 'test', 'DOC-M4-TEST2');

      // Manually override cents to a DIFFERENT value
      db.prepare('UPDATE ledger SET debitCents = ?, creditCents = ? WHERE id = ?')
        .run(7777, 3333, 'LED-M4-TEST2');

      const row = db.prepare('SELECT * FROM ledger WHERE id = ?').get('LED-M4-TEST2');

      const debitResult = readMoneyCents(row, 'debitCents', 'debit');
      const creditResult = readMoneyCents(row, 'creditCents', 'credit');

      console.log(JSON.stringify({
        debit: row.debit,
        debitCents: row.debitCents,
        debitReadResult: debitResult,
        credit: row.credit,
        creditCents: row.creditCents,
        creditReadResult: creditResult
      }));
    `);

    // Cents should be preferred
    expect(result.debitReadResult).toBe(7777);
    expect(result.creditReadResult).toBe(3333);
    expect(result.debitCents).toBe(7777);
    expect(result.creditCents).toBe(3333);
  });

  test('readMoneyCents prefers amountCents over amount when they disagree', () => {
    const result = runInFreshDb(`
      db.prepare(\`
        INSERT INTO documents (id, type, date, amount, status, details, metadata)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      \`).run('DOC-M4-AMT', 'sale', '2026-07-06 10:00', 100, 'posted', '{}', '{}');

      // Override amountCents to disagree
      db.prepare('UPDATE documents SET amountCents = ? WHERE id = ?')
        .run(5555, 'DOC-M4-AMT');

      const row = db.prepare('SELECT * FROM documents WHERE id = ?').get('DOC-M4-AMT');

      const amountResult = readMoneyCents(row, 'amountCents', 'amount');
      console.log(JSON.stringify({
        amount: row.amount,
        amountCents: row.amountCents,
        readResult: amountResult,
        asDecimal: fromCents(amountResult)
      }));
    `);

    expect(result.amountCents).toBe(5555);
    expect(result.readResult).toBe(5555);
    expect(result.asDecimal).toBe(55.55);
  });

  test('readMoneyCents prefers valuationRateCents over valuation_rate when they disagree', () => {
    const result = runInFreshDb(`
      // Insert a product for the stock ledger entry
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice) VALUES (?, ?, ?)
      \`).run('SL Test Product', 10.00, 20.00);
      const productId = db.prepare('SELECT id FROM products WHERE name = ?')
        .get('SL Test Product').id;

      // Insert stock ledger entry via the function (writes valuation_rate as REAL)
      const { recordStockLedgerEntry } = require(path.join((process.cwd().endsWith('server') ? process.cwd() : require('path').join(process.cwd(), 'server')), 'db.js'));
      db.transaction(() => {
        recordStockLedgerEntry(db, {
          productId,
          location: 'shop',
          qtyChange: 5,
          valuationRate: 10.00,
          voucherType: 'Purchase Receipt',
          voucherRef: 'DOC-SL-M4',
        });
      })();

      // Override valuationRateCents to disagree
      const slRow = db.prepare('SELECT id FROM stock_ledger WHERE voucher_ref = ?')
        .get('DOC-SL-M4');
      db.prepare('UPDATE stock_ledger SET valuationRateCents = ? WHERE id = ?')
        .run(4321, slRow.id);

      const row = db.prepare('SELECT * FROM stock_ledger WHERE id = ?').get(slRow.id);

      const rateResult = readMoneyCents(row, 'valuationRateCents', 'valuation_rate');
      console.log(JSON.stringify({
        valuation_rate: row.valuation_rate,
        valuationRateCents: row.valuationRateCents,
        readResult: rateResult,
        asDecimal: fromCents(rateResult)
      }));
    `);

    expect(result.valuationRateCents).toBe(4321);
    expect(result.readResult).toBe(4321);
    expect(result.asDecimal).toBe(43.21);
  });

  test('readMoneyCents falls back to legacy REAL when cents column is NULL', () => {
    const result = runInFreshDb(`
      db.prepare(\`
        INSERT INTO products (name, buyPrice, sellPrice) VALUES (?, ?, ?)
      \`).run('Fallback Product', 15.75, 30.00);

      const product = db.prepare('SELECT * FROM products WHERE name = ?')
        .get('Fallback Product');
      
      // Force cents to NULL in memory instead of DB
      product.buyPriceCents = null;

      const centsResult = readMoneyCents(product, 'buyPriceCents', 'buyPrice');
      console.log(JSON.stringify({
        buyPrice: product.buyPrice,
        buyPriceCents: product.buyPriceCents,
        readResult: centsResult,
        asDecimal: fromCents(centsResult)
      }));
    `);

    expect(result.buyPriceCents).toBeNull();
    expect(result.readResult).toBe(1575); // fallback: toCents(15.75)
    expect(result.asDecimal).toBe(15.75);
  });

  test('qty_change has no qtyChangeCents column', () => {
    const result = runInFreshDb(`
      const columns = db.prepare('PRAGMA table_info(stock_ledger)').all().map(c => c.name);
      console.log(JSON.stringify({
        hasQtyChangeCents: columns.includes('qtyChangeCents'),
        hasValuationRateCents: columns.includes('valuationRateCents'),
        hasQtyChange: columns.includes('qty_change')
      }));
    `);

    expect(result.hasQtyChangeCents).toBe(false);
    expect(result.hasValuationRateCents).toBe(true);
    expect(result.hasQtyChange).toBe(true);
  });

  test('M2 triggers still exist and are active', () => {
    const result = runInFreshDb(`
      const triggers = db.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'trg_money_cents_%' ORDER BY name"
      ).all().map(r => r.name);
      console.log(JSON.stringify({ triggerCount: triggers.length, hasTriggers: triggers.length > 0 }));
    `);

    expect(result.hasTriggers).toBe(true);
    expect(result.triggerCount).toBeGreaterThanOrEqual(30);
  });
});
