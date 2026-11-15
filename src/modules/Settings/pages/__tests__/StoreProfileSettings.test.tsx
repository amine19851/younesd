import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import StoreProfileSettings from '../StoreProfileSettings';
import { useStore } from '../../../../store/useStore';

describe('StoreProfileSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: {
        ...useStore.getState().settings,
        storeName: 'سوبرماركت يونس للخدمة',
        storePhone: '0555123456',
        showLogoOnInvoice: false,
      },
    });
  });

  it('renders store profile inputs with store state', () => {
    useStore.setState({
      settings: {
        ...useStore.getState().settings,
        storeName: 'سوبرماركت يونس للخدمة',
        storePhone: '0555123456',
        showLogoOnInvoice: true,
      },
    });

    render(<StoreProfileSettings />);

    expect(screen.getByDisplayValue('سوبرماركت يونس للخدمة')).toBeInTheDocument();
    expect(screen.getByDisplayValue('0555123456')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /حفظ بيانات المتجر/i })).toBeInTheDocument();
    expect(screen.getByTestId('show-logo-checkbox')).toBeChecked();
    expect(screen.getByTestId('receipt-header-preview')).toHaveTextContent('سوبرماركت يونس للخدمة');
  });

  it('submits updated store profile values via saveSettings', async () => {
    const saveSpy = vi.fn().mockResolvedValue({ success: true });
    useStore.setState({
      settings: {
        ...useStore.getState().settings,
        showLogoOnInvoice: false,
      },
      saveSettings: saveSpy,
    });

    render(<StoreProfileSettings />);

    const nameInput = screen.getByPlaceholderText(/سوبر ماركت يونس/i);
    fireEvent.change(nameInput, { target: { value: 'سوبر ماركت السلام' } });

    const logoCheckbox = screen.getByTestId('show-logo-checkbox');
    expect(logoCheckbox).not.toBeChecked();
    fireEvent.click(logoCheckbox);
    expect(logoCheckbox).toBeChecked();

    const submitBtn = screen.getByRole('button', { name: /حفظ بيانات المتجر/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          storeName: 'سوبر ماركت السلام',
          showLogoOnInvoice: true,
        })
      );
    });
  });

  it('reverts form values to store settings when saveSettings fails', async () => {
    useStore.setState({
      settings: {
        ...useStore.getState().settings,
        storeName: 'الاسم القديم المحفوظ',
        showLogoOnInvoice: false,
      },
      saveSettings: vi.fn().mockResolvedValue({ success: false, error: 'Network failure' }),
    });

    render(<StoreProfileSettings />);

    const nameInput = screen.getByPlaceholderText(/سوبر ماركت يونس/i);
    fireEvent.change(nameInput, { target: { value: 'اسم جديد لم يحفظ' } });
    expect(nameInput).toHaveValue('اسم جديد لم يحفظ');

    const submitBtn = screen.getByRole('button', { name: /حفظ بيانات المتجر/i });
    fireEvent.click(submitBtn);

    await waitFor(() => {
      // Reverted to store value
      expect(nameInput).toHaveValue('الاسم القديم المحفوظ');
    });
  });
});
