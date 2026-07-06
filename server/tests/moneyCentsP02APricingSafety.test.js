const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

let tempDir;

beforeAll(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'superpos-pricing-safety-'));
  process.env.DATABASE_DIR = tempDir;
});

afterAll(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true });
  } catch (err) {}
});

function simulateRouteLogic(p) {
  const { validatePricing, normalizeSalePriceDinars } = require(path.join(process.cwd(), 'server', 'money.js'));
  
  const payload = { ...p };
  if (payload.sellPrice !== undefined) payload.sellPrice = normalizeSalePriceDinars(payload.sellPrice);
  if (payload.creditPrice !== undefined) payload.creditPrice = normalizeSalePriceDinars(payload.creditPrice);
  if (payload.wholesalePrice !== undefined) payload.wholesalePrice = normalizeSalePriceDinars(payload.wholesalePrice);
  if (payload.semiWholesalePrice !== undefined) payload.semiWholesalePrice = normalizeSalePriceDinars(payload.semiWholesalePrice);
  
  const priceCheck = validatePricing(payload.buyPrice, {
    sellPrice: payload.sellPrice,
    creditPrice: payload.creditPrice,
    wholesalePrice: payload.wholesalePrice,
    semiWholesalePrice: payload.semiWholesalePrice,
  });

  return { payload, priceCheck };
}

describe('Pricing Safety Validation', () => {
  test('Create valid: buyPrice = 55.23, sellPrice = 56, expect success', () => {
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: 55.23,
      sellPrice: 56
    });
    
    expect(priceCheck.valid).toBe(true);
    expect(payload.sellPrice).toBe(60);
  });

  test('Create invalid: buyPrice = 60, sellPrice = 60, expect 400', () => {
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: 60,
      sellPrice: 60
    });
    
    expect(priceCheck.valid).toBe(false);
    expect(priceCheck.field).toBe('sellPrice');
    expect(priceCheck.salePrice).toBe(60);
    expect(priceCheck.buyPrice).toBe(60);
  });

  test('Create invalid after normalization: buyPrice = 60.5, sellPrice = 60, normalized sellPrice = 60, expect 400', () => {
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: 60.5,
      sellPrice: 60
    });
    
    expect(priceCheck.valid).toBe(false);
    expect(priceCheck.field).toBe('sellPrice');
    expect(priceCheck.salePrice).toBe(60);
    expect(priceCheck.buyPrice).toBe(60.5);
  });

  test('Update valid: existing buyPrice = 55.23, update sellPrice = 56, expect success', () => {
    // Simulated existing product with buyPrice = 55.23
    const existingBuyPrice = 55.23;
    const { priceCheck, payload } = simulateRouteLogic({
      buyPrice: existingBuyPrice,
      sellPrice: 56
    });
    
    expect(priceCheck.valid).toBe(true);
    expect(payload.sellPrice).toBe(60);
  });

  test('Update invalid: existing or updated buyPrice = 60, sellPrice = 60, expect 400', () => {
    // Simulated existing product with buyPrice = 60
    const existingBuyPrice = 60;
    const { priceCheck } = simulateRouteLogic({
      buyPrice: existingBuyPrice,
      sellPrice: 60
    });
    
    expect(priceCheck.valid).toBe(false);
  });

  test('buyPrice decimals preserved: buyPrice = 55.23 remains 55.23', () => {
    const { payload, priceCheck } = simulateRouteLogic({
      buyPrice: 55.23,
      sellPrice: 61
    });
    
    expect(priceCheck.valid).toBe(true);
    expect(payload.buyPrice).toBe(55.23); // Unchanged
    expect(payload.sellPrice).toBe(65); // normalized up
  });

  test('Cover all sale fields if easy: sellPrice, creditPrice, wholesalePrice, semiWholesalePrice', () => {
    const { priceCheck } = simulateRouteLogic({
      buyPrice: 60,
      sellPrice: 65,          // valid
      creditPrice: 70,        // valid
      wholesalePrice: 60,     // invalid! 60 <= 60
      semiWholesalePrice: 55  // invalid (but function returns first invalid)
    });
    
    expect(priceCheck.valid).toBe(false);
    expect(priceCheck.field).toBe('wholesalePrice');
    expect(priceCheck.salePrice).toBe(60);
  });
});
