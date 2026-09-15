import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { BackOfficeLayout } from './BackOfficeLayout';

afterEach(cleanup);

describe('BackOfficeLayout', () => {
  it('renders children content', () => {
    render(
      <BackOfficeLayout>
        <div data-testid="child-content">Hello</div>
      </BackOfficeLayout>
    );
    expect(screen.getByTestId('child-content')).toBeTruthy();
  });

  it('renders the sidebar navigation links', () => {
    render(
      <BackOfficeLayout>
        <div />
      </BackOfficeLayout>
    );
    expect(screen.getByText('لوحة التحكم')).toBeTruthy();
    expect(screen.getByText('التقارير')).toBeTruthy();
    expect(screen.getByText('الإعدادات')).toBeTruthy();
  });
});
