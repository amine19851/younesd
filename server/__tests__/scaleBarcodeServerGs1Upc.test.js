import { describe, it, expect, beforeEach, afterEach } from 'vitest';

const { db } = require('../db');
const {
  parseGs1Barcode,
  parseScaleBarcodeWithDb,
  resolveScannedProductWithDb,
} = require('../utils/scaleBarcode');

describe('Server scaleBarcode.js — GS1-128, UPC-A <-> EAN-13, and scalePriceDivisor', () => {
  const createdBarcodes = ['012345678905', '0098765432109', '6137000111222', '456'];

  function cleanup() {
    for (const bc of createdBarcodes) {
      db.prepare('DELETE FROM products WHERE barcode = ?').run(bc);
    }
    db.prepare(
      "DELETE FROM settings WHERE key IN ('scalePriceDivisor', 'scalePricePrefixes')"
    ).run();
  }

  beforeEach(cleanup);
  afterEach(cleanup);

  it('parses parenthesized and raw AIM/FNC1 GS1-128 barcodes including DD=00, AI 11, AI 3103, and AI 37', () => {
    expect(parseGs1Barcode('short')).toBeNull();
    expect(parseGs1Barcode('(01)06137000111222(17)270600(10)LOT-A(3103)001250')).toEqual({
      gtin14: '06137000111222',
      normalizedBarcode: '6137000111222',
      expiryDate: '2027-06-30',
      batchNumber: 'LOT-A',
      qty: 1.25,
    });

    const gs = String.fromCharCode(29);
    expect(parseGs1Barcode(`]C10106137000111222112601011727020010B99${gs}3706`)).toEqual({
      gtin14: '06137000111222',
      normalizedBarcode: '6137000111222',
      expiryDate: '2027-02-28',
      batchNumber: 'B99',
      qty: 6,
    });
  });

  it('resolves UPC-A (12) <-> EAN-13 (0+12) symmetrically across primary, packTiers, additionalBarcodes, wholesale, and GS1-128', () => {
    db.prepare(
      `INSERT INTO products (name, barcode, wholesaleBarcode, unitsPerPack, buyPrice, sellPrice, wholesalePrice, shopStock, warehouseStock, metadata)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      'منتج UPC-A',
      '012345678905',
      '0055555555555',
      12,
      100,
      150,
      130,
      20,
      0,
      JSON.stringify({
        additionalBarcodes: ['0044444444444'],
        packTiers: [{ barcode: '0033333333333', label: 'ربطة 6', units: 6, unitPrice: 140 }],
      })
    );

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run('منتج EAN-13 مع صفر بادئ', '0098765432109', 80, 110, 10, 0);

    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, shopStock, warehouseStock)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run('منتج GS1', '6137000111222', 200, 260, 15, 0);

    // 13-digit 0+UPC-A matches 12-digit stored primary barcode
    const fromEan13 = resolveScannedProductWithDb(db, '0012345678905');
    expect(fromEan13?.product.name).toBe('منتج UPC-A');
    expect(fromEan13?.qty).toBe(1);

    // 12-digit UPC-A matches 13-digit stored EAN-13
    const fromUpc = resolveScannedProductWithDb(db, '098765432109');
    expect(fromUpc?.product.name).toBe('منتج EAN-13 مع صفر بادئ');

    // 12-digit UPC-A matches 13-digit packTier, additionalBarcode, and wholesaleBarcode
    const packHit = resolveScannedProductWithDb(db, '033333333333');
    expect(packHit?.matchedTier).toBe('pack');
    expect(packHit?.qty).toBe(6);

    const addHit = resolveScannedProductWithDb(db, '044444444444');
    expect(addHit?.product.name).toBe('منتج UPC-A');

    const whlHit = resolveScannedProductWithDb(db, '055555555555');
    expect(whlHit?.matchedTier).toBe('wholesale');
    expect(whlHit?.qty).toBe(12);

    // GS1-128 resolves product with expiryDate, batchNumber, and count
    const gs1Hit = resolveScannedProductWithDb(db, '(01)06137000111222(17)271231(10)L77(30)4');
    expect(gs1Hit?.product.name).toBe('منتج GS1');
    expect(gs1Hit?.qty).toBe(4);
    expect(gs1Hit?.expiryDate).toBe('2027-12-31');
    expect(gs1Hit?.batchNumber).toBe('L77');
  });

  it('applies scalePriceDivisor from settings and strips leading PLU zeros in parseScaleBarcodeWithDb', () => {
    db.prepare(
      "INSERT OR REPLACE INTO settings (key, value) VALUES ('scalePriceDivisor', '100')"
    ).run();
    db.prepare(
      `INSERT INTO products (name, barcode, buyPrice, sellPrice, sellPriceCents, shopStock, warehouseStock)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run('جبن بالميزان', '456', 700, 1000, 100000, 5, 0);

    // Prefix 23, PLU 00456 -> '456', value 25000 / 100 = 250.00 DZD -> qty = 0.250 kg
    const scaleRes = parseScaleBarcodeWithDb(db, '2300456250000');
    expect(scaleRes?.product.name).toBe('جبن بالميزان');
    expect(scaleRes?.totalPrice).toBe(250);
    expect(scaleRes?.qty).toBe(0.25);
  });
});
