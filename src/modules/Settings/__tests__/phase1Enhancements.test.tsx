import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { parseSettings, sanitizeSettingsForServer, DEFAULT_SETTINGS } from '../parseSettings';
import { SettingsLayout } from '../SettingsLayout';
import HardwareSettings from '../pages/HardwareSettings';
import { EscposBuilder } from '../../../core/hardware/escpos';
import { useStore } from '../../../store/useStore';
import { SettingsAPI } from '../../../api/client';

describe('Phase 1 Frontend Enhancements', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    useStore.setState({
      currentUser: null,
      settings: { ...DEFAULT_SETTINGS },
    });
  });

  it('keeps geminiApiKey out of client parsed state while allowing server submission and updating _secrets', async () => {
    const parsed = parseSettings({
      geminiApiKey: 'AIzaSyShouldNeverRemain',
      storeName: 'سوبر بوس',
    });
    expect(parsed.geminiApiKey).toBe('');
    expect(parsed.storeName).toBe('سوبر بوس');

    const sanitized = sanitizeSettingsForServer({ geminiApiKey: 'AIzaSySecret123' });
    expect(sanitized.geminiApiKey).toBe('AIzaSySecret123');

    vi.spyOn(SettingsAPI, 'saveSettings').mockResolvedValue({
      success: true,
      message: 'Settings saved successfully',
    });

    const res = await useStore.getState().saveSettings({ geminiApiKey: 'AIzaSySecret123' });
    expect(res.success).toBe(true);
    const updatedSettings = useStore.getState().settings;
    expect(updatedSettings.geminiApiKey).toBe('');
    expect((updatedSettings._secrets as Record<string, boolean>)?.geminiApiKey_set).toBe(true);
  });

  it('hides restricted admin/manager tabs for cashier users in SettingsLayout', () => {
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'كاشير صباحي',
        role: { id: 1, name: 'cashier', permissions: ['sale:create'] },
      },
    });

    render(<SettingsLayout />);

    expect(screen.getAllByText('إعدادات المتجر').length).toBeGreaterThan(0);
    expect(screen.getByText('الأجهزة والطابعات')).toBeInTheDocument();
    expect(screen.queryByText('النسخ الاحتياطي')).not.toBeInTheDocument();
    expect(screen.queryByText('المستخدمون والصلاحيات')).not.toBeInTheDocument();
    expect(screen.queryByText('الذكاء الاصطناعي و OCR')).not.toBeInTheDocument();
  });

  it('bands tall ESC/POS raster images into chunks <= 256px height', () => {
    const width = 384;
    const height = 600;
    const rgba = new Uint8ClampedArray(width * height * 4);
    rgba.fill(255);

    const builder = new EscposBuilder();
    builder.fromRgba(rgba, width, height);
    const bytes = builder.build();

    // Count GS v 0 headers (0x1d, 0x76, 0x30, 0x00)
    let gsV0Count = 0;
    for (let i = 0; i <= bytes.length - 4; i++) {
      if (
        bytes[i] === 0x1d &&
        bytes[i + 1] === 0x76 &&
        bytes[i + 2] === 0x30 &&
        bytes[i + 3] === 0x00
      ) {
        gsV0Count++;
      }
    }
    // 600px height / 256px slice => 3 bands (256 + 256 + 88)
    expect(gsV0Count).toBe(3);
  });

  it('shows USB printer pairing button and Arabic raster warning in HardwareSettings', () => {
    render(<HardwareSettings />);

    fireEvent.click(screen.getByText('طابعة محلية (USB)'));
    expect(screen.getByTestId('pair-usb-printer-btn')).toBeInTheDocument();
    expect(screen.getByText(/معظم الطابعات الحرارية تطبع النص العربي/)).toBeInTheDocument();
  });

  it('disables HardwareSettings save button when logged-in user role is non-admin', () => {
    useStore.setState({
      currentUser: {
        id: 2,
        fullName: 'Manager',
        role: { id: 2, name: 'manager', permissions: [] },
      },
    });
    render(<HardwareSettings />);
    expect(screen.getByRole('button', { name: 'حفظ إعدادات الأجهزة' })).toBeDisabled();
  });
});
