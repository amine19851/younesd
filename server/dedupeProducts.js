const Database = require('better-sqlite3');
const path = require('path');

const dbPath = path.join(__dirname, 'database.sqlite');
const db = new Database(dbPath);

console.log('Starting product deduplication...');

try {
  db.transaction(() => {
    // 1. Find duplicated product names
    const duplicates = db
      .prepare(
        `
      SELECT name, COUNT(*) AS cnt, GROUP_CONCAT(id) AS ids
      FROM products 
      GROUP BY name 
      HAVING cnt > 1
    `
      )
      .all();

    let mergedCount = 0;
    let deletedCount = 0;

    for (const dup of duplicates) {
      const ids = dup.ids
        .split(',')
        .map(Number)
        .sort((a, b) => a - b);
      const masterId = ids[0];
      const dupIds = ids.slice(1);

      console.log(
        `Processing duplicate: ${dup.name}. Master ID: ${masterId}, Duplicate IDs: ${dupIds.join(', ')}`
      );

      // Sum stock from duplicates and add to master
      let totalShopStock = 0;
      let totalWarehouseStock = 0;

      const dupProducts = db
        .prepare(`SELECT shopStock, warehouseStock FROM products WHERE id IN (${dupIds.join(',')})`)
        .all();
      for (const p of dupProducts) {
        totalShopStock += p.shopStock || 0;
        totalWarehouseStock += p.warehouseStock || 0;
      }

      // Update master product
      db.prepare(
        `
        UPDATE products 
        SET shopStock = shopStock + ?, 
            warehouseStock = warehouseStock + ?
        WHERE id = ?
      `
      ).run(totalShopStock, totalWarehouseStock, masterId);

      // Re-link inventory_adjustments
      db.prepare(
        `
        UPDATE inventory_adjustments 
        SET productId = ? 
        WHERE productId IN (${dupIds.join(',')})
      `
      ).run(masterId);

      // Re-link stock_ledger
      db.prepare(
        `
        UPDATE stock_ledger 
        SET product_id = ? 
        WHERE product_id IN (${dupIds.join(',')})
      `
      ).run(masterId);

      // Delete duplicates
      db.prepare(
        `
        DELETE FROM products 
        WHERE id IN (${dupIds.join(',')})
      `
      ).run();

      mergedCount++;
      deletedCount += dupIds.length;
    }

    console.log(
      `✅ Deduplication complete! Merged ${mergedCount} product groups, deleted ${deletedCount} duplicate rows.`
    );
  })();
} catch (error) {
  console.error('❌ Error during deduplication:', error);
}

// Add UNIQUE INDEX for non-empty barcodes
try {
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_products_unique_barcode 
    ON products(barcode) 
    WHERE barcode IS NOT NULL AND barcode != '';
  `);
  console.log('✅ Created unique index on barcode (excluding empty strings).');
} catch (error) {
  console.error('❌ Error creating unique index:', error);
}
