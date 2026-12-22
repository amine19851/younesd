import { describe, it, expect, beforeEach, vi } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DisplaySettings from '../DisplaySettings';
import { useStore } from '../../../../store/useStore';

describe('DisplaySettings Component', () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.className = '';
    document.documentElement.style.zoom = '';
    delete (window as unknown as { electron?: unknown }).electron;
  });

  it('renders display settings page with controls and live preview', () => {
    render(<DisplaySettings />);

    expect(screen.getByText('إعدادات الشاشة ومقاسات العرض')).toBeInTheDocument();
    expect(screen.getByText('نسبة تحجيم الواجهة (UI Zoom)')).toBeInTheDocument();
    expect(screen.getByText('نمط نافذة البرنامج (Window Mode)')).toBeInTheDocument();
    expect(screen.getByText('كثافة شبكة الأصناف (POS Grid Density)')).toBeInTheDocument();
    expect(
      screen.getByText(/معاينة حية لمقاسات الأزرار والخطوط بالنسبة المحددة/)
    ).toBeInTheDocument();
  });

  it('adjusts zoom via presets and reset defaults', () => {
    render(<DisplaySettings />);

    expect(screen.getByTestId('zoom-display-value')).toHaveTextContent('100%');

    // Click 80% preset
    const preset80 = screen.getByText('80% (شاشات صغيرة)');
    fireEvent.click(preset80);

    expect(screen.getByTestId('zoom-display-value')).toHaveTextContent('80%');
    expect(document.documentElement.style.zoom).toBe('0.8');

    // Click reset to defaults button
    const resetBtn = screen.getByText('استعادة القياس الافتراضي (100%)');
    fireEvent.click(resetBtn);

    expect(screen.getByTestId('zoom-display-value')).toHaveTextContent('100%');
    expect(document.documentElement.style.zoom).toBe('1');
  });

  it('changes window mode and updates display config', () => {
    render(<DisplaySettings />);

    // Click fullscreen kiosk mode card
    const kioskText = screen.getByText('ملء الشاشة الكامل (Kiosk POS)');
    fireEvent.click(kioskText);

    let saved = JSON.parse(localStorage.getItem('pos_display_config') || '{}');
    expect(saved.windowMode).toBe('fullscreen');

    // Click windowed mode
    const windowedText = screen.getByText('نافذة عادية (Windowed)');
    fireEvent.click(windowedText);

    saved = JSON.parse(localStorage.getItem('pos_display_config') || '{}');
    expect(saved.windowMode).toBe('windowed');
  });

  it('toggles grid density cards between auto, compact, and comfortable', () => {
    render(<DisplaySettings />);

    // Click compact density
    const compactText = screen.getByText('شبكة مكثفة (Compact)');
    fireEvent.click(compactText);

    let saved = JSON.parse(localStorage.getItem('pos_display_config') || '{}');
    expect(saved.gridDensity).toBe('compact');

    // Click comfortable density
    const comfortableText = screen.getByText('شبكة مريحة (Touch POS)');
    fireEvent.click(comfortableText);

    saved = JSON.parse(localStorage.getItem('pos_display_config') || '{}');
    expect(saved.gridDensity).toBe('comfortable');
  });

  it('toggles product images and compact dialogs', () => {
    render(<DisplaySettings />);

    const imageCheckbox = screen.getByLabelText(/عرض صور المنتجات في شاشة البيع/i);
    expect(imageCheckbox).toBeChecked();

    // Toggle off
    fireEvent.click(imageCheckbox);
    expect(imageCheckbox).not.toBeChecked();

    const saved = JSON.parse(localStorage.getItem('pos_display_config') || '{}');
    expect(saved.showProductImages).toBe(false);

    // Toggle compact dialogs
    const dialogCheckbox = screen.getByLabelText(
      /النمط المضغوط للنوافذ المنبثقة \(Compact Modals\)/i
    );
    expect(dialogCheckbox).not.toBeChecked();

    fireEvent.click(dialogCheckbox);
    expect(dialogCheckbox).toBeChecked();
    expect(document.body.classList.contains('pos-modal-compact')).toBe(true);
  });

  it('switches POS Enter key checkout mode between two_step and instant', async () => {
    const saveSettingsMock = vi.fn().mockImplementation(async (patch: Record<string, unknown>) => {
      useStore.setState(prev => ({
        settings: { ...prev.settings, ...patch },
      }));
    });
    useStore.setState({
      settings: { ...useStore.getState().settings, posEnterCheckoutMode: 'two_step' },
      saveSettings: saveSettingsMock as never,
    });

    render(<DisplaySettings />);
    expect(screen.getByText('سلوك مفتاح الإدخال (Enter) في شاشة البيع')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('enter-mode-instant'));
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ posEnterCheckoutMode: 'instant' });
    });

    fireEvent.click(screen.getByTestId('enter-mode-two-step'));
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ posEnterCheckoutMode: 'two_step' });
    });
  });
});
