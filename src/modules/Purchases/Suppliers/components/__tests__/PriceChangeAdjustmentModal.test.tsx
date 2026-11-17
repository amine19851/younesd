import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PriceChangeAdjustmentModal } from '../PriceChangeAdjustmentModal';
import type { PriceChangeItem } from '../../utils/priceChangeDetection';

describe('PriceChangeAdjustmentModal', () => {
  const mockItems: PriceChangeItem[] = [
    {
      productId: 'p-1',
      productName: 'حليب أطفال بريميوم',
      barcode: '613111222333',
      oldBuyPrice: 400,
      newBuyPrice: 500,
      buyPriceDelta: 100,
      buyPriceDeltaPercent: 25,
      currentSellPrice: 480,
      oldMarginAmount: 80,
      oldMarginPercent: 16.7,
      currentNewMarginAmount: -20,
      currentNewMarginPercent: -4.2,
      suggestedSellPrice: 625,
      selectedNewSellPrice: 625,
      alertLevel: 'danger',
      alertMessage: 'البيع بالخسارة! سعر الشراء الجديد يتجاوز سعر البيع الحالي.',
      applyUpdate: true,
    },
    {
      productId: 'p-2',
      productName: 'زيت دوار الشمس 5 لتر',
      barcode: '613444555666',
      oldBuyPrice: 800,
      newBuyPrice: 900,
      buyPriceDelta: 100,
      buyPriceDeltaPercent: 12.5,
      currentSellPrice: 1000,
      oldMarginAmount: 200,
      oldMarginPercent: 20,
      currentNewMarginAmount: 100,
      currentNewMarginPercent: 10,
      suggestedSellPrice: 1125,
      selectedNewSellPrice: 1125,
      alertLevel: 'warning',
      alertMessage: 'تآكل هامش الربح! الهامش انخفض بنسبة 50.0%.',
      applyUpdate: true,
    },
  ];

  it('does not render when isOpen is false', () => {
    const { container } = render(
      <PriceChangeAdjustmentModal
        isOpen={false}
        onClose={vi.fn()}
        items={mockItems}
        onApply={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders items with price alerts and details when open', () => {
    render(
      <PriceChangeAdjustmentModal
        isOpen={true}
        onClose={vi.fn()}
        items={mockItems}
        onApply={vi.fn()}
      />
    );

    expect(screen.getByText('مقارنة وتعديل أسعار البيع وحماية الهامش')).toBeInTheDocument();
    expect(screen.getByText('حليب أطفال بريميوم')).toBeInTheDocument();
    expect(screen.getByText('زيت دوار الشمس 5 لتر')).toBeInTheDocument();
    expect(screen.getByText(/البيع بالخسارة/)).toBeInTheDocument();
    expect(screen.getByText(/خطر تآكل الهامش/)).toBeInTheDocument();
  });

  it('allows editing proposed sell price and applying changes with shelf label printing', () => {
    const handleApply = vi.fn();
    const handleClose = vi.fn();

    render(
      <PriceChangeAdjustmentModal
        isOpen={true}
        onClose={handleClose}
        items={mockItems}
        onApply={handleApply}
      />
    );

    // Find input for the first item's proposed sell price and change it
    const inputs = screen.getAllByRole('spinbutton');
    expect(inputs.length).toBeGreaterThanOrEqual(2);

    const firstInput = inputs[0];
    if (firstInput) {
      fireEvent.change(firstInput, { target: { value: '650' } });
    }

    // Ensure print checkbox is checked by default
    const printCheckbox = screen.getByLabelText(/طباعة ملصقات الرفوف للأسعار الجديدة فوراً/);
    expect(printCheckbox).toBeInTheDocument();
    expect((printCheckbox as HTMLInputElement).checked).toBe(true);

    // Click confirm/apply
    const applyButton = screen.getByRole('button', {
      name: /تحديث أسعار البيع/,
    });
    fireEvent.click(applyButton);

    expect(handleApply).toHaveBeenCalledTimes(1);
    const [appliedItems, shouldPrint] = handleApply.mock.calls[0] as [
      Array<{ productId: string; newSellPrice: number; newBuyPrice: number }>,
      boolean,
    ];
    expect(shouldPrint).toBe(true);
    expect(appliedItems.length).toBe(2);
    expect(appliedItems[0]?.newSellPrice).toBe(650);
  });

  it('allows unchecking an item to exclude it from updates', () => {
    const handleApply = vi.fn();

    render(
      <PriceChangeAdjustmentModal
        isOpen={true}
        onClose={vi.fn()}
        items={mockItems}
        onApply={handleApply}
      />
    );

    // Checkboxes: 0 is select-all, 1 is print-labels, 2 is item 1, 3 is item 2
    const checkboxes = screen.getAllByRole('checkbox');
    expect(checkboxes.length).toBeGreaterThanOrEqual(4);

    const firstItemCheckbox = checkboxes[2];
    if (firstItemCheckbox) {
      fireEvent.click(firstItemCheckbox);
    }

    const applyButton = screen.getByRole('button', {
      name: /تحديث أسعار البيع/,
    });
    fireEvent.click(applyButton);

    expect(handleApply).toHaveBeenCalledTimes(1);
    const [appliedItems] = handleApply.mock.calls[0] as [
      Array<{ productId: string; newSellPrice: number; newBuyPrice: number }>,
      boolean,
    ];
    expect(appliedItems.length).toBe(1);
    expect(appliedItems[0]?.productId).toBe('p-2');
  });

  it('calls onClose when cancel button is clicked', () => {
    const handleClose = vi.fn();

    render(
      <PriceChangeAdjustmentModal
        isOpen={true}
        onClose={handleClose}
        items={mockItems}
        onApply={vi.fn()}
      />
    );

    const cancelButton = screen.getByRole('button', { name: /تخطي بدون تغيير/i });
    fireEvent.click(cancelButton);

    expect(handleClose).toHaveBeenCalledTimes(1);
  });
});
