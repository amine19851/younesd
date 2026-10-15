import React from 'react';
import { render } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import InventoryModule from '../index';
import { useStore } from '../../../store/useStore';
import { ConfirmDialogProvider } from '../../../shared/components/modals/ConfirmDialogProvider';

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
    useStore.setState({
      products: [
        {
          id: 'prod-test-1',
          barcode: '613000000001',
          name: 'Produit Test',
          category: 'عامة',
          shopStock: 4,
          warehouseStock: 6,
          minStock: 2,
          buyPrice: 100,
          sellPrice: 150,
        },
      ],
    });

    render(
      <ConfirmDialogProvider>
        <InventoryModule />
      </ConfirmDialogProvider>
    );

    const normalized = normalize(document.body.textContent);

    expect(normalized).toContain('1000,00');
    expect(normalized).not.toMatch(/(^|\D)10,00(\D|$)/);
    expect(normalized).not.toMatch(/(^|\D)10\.00(\D|$)/);
  });
});
