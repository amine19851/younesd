import { describe, it, expect } from 'vitest';
import { parseCSV } from '../csvParser';

describe('csvParser', () => {
  it('parses basic CSV correctly', () => {
    const csv = 'name,phone\nJohn,123\nJane,456';
    const result = parseCSV(csv);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ name: 'John', phone: '123' });
    expect(result[1]).toEqual({ name: 'Jane', phone: '456' });
  });

  it('handles quotes and commas inside quotes', () => {
    const csv = 'name,desc\nJohn,"hello, world"\nJane,"""quote"""';
    const result = parseCSV(csv);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ name: 'John', desc: 'hello, world' });
    expect(result[1]).toEqual({ name: 'Jane', desc: '"quote"' });
  });

  it('returns empty array for empty input', () => {
    expect(parseCSV('')).toEqual([]);
    expect(parseCSV('\n\n')).toEqual([]);
  });

  it('strips UTF-8 BOM automatically from the header', () => {
    const csvWithBom = '\uFEFFname,price\nSugar,95\nSalt,40';
    const result = parseCSV(csvWithBom);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ name: 'Sugar', price: '95' });
    expect(result[0]?.name).toBe('Sugar');
    expect(Object.keys(result[0] || {})).toEqual(['name', 'price']);
  });

  it('auto-detects semicolon delimiter and handles CRLF line endings', () => {
    const semiCsv = 'name;barcode;price\r\nWater;123456;35\r\nBread;654321;15\r\n';
    const result = parseCSV(semiCsv);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ name: 'Water', barcode: '123456', price: '35' });
    expect(result[1]).toEqual({ name: 'Bread', barcode: '654321', price: '15' });
  });

  it('auto-detects tab delimiter', () => {
    const tabCsv = 'name\tcategory\tprice\nMilk\tDairy\t100';
    const result = parseCSV(tabCsv);
    expect(result).toHaveLength(1);
    expect(result[0]).toEqual({ name: 'Milk', category: 'Dairy', price: '100' });
  });

  it('preserves empty leading/trailing TSV columns and literal inch quotes inside fields', () => {
    const tsv = 'name\tcategory\tprice\n\tDairy\t100\nScreen 15"\tTech\t';
    const result = parseCSV(tsv);
    expect(result).toHaveLength(2);
    expect(result[0]).toEqual({ name: '', category: 'Dairy', price: '100' });
    expect(result[1]).toEqual({ name: 'Screen 15"', category: 'Tech', price: '' });
  });
});
