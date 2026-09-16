const express = require('express');
const { requireRole } = require('../middleware/auth');
const { db, recordStockLedgerEntry } = require('../db');
const { logAudit } = require('../services/auditService');
const { normalizeSalePriceDinars, validatePricing } = require('../money');
const crypto = require('crypto');

const router = express.Router();

/**
 * Bulk import products
 */
router.post('/products', requireRole('admin'), (req, res) => {
  const { products } = req.body;
  if (!Array.isArray(products) || products.length === 0) {
    return res
      .status(400)
      .json({ error: 'Ù…ØµÙÙˆÙØ© Ø§Ù„Ù…Ù†ØªØ¬Ø§Øª ÙØ§Ø±ØºØ© Ø£Ùˆ ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
  }

  const result = db.transaction(prods => {
    let imported = 0;
    let skipped = 0;
    let errors = [];
    const createdProducts = [];

    const insertStmt = db.prepare(`
      INSERT INTO products (
        barcode, name, category,
        buyPrice, sellPrice,
        shopStock, minStock, idempotencyKey
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < prods.length; i++) {
      const p = prods[i];
      try {
        if (!p.name || !p.barcode || p.price === undefined) {
          skipped++;
          errors.push(`Ø§Ù„Ø³Ø·Ø± ${p.row || i + 1}: Ø¨ÙŠØ§Ù†Ø§Øª Ù…ÙÙ‚ÙˆØ¯Ø©`);
          continue;
        }

        // Ensure unique barcode
        const existing = db.prepare('SELECT id FROM products WHERE barcode = ?').get(p.barcode);
        if (existing) {
          skipped++;
          errors.push(
            `Ø§Ù„Ø³Ø·Ø± ${p.row || i + 1}: Ø§Ù„Ø¨Ø§Ø±ÙƒÙˆØ¯ ${p.barcode} Ù…ÙˆØ¬ÙˆØ¯ Ù…Ø³Ø¨Ù‚Ø§Ù‹`
          );
          continue;
        }

        const sellPrice = normalizeSalePriceDinars(Number(p.price) || 0);
        const buyPrice = Number(p.cost) || 0; // if cost provided
        const shopStock = Number(p.stock) || 0;
        const idempotencyKey = crypto.randomUUID();

        // Validate pricing
        const priceCheck = validatePricing(buyPrice, { sellPrice });
        if (!priceCheck.valid) {
          skipped++;
          errors.push(
            `Ø§Ù„Ø³Ø·Ø± ${p.row || i + 1}: Ø³Ø¹Ø± Ø§Ù„Ø¨ÙŠØ¹ Ø£Ù‚Ù„ Ù…Ù† Ø³Ø¹Ø± Ø§Ù„ØªÙƒÙ„ÙØ©`
          );
          continue;
        }

        const info = insertStmt.run(
          p.barcode,
          String(p.name).trim(),
          p.category || 'Ø¹Ø§Ù…',
          buyPrice,
          sellPrice,
          shopStock,
          10, // default minStock
          idempotencyKey
        );

        const newId = info.lastInsertRowid;

        // If there's initial stock, record ledger
        if (shopStock > 0) {
          recordStockLedgerEntry({
            productId: newId,
            type: 'INITIAL',
            qtyChanged: shopStock,
            balanceAfter: shopStock,
            reference: 'CSV_IMPORT',
            costPriceAtTime: buyPrice,
            notes: 'Ø±ØµÙŠØ¯ Ø§ÙØªØªØ§Ø­ÙŠ Ø¹Ø¨Ø± Ø§Ù„Ø§Ø³ØªÙŠØ±Ø§Ø¯',
            batchNo: null,
            expiryDate: null,
          });
        }

        createdProducts.push({ id: newId, name: p.name, barcode: p.barcode });
        imported++;
      } catch (err) {
        skipped++;
        errors.push(`Ø§Ù„Ø³Ø·Ø± ${p.row || i + 1}: ${err.message}`);
      }
    }

    logAudit('IMPORT_PRODUCTS', req.user?.id || 1, 'products', null, { imported, skipped });
    return { imported, skipped, errors, createdProducts };
  })(products);

  res.json({ success: true, ...result });
});

/**
 * Bulk import customers
 */
router.post('/customers', requireRole('admin', 'manager'), (req, res) => {
  const { customers } = req.body;
  if (!Array.isArray(customers) || customers.length === 0) {
    return res
      .status(400)
      .json({ error: 'Ù…ØµÙÙˆÙØ© Ø§Ù„Ø²Ø¨Ø§Ø¦Ù† ÙØ§Ø±ØºØ© Ø£Ùˆ ØºÙŠØ± ØµØ§Ù„Ø­Ø©' });
  }

  const result = db.transaction(custs => {
    let imported = 0;
    let skipped = 0;
    let errors = [];

    const insertStmt = db.prepare(`
      INSERT INTO customers (
        name, phone, address, maxCreditLimit, balance
      ) VALUES (?, ?, ?, ?, ?)
    `);

    for (let i = 0; i < custs.length; i++) {
      const c = custs[i];
      try {
        if (!c.name) {
          skipped++;
          errors.push(`Ø§Ù„Ø³Ø·Ø± ${c.row || i + 1}: Ø§Ù„Ø§Ø³Ù… Ù…ÙÙ‚ÙˆØ¯`);
          continue;
        }

        const phone = c.barcode || c.phone || ''; // in UI we mapped phone to barcode field for preview

        // Ensure unique phone if provided
        if (phone) {
          const existing = db.prepare('SELECT id FROM customers WHERE phone = ?').get(phone);
          if (existing) {
            skipped++;
            errors.push(
              `Ø§Ù„Ø³Ø·Ø± ${c.row || i + 1}: Ø§Ù„Ù‡Ø§ØªÙ ${phone} Ù…ÙˆØ¬ÙˆØ¯ Ù…Ø³Ø¨Ù‚Ø§Ù‹`
            );
            continue;
          }
        }

        insertStmt.run(
          String(c.name).trim(),
          phone,
          c.address || '',
          0, // maxCreditLimit
          0 // balance
        );

        imported++;
      } catch (err) {
        skipped++;
        errors.push(`Ø§Ù„Ø³Ø·Ø± ${c.row || i + 1}: ${err.message}`);
      }
    }

    logAudit('IMPORT_CUSTOMERS', req.user?.id || 1, 'customers', null, { imported, skipped });
    return { imported, skipped, errors };
  })(customers);

  res.json({ success: true, ...result });
});

module.exports = router;
