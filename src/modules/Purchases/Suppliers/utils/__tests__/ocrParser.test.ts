import { describe, it, expect } from 'vitest';
import { parseInvoiceText } from '../ocrParser';

describe('ocrParser', () => {
  const products = [
    {
      id: 'p1',
      name: 'Milk',
      barcode: '123',
      buyPrice: 10,
      sellPrice: 15,
      qty: 0,
      shopStock: 0,
      warehouseStock: 0,
      minStock: 0,
      category: 'Dairy',
      salesHistory: [],
      expiryBatches: [],
    },
  ];

  const suppliers = [
    {
      id: 's1',
      name: 'Supplier A',
      nif: 'NIF123',
    },
  ];

  it('parses invoice text correctly and matches products and suppliers', () => {
    const rawText = `
      Supplier A
      Facture: INV-1001
      Date: 2026-07-05
      
      Designation Qte Prix Total
      Milk 2 12.00 24.00
      UnknownItem 5 5.00 25.00
      
      Total HT: 49.00
      TVA 19%: 9.31
      TTC: 58.31
    `;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = parseInvoiceText(rawText, products as any, suppliers as any);

    expect(result.supplier?.name).toBe('Supplier A');
    expect(result.meta.invoiceNumber).toBe('INV-1001');
    expect(result.meta.invoiceDate).toBe('2026-07-05');
    expect(result.meta.subtotal).toBe(49);
    expect(result.meta.tva).toBe(9.31);
    expect(result.meta.totalTTC).toBe(58.31);

    expect(result.products.length).toBeGreaterThan(0);

    // First product
    const p1 = result.products[0];
    expect(p1).toBeDefined();
    expect(p1?.buyPrice).toBeGreaterThan(0);
  });

  it('handles empty or malformed text gracefully', () => {
    const rawText = `Random text without much info`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = parseInvoiceText(rawText, products as any, suppliers as any);

    expect(result.supplier).toBeNull();
    expect(result.products).toHaveLength(0);
    expect(result.meta.invoiceNumber).toBe('');
    expect(result.meta.subtotal).toBe(0);
  });
});
