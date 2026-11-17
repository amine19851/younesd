import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DeadStockCard } from '../DeadStockCard';
import { useStore, type AppState } from '../../../../store/useStore';
import type { Product, ErpDocument } from '../../../../shared/types';

vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(),
}));

describe('DeadStockCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  const mockProducts: Product[] = [
    {
      id: 1,
      barcode: '1111',
      name: 'عصير برتقال طبيعي',
      category: 'مشروبات',
      shopStock: 20,
      warehouseStock: 0,
      minStock: 5,
      buyPrice: 150,
      sellPrice: 220,
    },
    {
      id: 2,
      barcode: '2222',
      name: 'شوكولاتة فاخرة',
      category: 'حلويات',
      shopStock: 15,
      warehouseStock: 0,
      minStock: 5,
      buyPrice: 300,
      sellPrice: 450,
    },
  ];

  it('renders dead stock products and frozen capital correctly', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: mockProducts,
      } as unknown as AppState)
    );

    // Only product 1 was sold; product 2 has 0 sales in documents
    const mockDocuments: ErpDocument[] = [
      {
        id: 'SAL-1',
        type: 'sale',
        amount: 440,
        date: '2026-11-15T10:00:00Z',
        details: JSON.stringify({
          cart: [{ productId: '1', name: 'عصير برتقال طبيعي', qty: 2 }],
        }),
      },
    ];

    render(<DeadStockCard documents={mockDocuments} />);

    expect(screen.getByText('الأصناف الراكدة والمخزون المجمد')).toBeDefined();
    expect(screen.getByText('شوكولاتة فاخرة')).toBeDefined();
    expect(screen.getByText(/القيمة المالية المجمدة:/)).toBeDefined();
    expect(screen.getByText(/1 صنف/)).toBeDefined();
  });

  it('renders congratulations state when all products have active sales', () => {
    vi.mocked(useStore).mockImplementation(selector =>
      selector({
        products: [mockProducts[0]!],
      } as unknown as AppState)
    );

    const mockDocuments: ErpDocument[] = [
      {
        id: 'SAL-1',
        type: 'sale',
        amount: 1100,
        date: '2026-11-15T10:00:00Z',
        details: JSON.stringify({
          cart: [{ productId: '1', name: 'عصير برتقال طبيعي', qty: 5 }],
        }),
      },
    ];

    render(<DeadStockCard documents={mockDocuments} />);

    expect(screen.getByText('دوران مخزون ممتاز!')).toBeDefined();
  });
});
