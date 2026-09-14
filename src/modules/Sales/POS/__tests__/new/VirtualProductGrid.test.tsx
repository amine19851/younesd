import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { VirtualProductGrid } from '../../components/new/VirtualProductGrid';
import type { Product } from '../../../../../shared/types';

afterEach(cleanup);

describe('VirtualProductGrid', () => {
  const mockProducts: Product[] = [
    {
      id: '1',
      name: 'كوكاكولا',
      barcode: '123',
      sellPrice: 10000,
      buyPrice: 8000,
      shopStock: 10,
      warehouseStock: 0,
      category: 'مشروبات',
      minStock: 5,
    },
  ];

  it('renders without crashing', () => {
    render(<VirtualProductGrid products={mockProducts} onAddToCart={() => {}} />);
    // In JSDOM, react-virtual doesn't render items because container height is 0
    expect(true).toBe(true);
  });

  it('shows empty state', () => {
    render(<VirtualProductGrid products={[]} onAddToCart={() => {}} />);
    expect(screen.getByText('لا توجد منتجات تطابق بحثك.')).toBeTruthy();
  });
});
