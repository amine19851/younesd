import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { POSErrorBoundary } from '../POSErrorBoundary';
import { PRIMARY_STORAGE_KEY } from '../../hooks/useCartLogic';

const BadComponent = () => {
  throw new Error('Simulation of unexpected POS crash');
};

const GoodComponent = () => <div>مرحباً بنقطة البيع</div>;

describe('POSErrorBoundary Component', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders children correctly when no error occurs', () => {
    render(
      <POSErrorBoundary>
        <GoodComponent />
      </POSErrorBoundary>
    );
    expect(screen.getByText('مرحباً بنقطة البيع')).toBeDefined();
  });

  it('catches error and renders Arabic recovery UI', () => {
    render(
      <POSErrorBoundary>
        <BadComponent />
      </POSErrorBoundary>
    );

    expect(screen.getByText('توقفت واجهة نقطة البيع مؤقتاً')).toBeDefined();
    expect(screen.getByText(/Simulation of unexpected POS crash/)).toBeDefined();
    expect(screen.getByText('استئناف واجهة البيع')).toBeDefined();
    expect(screen.getByText('إعادة تحميل')).toBeDefined();
  });

  it('informs the cashier that cart is safely preserved when cart exists in localStorage', () => {
    localStorage.setItem(
      PRIMARY_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        cart: [{ id: '1', name: 'حليب', price: 120, qty: 2 }],
      })
    );

    render(
      <POSErrorBoundary>
        <BadComponent />
      </POSErrorBoundary>
    );

    expect(
      screen.getByText('سلة المشتريات الحالية محفوظة بأمان في الذاكرة المحلية ولن تُفقد.')
    ).toBeDefined();
  });

  it('calls onReset and recovers when clicking resume button', () => {
    const onReset = vi.fn();
    let shouldCrash = true;

    const DynamicComponent = () => {
      if (shouldCrash) {
        throw new Error('Crashing once');
      }
      return <div>تم استئناف الواجهة بنجاح</div>;
    };

    const { rerender } = render(
      <POSErrorBoundary onReset={onReset}>
        <DynamicComponent />
      </POSErrorBoundary>
    );

    expect(screen.getByText('استئناف واجهة البيع')).toBeDefined();

    shouldCrash = false;
    fireEvent.click(screen.getByText('استئناف واجهة البيع'));

    expect(onReset).toHaveBeenCalled();

    rerender(
      <POSErrorBoundary onReset={onReset}>
        <DynamicComponent />
      </POSErrorBoundary>
    );

    expect(screen.getByText('تم استئناف الواجهة بنجاح')).toBeDefined();
  });
});
