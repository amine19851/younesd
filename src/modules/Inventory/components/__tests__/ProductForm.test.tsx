import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { ProductForm } from '../ProductForm';
import type { Product } from '../../../../shared/types';

const mockProducts: Product[] = [];
const mockUpsert = vi.fn();

// Mock the store hook
vi.mock('../../../../store/useStore', () => ({
  useStore: vi.fn(selector => {
    const state = {
      products: mockProducts,
      upsertProduct: mockUpsert,
    };
    return selector(state);
  }),
}));

vi.mock('../../../../api/client', () => ({
  ProductsAPI: {
    create: vi.fn().mockResolvedValue({ product: { id: 'new-123' } }),
    update: vi.fn().mockResolvedValue({ product: { id: 'prod-1' } }),
  },
}));

describe('ProductForm Smoke Test', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders nothing when isOpen is false', () => {
    const { container } = render(<ProductForm isOpen={false} onClose={() => {}} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders correctly when isOpen is true', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);
    expect(screen.getByText(/المعلومات الأساسية/i)).toBeDefined();
    expect(screen.getByText(/التسعير/i)).toBeDefined();
    expect(screen.getAllByText(/المخزون/i).length).toBeGreaterThan(0);
  });

  it('handles input changes', async () => {
    const onClose = vi.fn();
    render(<ProductForm isOpen={true} onClose={onClose} />);

    // Name
    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'Test Product' } });
    expect((nameInput as HTMLInputElement).value).toBe('Test Product');

    // Buy Price
    const buyPriceLabel = screen.getByText(/سعر الشراء \(التكلفة\)/i);
    const buyPriceInput = buyPriceLabel.nextElementSibling?.querySelector('input');
    if (buyPriceInput) {
      fireEvent.change(buyPriceInput, { target: { value: '10' } });
    }

    // Units per pack
    const unitsLabel = screen.getByText(/الوحدات في الكرتون/i);
    const unitsInput = unitsLabel.nextElementSibling;
    if (unitsInput) {
      fireEvent.change(unitsInput, { target: { value: '24' } });
    }

    // Carton Buy Price
    const cartonLabel = screen.getByText(/سعر الكرتونة/i);
    const cartonInput = cartonLabel.nextElementSibling?.querySelector('input');
    if (cartonInput) {
      fireEvent.change(cartonInput, { target: { value: '240' } });
    }

    // Sell Price
    const sellLabel = screen.getByText(/سعر البيع \(تجزئة\)/i);
    const sellInput = sellLabel.nextElementSibling?.querySelector('input');
    if (sellInput) {
      fireEvent.change(sellInput, { target: { value: '15' } });
      fireEvent.blur(sellInput);
    }

    // Stock
    const shopStockLabel = screen.getByText(/مخزون المحل/i);
    const shopStockInput = shopStockLabel.nextElementSibling?.querySelector('input');
    if (shopStockInput) {
      fireEvent.change(shopStockInput, { target: { value: '100' } });
    }

    // AI Fill
    const aiButton = document.querySelector('button[title="إكمال تلقائي ذكي للتصنيف"]');
    if (aiButton) {
      fireEvent.click(aiButton);
    }

    // Close button
    const closeButton =
      document.querySelector('button.lucide-x') || document.querySelector('button[type="button"]');
    if (closeButton) {
      fireEvent.click(closeButton);
      expect(onClose).toHaveBeenCalled();
    }
  });

  it('updates category via auto fill button without generating fake external images', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i);
    fireEvent.change(nameInput, { target: { value: 'حليب كانديا 1 لتر' } });

    const aiButton = screen.getByTitle('إكمال تلقائي ذكي للتصنيف');
    fireEvent.click(aiButton);

    const imageInput = screen.getByPlaceholderText(/رابط الصورة/i) as HTMLInputElement;
    expect(imageInput.value).toBe('');
  });

  it('allows entering image URL and clearing it', () => {
    render(<ProductForm isOpen={true} onClose={() => {}} />);

    const imageInput = screen.getByPlaceholderText(/رابط الصورة/i) as HTMLInputElement;
    fireEvent.change(imageInput, { target: { value: 'https://example.com/item.png' } });
    expect(imageInput.value).toBe('https://example.com/item.png');

    const clearButton = screen.getByTitle('حذف الصورة');
    fireEvent.click(clearButton);
    expect(imageInput.value).toBe('');
  });

  it('auto-focuses name input, maps لحم to valid category, and preserves creditPrice on edit', async () => {
    const { ProductsAPI } = await import('../../../../api/client');
    mockProducts.length = 0;
    mockProducts.push({
      id: 'prod-edit-1',
      barcode: '111222',
      name: 'سلعة محفوظة',
      category: 'مواد أساسية',
      shopStock: 10,
      warehouseStock: 5,
      minStock: 2,
      buyPrice: 80,
      sellPrice: 100,
      creditPrice: 115,
      creditPriceCents: 11500,
      wholesalePrice: 90,
      wholesalePriceCents: 9000,
    });

    const { rerender } = render(<ProductForm isOpen={true} onClose={() => {}} />);

    // Name input has focus instead of barcode
    const nameInput = screen.getByPlaceholderText(/عصير برتقال/i) as HTMLInputElement;
    expect(document.activeElement).toBe(nameInput);

    // Switch category away from مواد أساسية first, then AI fill with 'لحم بقري طازج'
    fireEvent.click(screen.getByRole('button', { name: /ألبان/i }));
    fireEvent.change(nameInput, { target: { value: 'لحم بقري طازج' } });
    fireEvent.click(screen.getByTitle('إكمال تلقائي ذكي للتصنيف'));
    expect(screen.getByRole('button', { name: /مواد أساسية/i }).className).toContain(
      'bg-indigo-50'
    );

    // Switch to edit mode & submit -> must preserve creditPrice/creditPriceCents and set wholesalePriceCents
    rerender(<ProductForm isOpen={true} productId="prod-edit-1" onClose={() => {}} />);
    await screen.findByDisplayValue('سلعة محفوظة');
    const form = document.querySelector('form')!;
    await act(async () => {
      fireEvent.submit(form);
    });

    await vi.waitFor(() => {
      expect(ProductsAPI.update).toHaveBeenCalledWith(
        'prod-edit-1',
        expect.objectContaining({
          creditPrice: 115,
          creditPriceCents: 11500,
          wholesalePriceCents: 9000,
        })
      );
    });
    mockProducts.length = 0;
  });
});
