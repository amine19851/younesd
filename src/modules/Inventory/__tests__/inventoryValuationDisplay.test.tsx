import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import InventoryModule from '../index';

vi.mock('../hooks/useInventory', () => ({
  useInventory: () => ({
    stats: {
      totalItems: 1,
      totalValuation: 1000,
      lowStockCount: 0,
      nearExpiryCount: 0,
    },
    handleAddBatch: vi.fn(),
  }),
}));

vi.mock('../components/ProductList', () => ({
  ProductList: () => null,
}));

vi.mock('../components/ProductForm', () => ({
  ProductForm: () => null,
}));

vi.mock('../components/StockOperations', () => ({
  StockOperations: () => null,
}));

vi.mock('../components/BatchManager', () => ({
  BatchManager: () => null,
}));

vi.mock('../components/InventoryToolsModal', () => ({
  InventoryToolsModal: () => null,
}));

vi.mock('../sessions/pages/InventoryReportsPage', () => ({
  InventoryReportsPage: () => null,
}));

const normalize = (text: string | null) =>
  (text || '').replace(/[\s\u202f\u00a0\u200e\u200f\u061c]/g, '');

describe('Inventory valuation display units (Q-67)', () => {
  it('renders total valuation in full dinars instead of dividing by 100', () => {
    render(<InventoryModule />);

    const normalized = normalize(document.body.textContent);

    expect(normalized).toContain('1000,00');
    expect(normalized).not.toMatch(/(^|\D)10,00(\D|$)/);
    expect(normalized).not.toMatch(/(^|\D)10\.00(\D|$)/);

    // Exercise tab switching and modal openers to cover InventoryModule actions
    fireEvent.click(screen.getByText('التسويات والجرد'));
    fireEvent.click(screen.getByText('دفعات الصلاحية (FEFO)'));
    fireEvent.click(screen.getByText('تقارير الجرد'));
    fireEvent.click(screen.getByText('المنتجات'));
    fireEvent.click(screen.getByText(/إضافة منتج جديد/));
    fireEvent.click(screen.getByText('أدوات المخزون'));
  });
});
