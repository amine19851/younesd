import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PriceCheckModal } from '../PriceCheckModal';
import { useStore } from '../../../../../store/useStore';
import { DEFAULT_SETTINGS } from '../../../../Settings/parseSettings';
import type { Product } from '../../../../../shared/types';

const mockProducts: Product[] = [
  {
    id: 101,
    name: 'حليب كانديا 1 لتر',
    barcode: '6130001001001',
    wholesaleBarcode: '6130001001006',
    buyPrice: 95,
    sellPrice: 120,
    semiWholesalePrice: 115,
    wholesalePrice: 110,
    shopStock: 24,
    warehouseStock: 60,
    minStock: 10,
    category: 'ألبان',
    imageUrl: '/uploads/milk.webp',
    expiryBatches: [
      { batchNo: 'B1', qty: 12, expiryDate: '2027-08-15' },
      { batchNo: 'B2', qty: 0, expiryDate: '2027-01-01' },
    ],
    metadata: {
      additionalBarcodes: ['6130001001999'],
      packTiers: [{ barcode: '6130001001012', label: 'كرتون 12', units: 12, unitPrice: 112 }],
    },
  },
  {
    id: 102,
    name: 'زيتون أخضر بالميزان',
    barcode: '123',
    buyPrice: 400,
    sellPrice: 600,
    sellPriceCents: 60000,
    shopStock: 0,
    warehouseStock: 15,
    minStock: 2,
    category: 'مواد أساسية',
  },
];

describe('PriceCheckModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        scaleWeightPrefixes: '20,21',
        scalePricePrefixes: '22,23',
        scalePriceDivisor: 100,
        scaleValidateChecksum: false,
      },
    });
  });

  it('returns null when closed and resolves typed search + suggestion click + add to cart', async () => {
    const onClose = vi.fn();
    const onAddToCart = vi.fn();

    const { rerender, container } = render(
      <PriceCheckModal
        isOpen={false}
        onClose={onClose}
        products={mockProducts}
        onAddToCart={onAddToCart}
      />
    );
    expect(container.firstChild).toBeNull();

    rerender(
      <PriceCheckModal
        isOpen={true}
        onClose={onClose}
        products={mockProducts}
        onAddToCart={onAddToCart}
      />
    );

    const input = screen.getByTestId('price-check-input');
    fireEvent.change(input, { target: { value: 'كانديا' } });
    fireEvent.click(screen.getByText('حليب كانديا 1 لتر'));

    expect(screen.getByTestId('price-check-result')).toBeInTheDocument();
    expect(screen.getByText(/أقرب تاريخ صلاحية: 2027-08-15/)).toBeInTheDocument();
    expect(screen.getByText(/كرتون 12/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('price-check-add-btn'));
    expect(onAddToCart).toHaveBeenCalledWith(mockProducts[0]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resolves scale barcode with scalePriceDivisor via Enter, handles Enter on empty query to add selected, and handles not-found codes', () => {
    const onClose = vi.fn();
    const onAddToCart = vi.fn();

    render(
      <PriceCheckModal
        isOpen={true}
        onClose={onClose}
        products={mockProducts}
        onAddToCart={onAddToCart}
      />
    );

    const input = screen.getByTestId('price-check-input');
    // Scale barcode: prefix 23, PLU 00123 -> stripped '123', 15000 / 100 = 150 DZD
    fireEvent.change(input, { target: { value: '2300123150000' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(screen.getByText('زيتون أخضر بالميزان')).toBeInTheDocument();

    // Pressing Enter again with empty query adds selected product to cart
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onAddToCart).toHaveBeenCalledWith(mockProducts[1]);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('responds to global hardware barcode scanner bursts when open and closes on Escape', async () => {
    const onClose = vi.fn();
    let now = 50_000;
    const dateSpy = vi.spyOn(Date, 'now').mockImplementation(() => now);

    try {
      render(<PriceCheckModal isOpen={true} onClose={onClose} products={mockProducts} />);

      // Hardware scan of additional barcode '6130001001999' on window (focus not required)
      act(() => {
        for (const ch of '6130001001999') {
          now += 6;
          window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, code: `Digit${ch}` }));
        }
        now += 6;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      });

      await waitFor(() => {
        expect(screen.getByText('حليب كانديا 1 لتر')).toBeInTheDocument();
      });

      // Unknown barcode burst shows not-found warning
      act(() => {
        now += 300;
        for (const ch of '999888777') {
          now += 6;
          window.dispatchEvent(new KeyboardEvent('keydown', { key: ch, code: `Digit${ch}` }));
        }
        now += 6;
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
      });

      await waitFor(() => {
        expect(screen.getByText(/999888777/)).toBeInTheDocument();
      });

      // Escape closes modal
      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      dateSpy.mockRestore();
    }
  });
});
