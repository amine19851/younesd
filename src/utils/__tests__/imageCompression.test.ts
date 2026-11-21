import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { compressImageFile, getBase64SizeInBytes, formatBytesArabic } from '../imageCompression';

describe('imageCompression utility', () => {
  describe('getBase64SizeInBytes', () => {
    it('returns 0 for empty or invalid string', () => {
      expect(getBase64SizeInBytes('')).toBe(0);
    });

    it('calculates approximate bytes for a valid base64 data URL', () => {
      // 4 base64 chars = 3 bytes
      const simple = 'data:image/jpeg;base64,QUJD'; // "ABC" = 3 bytes
      expect(getBase64SizeInBytes(simple)).toBe(3);
    });

    it('handles padding characters appropriately', () => {
      const padded = 'data:image/jpeg;base64,QUE=='; // "A" + 2 padding = 1 byte
      expect(getBase64SizeInBytes(padded)).toBe(1);
    });
  });

  describe('formatBytesArabic', () => {
    it('formats bytes, kilobytes, and megabytes in Arabic correctly', () => {
      expect(formatBytesArabic(0)).toBe('0 بايت');
      expect(formatBytesArabic(500)).toBe('500 بايت');
      expect(formatBytesArabic(1536)).toBe('1.5 ك.ب');
      expect(formatBytesArabic(2 * 1024 * 1024)).toBe('2.00 م.ب');
    });
  });

  describe('compressImageFile', () => {
    let originalImage: typeof Image;
    let originalCreateElement: typeof document.createElement;

    beforeEach(() => {
      originalImage = window.Image;
      originalCreateElement = document.createElement;
    });

    afterEach(() => {
      window.Image = originalImage;
      document.createElement = originalCreateElement;
      vi.restoreAllMocks();
    });

    it('falls back safely when input file is not an image', async () => {
      const textFile = new File(['hello world content'], 'test.txt', {
        type: 'text/plain',
      });
      const result = await compressImageFile(textFile);
      expect(result.dataUrl).toContain('data:text/plain;base64');
      expect(result.savingsPercentage).toBe(0);
    });

    it('falls back to raw Data URL if canvas 2D context is unavailable', async () => {
      const imageFile = new File(['fake-image-bytes'], 'test.jpg', {
        type: 'image/jpeg',
      });

      // Mock Image
      class MockImage {
        width = 1200;
        height = 800;
        naturalWidth = 1200;
        naturalHeight = 800;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_val: string) {
          setTimeout(() => this.onload?.(), 10);
        }
      }
      window.Image = MockImage as unknown as typeof Image;

      // Mock document.createElement to return canvas without 2d context
      const mockCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn().mockReturnValue(null),
        toDataURL: vi.fn(),
      };
      // @ts-expect-error mocking createElement for test
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') return mockCanvas;
        return originalCreateElement.call(document, tagName);
      });

      const result = await compressImageFile(imageFile);
      expect(result.dataUrl).toContain('data:image/jpeg;base64');
      expect(result.width).toBe(800); // Scaled width checked
    });

    it('compresses image via Canvas, resizes preserving aspect ratio, and calculates savings', async () => {
      const largePayload = 'A'.repeat(50000);
      const imageFile = new File([largePayload], 'huge.png', {
        type: 'image/png',
      });

      // Mock Image
      class MockImage {
        width = 1600;
        height = 1200;
        naturalWidth = 1600;
        naturalHeight = 1200;
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_val: string) {
          setTimeout(() => this.onload?.(), 10);
        }
      }
      window.Image = MockImage as unknown as typeof Image;

      const mockCtx = {
        fillStyle: '',
        fillRect: vi.fn(),
        drawImage: vi.fn(),
      };

      const compressedBase64 = 'data:image/jpeg;base64,' + 'B'.repeat(5000); // smaller
      const mockCanvas = {
        width: 0,
        height: 0,
        getContext: vi.fn().mockReturnValue(mockCtx),
        toDataURL: vi.fn().mockReturnValue(compressedBase64),
      };

      // @ts-expect-error mocking createElement for test
      vi.spyOn(document, 'createElement').mockImplementation((tagName: string) => {
        if (tagName === 'canvas') return mockCanvas;
        return originalCreateElement.call(document, tagName);
      });

      const result = await compressImageFile(imageFile, {
        maxWidth: 800,
        maxHeight: 800,
        quality: 0.82,
        mimeType: 'image/jpeg',
      });

      expect(mockCanvas.width).toBe(800);
      expect(mockCanvas.height).toBe(600); // 1600x1200 scaled by ratio 0.5 -> 800x600
      expect(mockCtx.fillRect).toHaveBeenCalledWith(0, 0, 800, 600);
      expect(mockCtx.drawImage).toHaveBeenCalled();
      expect(result.dataUrl).toBe(compressedBase64);
      expect(result.savingsPercentage).toBeGreaterThan(0);
    });

    it('handles image loading errors gracefully without throwing', async () => {
      const imageFile = new File(['bad-data'], 'corrupt.jpg', {
        type: 'image/jpeg',
      });

      class MockBrokenImage {
        onload: (() => void) | null = null;
        onerror: (() => void) | null = null;
        set src(_val: string) {
          setTimeout(() => this.onerror?.(), 10);
        }
      }
      window.Image = MockBrokenImage as unknown as typeof Image;

      const result = await compressImageFile(imageFile);
      expect(result.dataUrl).toContain('data:image/jpeg;base64');
      expect(result.savingsPercentage).toBe(0);
    });
  });
});
