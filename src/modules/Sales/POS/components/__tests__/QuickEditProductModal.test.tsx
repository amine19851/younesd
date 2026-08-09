import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { QuickEditProductModal } from '../QuickEditProductModal';
import type { Product } from '../../../../../shared/types';

const mockProduct: Product = {
  id: 'prod-1',
  name: 'Test Product',
  barcode: '123456789',
  category: 'Test Category',
  shopStock: 10,
  warehouseStock: 5,
  minStock: 2,
  buyPrice: 10,
  sellPrice: 15,
  metadata: { additionalBarcodes: ['111', '222'] },
};

describe('QuickEditProductModal Smoke Test', () => {
  it('renders all tabs and handles input changes', async () => {
    const onClose = vi.fn();
    const onSave = vi.fn();

    render(<QuickEditProductModal product={mockProduct} onClose={onClose} onSave={onSave} />);

    // Check initial render
    expect(screen.getByText(/المعلومات/i)).toBeDefined();
    expect(screen.getByText(/الأسعار/i)).toBeDefined();
    expect(screen.getByText(/الباركود/i)).toBeDefined();

    // Change Name (Info Tab)
    const nameInput = screen.getByDisplayValue('Test Product');
    fireEvent.change(nameInput, { target: { value: 'Updated Name' } });
    expect((nameInput as HTMLInputElement).value).toBe('Updated Name');

    // Switch to Prices Tab
    const pricesTab = screen.getByText('الأسعار');
    fireEvent.click(pricesTab);

    // Wait for the input to appear and Change Sell Price
    const sellPriceInput = await screen.findByDisplayValue('15');
    fireEvent.change(sellPriceInput, { target: { value: '20' } });
    expect((sellPriceInput as HTMLInputElement).value).toBe('20');

    // Submit form
    const saveButton = screen.getByText(/حفظ التعديلات/i);
    fireEvent.click(saveButton);
    expect(onSave).toHaveBeenCalled();
  });
});
