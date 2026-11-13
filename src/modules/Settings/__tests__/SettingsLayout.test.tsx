import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { SettingsLayout } from '../SettingsLayout';

describe('SettingsLayout', () => {
  it('renders all navigation items', () => {
    render(<SettingsLayout />);
    expect(screen.getAllByText('إعدادات المتجر')[0]).toBeTruthy();
    expect(screen.getAllByText('الضرائب والرسوم')[0]).toBeTruthy();
    expect(screen.getByText('الأجهزة والطابعات')).toBeTruthy();
    expect(screen.getByText('الورديات والصلاحيات')).toBeTruthy();
    expect(screen.getByText('الشاشة والعرض')).toBeTruthy();
  });

  it('navigates between tabs', () => {
    render(<SettingsLayout />);

    // Initially profile is shown
    expect(screen.getByText('إعدادات المتجر', { selector: 'h2' })).toBeTruthy();

    // Click on Taxes
    fireEvent.click(screen.getByText('الضرائب والرسوم', { selector: 'span' }));

    // Taxes page should be shown
    expect(screen.getByText('الضرائب والرسوم', { selector: 'h2' })).toBeTruthy();

    // Click on Display settings tab
    fireEvent.click(screen.getByText('الشاشة والعرض', { selector: 'span' }));
    expect(screen.getByText('إعدادات الشاشة ومقاسات العرض', { selector: 'h2' })).toBeTruthy();
  });
});
