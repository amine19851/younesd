import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { FastCartPanel } from '../../components/new/FastCartPanel';

afterEach(cleanup);

describe('FastCartPanel', () => {
  it('renders empty cart', () => {
    render(
      <FastCartPanel
        cart={[]}
        cartTotal={0}
        onPayExact={() => {}}
        onPayQuickCash={() => {}}
        onClear={() => {}}
        onRemoveItem={() => {}}
      />
    );
    expect(screen.getByText('السلة فارغة')).toBeTruthy();
    expect(screen.getByText('0.00 د.ج')).toBeTruthy();
  });
});
