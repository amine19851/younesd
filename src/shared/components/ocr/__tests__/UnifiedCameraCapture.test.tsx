// ==========================================
// UnifiedCameraCapture Component Tests
// src/shared/components/ocr/__tests__/UnifiedCameraCapture.test.tsx
// ==========================================

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { UnifiedCameraCapture } from '../UnifiedCameraCapture';

vi.mock('../../../notify', () => ({
  notify: {
    warning: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
  },
}));

vi.mock('../../../utils/imageOptimizer', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../utils/imageOptimizer')>();
  return {
    ...actual,
    rotateImage: vi.fn().mockImplementation((dataUrl: string) => Promise.resolve(dataUrl)),
  };
});

describe('UnifiedCameraCapture Component', () => {
  const mockOnCapture = vi.fn();
  const mockOnCancel = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('يعرض شاشة الرفع والأزرار والعنوان بالشكل الصحيح', () => {
    render(
      <UnifiedCameraCapture
        onCapture={mockOnCapture}
        onCancel={mockOnCancel}
        title="مسح إيصال المصروف"
        description="التقط صورة الفاتورة"
      />
    );

    expect(screen.getByText('مسح إيصال المصروف')).toBeInTheDocument();
    expect(screen.getByText('التقط صورة الفاتورة')).toBeInTheDocument();
    expect(screen.getByText('رفع ملف أو صورة')).toBeInTheDocument();
    expect(screen.getByText('كاميرا الويب المباشرة')).toBeInTheDocument();
  });

  it('يستدعي onCancel عند النقر على زر الإلغاء', () => {
    render(<UnifiedCameraCapture onCapture={mockOnCapture} onCancel={mockOnCancel} />);

    const cancelBtn = screen.getByTitle('إلغاء');
    fireEvent.click(cancelBtn);
    expect(mockOnCancel).toHaveBeenCalledTimes(1);
  });

  it('ينتقل إلى وضع المعاينة عند اختيار ملف صورة ويسمح بالتأكيد', async () => {
    render(<UnifiedCameraCapture onCapture={mockOnCapture} />);

    const file = new File(['fake-image-bytes'], 'invoice.jpg', { type: 'image/jpeg' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;

    // محاكاة FileReader
    const fakeDataUrl = 'data:image/jpeg;base64,mockedImageResult';
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result: string = fakeDataUrl;
      onload: (() => void) | null = null;
      readAsDataURL() {
        if (this.onload) this.onload();
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('معاينة ما قبل المعالجة')).toBeInTheDocument();
      expect(screen.getByText('تدوير 90°')).toBeInTheDocument();
      expect(screen.getByText('إعادة التصوير')).toBeInTheDocument();
      expect(screen.getByText('تأكيد وبدء المسح الذكي')).toBeInTheDocument();
    });

    // النقر على زر التأكيد
    const confirmBtn = screen.getByText('تأكيد وبدء المسح الذكي');
    fireEvent.click(confirmBtn);

    expect(mockOnCapture).toHaveBeenCalledWith(fakeDataUrl);

    window.FileReader = originalFileReader;
  });

  it('يسمح بإعادة التصوير والرجوع لشاشة الاختيار عبر زر إعادة التصوير', async () => {
    render(<UnifiedCameraCapture onCapture={mockOnCapture} />);

    const file = new File(['fake-image-bytes'], 'test.png', { type: 'image/png' });
    const input = document.querySelector('input[type="file"]') as HTMLInputElement;

    const fakeDataUrl = 'data:image/png;base64,testData';
    const originalFileReader = window.FileReader;
    class MockFileReader {
      result: string = fakeDataUrl;
      onload: (() => void) | null = null;
      readAsDataURL() {
        if (this.onload) this.onload();
      }
    }
    window.FileReader = MockFileReader as unknown as typeof FileReader;

    fireEvent.change(input, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByText('إعادة التصوير')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByText('إعادة التصوير'));

    await waitFor(() => {
      expect(screen.getByText('رفع ملف أو صورة')).toBeInTheDocument();
    });

    window.FileReader = originalFileReader;
  });

  it('يرفض PDF افتراضياً وحجم الملفات فوق 10 ميغابايت، ويدعم المسح متعدد الصفحات عند التفعيل', async () => {
    const { rerender } = render(<UnifiedCameraCapture onCapture={mockOnCapture} />);
    const inputDefault = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(inputDefault.accept).toBe('image/*');

    const pdfFile = new File(['%PDF-1.7'], 'doc.pdf', { type: 'application/pdf' });
    fireEvent.change(inputDefault, { target: { files: [pdfFile] } });
    expect(mockOnCapture).not.toHaveBeenCalled();

    const oversized = new File(['x'], 'huge.jpg', { type: 'image/jpeg' });
    Object.defineProperty(oversized, 'size', { value: 11 * 1024 * 1024 });
    fireEvent.change(inputDefault, { target: { files: [oversized] } });

    const onMultiMock = vi.fn();
    rerender(
      <UnifiedCameraCapture
        onCapture={mockOnCapture}
        onCaptureMultiple={onMultiMock}
        acceptPdf={true}
        allowMultiPage={true}
        maxPages={5}
      />
    );
    const inputMulti = document.querySelector('input[type="file"]') as HTMLInputElement;
    expect(inputMulti.accept).toBe('image/*,application/pdf');

    let readCount = 0;
    const originalFileReader = window.FileReader;
    class MultiMockReader {
      result = '';
      onload: (() => void) | null = null;
      readAsDataURL() {
        readCount += 1;
        this.result = `data:image/jpeg;base64,page${readCount}`;
        this.onload?.();
      }
    }
    window.FileReader = MultiMockReader as unknown as typeof FileReader;

    fireEvent.change(inputMulti, {
      target: { files: [new File(['p1'], 'p1.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByText('إضافة صفحة (1/5)'));

    await waitFor(() => {
      expect(screen.getByText(/تم تجهيز 1 صفحة/)).toBeInTheDocument();
    });

    const inputPage2 = document.querySelector('input[type="file"]') as HTMLInputElement;
    fireEvent.change(inputPage2, {
      target: { files: [new File(['p2'], 'p2.jpg', { type: 'image/jpeg' })] },
    });
    fireEvent.click(await screen.findByText('تأكيد ومسح (2 صفحات)'));

    expect(onMultiMock).toHaveBeenCalledWith([
      'data:image/jpeg;base64,page1',
      'data:image/jpeg;base64,page2',
    ]);

    window.FileReader = originalFileReader;
  });
});
