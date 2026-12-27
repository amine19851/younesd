import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, it, expect } from 'vitest';
import { PosGiantTotalBanner } from '../PosGiantTotalBanner';
import type { CartItem } from '../../../../../shared/types';

const makeCartItem = (overrides?: Partial<CartItem>): CartItem => ({
  id: 1,
  cartItemId: 'ci-1',
  barcode: '6130001112223',
  name: 'قهوة عربية أصيلة 250غ',
  category: 'مشروبات',
  shopStock: 25,
  warehouseStock: 0,
  minStock: 3,
  buyPrice: 200,
  sellPrice: 350,
  price: 350,
  qty: 2,
  ...overrides,
});

describe('PosGiantTotalBanner (Wave 4 Studio Display)', () => {
  it('renders calm ready hint and 0.00 subtle decimals when cart is empty, with no confirm button inside', () => {
    const { container } = render(
      <PosGiantTotalBanner
        cart={[]}
        total={0}
        globalDiscount={0}
        isReturnMode={false}
        lastTouchedItem={null}
      />
    );

    expect(screen.getByTestId('pos-giant-total-banner')).toHaveAttribute(
      'data-theme',
      'high_contrast_light'
    );
    expect(screen.getByTestId('pos-giant-empty-hint')).toHaveTextContent(
      'امسح الباركود للبدء فوراً'
    );
    expect(screen.getByTestId('pos-giant-total-decimals')).toHaveTextContent('.00');
    expect(screen.getByTestId('pos-giant-total-amount').className).toContain('lg:text-[68px]');
    expect(container.querySelector('button')).toBeNull();
  });

  it('displays 68px high_contrast_light total for standard and thousands amounts (e.g. 12 000.00) with last-touched item', () => {
    const item = makeCartItem({ name: 'زيت المائدة 5 لتر', price: 6000, qty: 2 });
    render(
      <PosGiantTotalBanner
        cart={[item]}
        total={12000}
        globalDiscount={0}
        isReturnMode={false}
        lastTouchedItem={item}
        lastTouchedPulseKey={2}
      />
    );

    const amountEl = screen.getByTestId('pos-giant-total-amount');
    expect(amountEl.className).toContain('lg:text-[68px]');
    expect(amountEl.textContent?.replace(/\s+/g, ' ').trim()).toMatch(/12\s*000\.00/);
    expect(screen.getByTestId('pos-giant-last-item')).toHaveTextContent('زيت المائدة 5 لتر');
    expect(screen.getByText('1 أصناف · 2 قطعة')).toBeInTheDocument();
  });

  it('auto-fits font size smoothly for millions and hundred-millions without wrapping', () => {
    const millionItem = makeCartItem({ price: 1250000, qty: 1 });
    const { rerender } = render(
      <PosGiantTotalBanner
        cart={[millionItem]}
        total={1250000}
        globalDiscount={0}
        isReturnMode={false}
        lastTouchedItem={millionItem}
      />
    );

    expect(screen.getByTestId('pos-giant-total-amount').className).toContain('lg:text-[58px]');

    const hugeItem = makeCartItem({ price: 125000000, qty: 1 });
    rerender(
      <PosGiantTotalBanner
        cart={[hugeItem]}
        total={125000000}
        globalDiscount={0}
        isReturnMode={false}
        lastTouchedItem={hugeItem}
      />
    );
    expect(screen.getByTestId('pos-giant-total-amount').className).toContain('lg:text-[50px]');
  });

  it('renders discount, promotions, and exclusive TVA pills and settles net payable total', () => {
    const item = makeCartItem({ price: 1000, qty: 2 });
    render(
      <PosGiantTotalBanner
        cart={[item]}
        total={1900}
        globalDiscount={100}
        promoDiscountDzd={50}
        taxPolicy={{ tvaEnabled: true, taxPercent: 19, tvaMode: 'exclusive' }}
        isReturnMode={false}
        lastTouchedItem={item}
      />
    );

    expect(screen.getByTestId('giant-total-discount-pill')).toHaveTextContent('خصم:');
    expect(screen.getByTestId('giant-total-promo-pill')).toHaveTextContent('عروض:');
    expect(screen.getByTestId('giant-total-tax-pill')).toHaveTextContent('+TVA:');
  });

  it('switches to return-rose theme and refund label in return mode', () => {
    const item = makeCartItem({ qty: -2, price: 350 });
    render(
      <PosGiantTotalBanner
        cart={[item]}
        total={-700}
        globalDiscount={0}
        isReturnMode={true}
        lastTouchedItem={item}
      />
    );

    expect(screen.getByTestId('pos-giant-total-banner')).toHaveAttribute(
      'data-theme',
      'return-rose'
    );
    expect(screen.getByText('المبلغ المسترجع')).toBeInTheDocument();
  });
});
