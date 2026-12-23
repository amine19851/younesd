import { describe, it, expect } from 'vitest';
import {
  parseProduct,
  parseCustomer,
  parseDocument,
  parseLedgerEntry,
  parseSupplier,
  toArr,
  toObj,
} from '../parseProduct';
import { parseBarcodeOrScale } from '../scaleBarcode';

describe('parseProduct utils', () => {
  it('toArr handles arrays and json strings', () => {
    expect(toArr([1, 2])).toEqual([1, 2]);
    expect(toArr('[1, 2]')).toEqual([1, 2]);
    expect(toArr('invalid')).toEqual([]);
    expect(toArr(null)).toEqual([]);
    expect(toArr('{"a":1}')).toEqual([]); // not an array
  });

  it('toObj handles objects and json strings', () => {
    expect(toObj({ a: 1 })).toEqual({ a: 1 });
    expect(toObj('{"a": 1}')).toEqual({ a: 1 });
    expect(toObj('invalid')).toEqual({});
    expect(toObj(null)).toEqual({});
    expect(toObj('[1, 2]')).toEqual({}); // not an object
  });

  it('parseProduct parses correctly', () => {
    expect(
      parseProduct({
        id: 'p1',
        name: 'Product 1',
        buyPriceCents: 1000,
        sellPriceCents: 1500,
        wholesalePriceCents: 1350,
        semiWholesalePriceCents: 1400,
        creditPriceCents: 1650,
      })
    ).toMatchObject({
      id: 'p1',
      name: 'Product 1',
      buyPrice: 10,
      sellPrice: 15,
      wholesalePrice: 13.5,
      semiWholesalePrice: 14,
      creditPrice: 16.5,
      category: '',
      shopStock: 0,
      warehouseStock: 0,
    });

    expect(parseProduct('invalid')).toMatchObject({ id: '', name: '', buyPrice: 0 });

    // Scale barcode parser assertions
    const water = parseProduct({ id: 'p1', name: 'Water', barcode: '123456789' });
    const cheese = parseProduct({ id: 'p2', name: 'Cheese', barcode: '00123' });
    const meat = parseProduct({ id: 'p3', name: 'Meat', barcode: '2000456000000' });
    const prods = [water, cheese, meat];

    expect(parseBarcodeOrScale('123456789', prods)).toEqual({
      product: water,
      qty: 1,
      isScale: false,
    });
    expect(parseBarcodeOrScale('2100123005008', prods)).toEqual({
      product: cheese,
      qty: 0.5,
      isScale: true,
    });
    expect(parseBarcodeOrScale('2000456012005', prods)).toEqual({
      product: meat,
      qty: 1.2,
      isScale: true,
    });
    // Price-embedded barcode (prefix 22, item 00123, price 500 DZD)
    // Cheese sellPrice is 0 or default; with sellPrice 1000:
    cheese.sellPrice = 1000;
    expect(parseBarcodeOrScale('2200123005008', prods)).toEqual({
      product: cheese,
      qty: 0.5,
      isScale: true,
      totalPrice: 500,
    });
    expect(parseBarcodeOrScale('9999999999999', prods)).toBeNull();
  });

  it('parseCustomer parses correctly', () => {
    expect(
      parseCustomer({
        id: 1,
        name: 'Cust 1',
        currentDebtCents: 10000,
        blacklist: true,
      })
    ).toMatchObject({
      id: 1,
      name: 'Cust 1',
      debt: 100,
      blacklist: true,
      balance: 0,
      creditLimit: null,
    });

    expect(parseCustomer({ currentDebtCents: 5000 })).toMatchObject({ debt: 50 });
  });

  it('parseDocument parses correctly and preserves object/string/array details', () => {
    expect(
      parseDocument({
        id: 'd1',
        amountCents: 50000,
        type: 'invoice',
        details: JSON.stringify({ cart: [{ name: 'شاي', qty: 1 }], paymentMethod: 'cash' }),
      })
    ).toMatchObject({
      id: 'd1',
      amount: 500,
      type: 'invoice',
      details: { cart: [{ name: 'شاي', qty: 1 }], paymentMethod: 'cash' },
    });

    expect(
      parseDocument({
        id: 'd2',
        amount: 2000,
        type: 'safe_deposit',
        details: 'توريد نقدية للخزينة',
      })
    ).toMatchObject({
      id: 'd2',
      amount: 2000,
      amountCents: 200000,
      details: 'توريد نقدية للخزينة',
    });
  });

  it('parseLedgerEntry parses correctly', () => {
    expect(
      parseLedgerEntry({
        id: 'l1',
        debitCents: 10000,
        creditCents: 5000,
        details: '[1]',
      })
    ).toMatchObject({
      id: 'l1',
      debit: 100,
      credit: 50,
      details: [1],
    });
  });

  it('parseSupplier prefers exact balanceCents (including 0) over legacy float debt/outstandingBalance', () => {
    expect(
      parseSupplier({
        id: 'sup-1',
        name: 'مورد الاختبار',
        balanceCents: 12345,
        debt: 999.99,
        outstandingBalance: 888.88,
      })
    ).toMatchObject({
      id: 'sup-1',
      debt: 123.45,
      outstandingBalance: 123.45,
      balanceCents: 12345,
    });

    // Zero balanceCents must win over stale non-zero legacy float
    expect(
      parseSupplier({
        id: 'sup-2',
        name: 'مورد مسدّد',
        balanceCents: 0,
        debt: 500,
        outstandingBalance: 500,
      })
    ).toMatchObject({
      debt: 0,
      outstandingBalance: 0,
      balanceCents: 0,
    });
  });
});
