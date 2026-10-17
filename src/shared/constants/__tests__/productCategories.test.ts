import { describe, it, expect } from 'vitest';
import { PRODUCT_CATEGORIES, PRODUCT_CATEGORY_NAMES } from '../productCategories';

describe('productCategories constant', () => {
  it('contains valid categories with label and emoji', () => {
    expect(PRODUCT_CATEGORIES.length).toBeGreaterThan(0);
    PRODUCT_CATEGORIES.forEach(item => {
      expect(typeof item.label).toBe('string');
      expect(item.label.length).toBeGreaterThan(0);
      expect(typeof item.emoji).toBe('string');
    });
  });

  it('maps category names cleanly as strings', () => {
    expect(PRODUCT_CATEGORY_NAMES).toEqual(PRODUCT_CATEGORIES.map(c => c.label));
    expect(PRODUCT_CATEGORY_NAMES).toContain('مواد أساسية');
    expect(PRODUCT_CATEGORY_NAMES).toContain('ألبان');
  });
});
