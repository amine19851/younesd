import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import HardwareSettings from '../HardwareSettings';
import { useStore } from '../../../../store/useStore';
import { apiFetch } from '../../../../api/client';
import toast from 'react-hot-toast';
import { DEFAULT_SETTINGS } from '../../parseSettings';
import { posSounds } from '../../../../shared/utils/audioUtils';

vi.mock('../../../../api/client', () => ({
  apiFetch: vi.fn(),
}));

vi.mock('../../../../shared/utils/audioUtils', () => ({
  posSounds: {
    playAdd: vi.fn(),
    playSuccess: vi.fn(),
    playError: vi.fn(),
    setProfile: vi.fn(),
    setVolume: vi.fn(),
    setBarcodeSoundEnabled: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => {
  const toastFn = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).success = vi.fn();
  (
    toastFn as unknown as { success: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> }
  ).error = vi.fn();
  return {
    default: toastFn,
  };
});

describe('HardwareSettings', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        paperSize: '80mm',
        printMode: 'browser',
        printerIp: '192.168.1.100',
        printerPort: 9100,
        autoPrintInvoice: false,
        autoOpenDrawer: false,
        barcodeSound: true,
      },
    });
  });

  it('renders hardware settings page with default values', () => {
    render(<HardwareSettings />);
    expect(screen.getByText('الأجهزة والطابعات')).toBeInTheDocument();
    expect(screen.getByText('حجم ورق الطباعة')).toBeInTheDocument();
    expect(screen.getByText('وضع الطباعة')).toBeInTheDocument();
    expect(screen.getByTestId('barcode-sound-checkbox')).toBeChecked();
    expect(screen.getByTestId('open-customer-display-btn')).toBeInTheDocument();
  });

  it('network mode: sends valid base64 data to /api/hardware/print and shows success toast when res.success is true', async () => {
    (apiFetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: true,
      message: 'تم إرسال أمر الطباعة بنجاح',
    });

    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        printMode: 'escpos_network',
        printerIp: '192.168.1.200',
        printerPort: 9100,
      },
    });

    render(<HardwareSettings />);

    const testPrintBtn = screen.getByRole('button', { name: /طباعة تجريبية/i });
    fireEvent.click(testPrintBtn);

    await waitFor(() => {
      expect(apiFetch).toHaveBeenCalledTimes(1);
    });

    const calls = (apiFetch as unknown as { mock: { calls: [string, RequestInit][] } }).mock.calls;
    const firstCall = calls[0];
    expect(firstCall).toBeDefined();
    const [url, options] = firstCall!;
    expect(url).toBe('/api/hardware/print');
    expect(options.method).toBe('POST');

    const body = JSON.parse(options.body as string);
    expect(body.ip).toBe('192.168.1.200');
    expect(body.port).toBe(9100);
    expect(body.encoding).toBe('base64');
    expect(typeof body.data).toBe('string');

    // Assert data is valid base64
    expect(() => atob(body.data)).not.toThrow();
    const decoded = atob(body.data);
    expect(decoded).toContain('TEST PRINT - SUPERPOS');

    // Success toast shown
    expect(toast.success).toHaveBeenCalledWith('تم إرسال أمر الطباعة بنجاح');
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('network mode: displays res.error in error toast on test print failure', async () => {
    (apiFetch as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      success: false,
      error: 'الطابعة لا تستجيب على المنفذ 9100',
    });

    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        printMode: 'escpos_network',
        printerIp: '192.168.1.200',
        printerPort: 9100,
      },
    });

    render(<HardwareSettings />);

    const testPrintBtn = screen.getByRole('button', { name: /طباعة تجريبية/i });
    fireEvent.click(testPrintBtn);

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith('الطابعة لا تستجيب على المنفذ 9100');
    });

    expect(toast.success).not.toHaveBeenCalled();
  });

  it('renders arabicRasterMode checkbox and toggles setting', () => {
    useStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        arabicRasterMode: false,
      },
    });

    render(<HardwareSettings />);

    const rasterCheckbox = screen.getByLabelText(/طباعة النصوص العربية بنمط الرسوم النقطية/i);
    expect(rasterCheckbox).not.toBeChecked();

    fireEvent.click(rasterCheckbox);
    expect(rasterCheckbox).toBeChecked();
  });

  it('plays scan sound when test barcode sound button is clicked', () => {
    render(<HardwareSettings />);

    const testSoundBtn = screen.getByTestId('test-barcode-sound-btn');
    fireEvent.click(testSoundBtn);

    expect(posSounds.playAdd).toHaveBeenCalledTimes(1);
  });

  it('AUD-360-1: updates sound profile, volume slider, and triggers error/success preview chimes', () => {
    render(<HardwareSettings />);

    const profileSelect = screen.getByTestId('sound-profile-select') as HTMLSelectElement;
    expect(profileSelect.value).toBe('zebra-laser');
    fireEvent.change(profileSelect, { target: { value: 'industrial-warehouse' } });
    expect(posSounds.setProfile).toHaveBeenCalledWith('industrial-warehouse');

    const volSlider = screen.getByTestId('sound-volume-slider') as HTMLInputElement;
    expect(screen.getByTestId('sound-volume-value').textContent).toBe('85%');
    fireEvent.change(volSlider, { target: { value: '95' } });
    expect(screen.getByTestId('sound-volume-value').textContent).toBe('95%');
    expect(posSounds.setVolume).toHaveBeenCalledWith(0.95);

    fireEvent.click(screen.getByTestId('test-sound-error-btn'));
    expect(posSounds.playError).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('test-sound-success-btn'));
    expect(posSounds.playSuccess).toHaveBeenCalledTimes(1);
  });

  it('opens customer display in new window when button is clicked', () => {
    const windowOpenSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(<HardwareSettings />);

    const openBtn = screen.getByTestId('open-customer-display-btn');
    fireEvent.click(openBtn);

    expect(windowOpenSpy).toHaveBeenCalledWith(
      '/customer-display',
      'CustomerDisplay',
      expect.stringContaining('width=1024')
    );

    windowOpenSpy.mockRestore();
  });

  it('renders scale settings and decodes scale test barcode correctly', () => {
    useStore.setState({
      products: [
        {
          id: 'prod-scale-cheese',
          barcode: '00123',
          name: 'جبن ميزان تجريبي',
          buyPrice: 500,
          sellPrice: 1000,
          minStock: 5,
          shopStock: 10,
          warehouseStock: 0,
          category: 'أجبان',
        },
      ],
      settings: {
        ...DEFAULT_SETTINGS,
        scaleWeightPrefixes: '20,21',
        scalePricePrefixes: '22,23',
        scaleValidateChecksum: false,
        allowLan: false,
      },
    });

    render(<HardwareSettings />);

    expect(screen.getByText(/الميزان الإلكتروني وباركود الوزن والسعر/i)).toBeInTheDocument();
    expect(screen.getByText(/الاتصال الشبكي المحلي \(LAN Mode\)/i)).toBeInTheDocument();

    const testInput = screen.getByPlaceholderText(/أدخل باركود ميزان/i);
    const decodeBtn = screen.getByRole('button', { name: 'تفكيك' });

    // Test with barcode 2100123005000 (item 00123, 500g = 0.5kg)
    fireEvent.change(testInput, { target: { value: '2100123005000' } });
    fireEvent.click(decodeBtn);

    expect(screen.getByText(/نجاح التفكيك/i)).toBeInTheDocument();
    expect(screen.getByText(/جبن ميزان تجريبي/i)).toBeInTheDocument();
  });

  it.each([
    { ready: false, expectError: true },
    { ready: true, expectError: false },
  ])(
    'reports LAN restart result accurately when electron returns ready=$ready',
    async ({ ready, expectError }) => {
      const originalSave = useStore.getState().saveSettings;
      const originalElectron = (window as unknown as { electron?: unknown }).electron;
      const setNetworkConfig = vi.fn().mockResolvedValue({
        success: true,
        allowLan: true,
        restarted: true,
        ready,
      });
      const saveSettingsMock = vi.fn().mockResolvedValue({ success: true });
      (window as unknown as { electron?: unknown }).electron = { setNetworkConfig };
      useStore.setState({
        settings: { ...DEFAULT_SETTINGS, allowLan: false },
        saveSettings: saveSettingsMock,
      });

      let unmount = () => {};
      try {
        ({ unmount } = render(<HardwareSettings />));

        const lanCheckbox = screen.getByLabelText(/تفعيل الاستماع على الشبكة المحلية/i);
        fireEvent.click(lanCheckbox);

        const submitBtn = screen.getByRole('button', { name: /حفظ إعدادات الأجهزة/i });
        fireEvent.click(submitBtn);

        await waitFor(() => {
          expect(setNetworkConfig).toHaveBeenCalledWith({
            allowLan: true,
            restartBackend: true,
          });
        });

        await waitFor(() => {
          expect(submitBtn).not.toBeDisabled();
        });

        if (expectError) {
          expect(toast.error).toHaveBeenCalledWith(
            expect.stringContaining('تعثر في إعادة التشغيل')
          );
          expect(toast.success).not.toHaveBeenCalledWith(
            expect.stringContaining('تم تفعيل الاتصال الشبكي (LAN)')
          );
        } else {
          expect(toast.success).toHaveBeenCalledWith(
            'تم تفعيل الاتصال الشبكي (LAN) وإعادة ربط الخادم بنجاح'
          );
          expect(toast.error).not.toHaveBeenCalled();
        }
      } finally {
        unmount();
        useStore.setState({ saveSettings: originalSave });
        (window as unknown as { electron?: unknown }).electron = originalElectron;
      }
    }
  );
});
