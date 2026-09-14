import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { POSLayout } from './POSLayout';

afterEach(cleanup);

describe('POSLayout', () => {
  it('renders children content', () => {
    render(
      <POSLayout>
        <div data-testid="child-content">Hello</div>
      </POSLayout>
    );
    expect(screen.getByTestId('child-content')).toBeTruthy();
  });

  it('renders the bottom navigation buttons', () => {
    render(
      <POSLayout>
        <div />
      </POSLayout>
    );
    expect(screen.getByText('المبيعات')).toBeTruthy();
    expect(screen.getByText('المنتجات')).toBeTruthy();
    expect(screen.getByText('العملاء')).toBeTruthy();
    expect(screen.getByText('المزيد')).toBeTruthy();
  });
});
