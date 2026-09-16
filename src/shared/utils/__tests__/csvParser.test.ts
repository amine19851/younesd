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
});
