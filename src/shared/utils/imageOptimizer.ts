/**
 * Intelligent Image Optimizer for OCR & Document Scanning
 * src/shared/utils/imageOptimizer.ts
 *
 * Pre-processes, resizes, rotates, and compresses camera and file captures
 * directly on the client side before sending them to Gemini Vision OCR endpoints.
 */

import { getBase64SizeInBytes, formatBytesArabic } from '../../utils/imageCompression';

export const MAX_CLIENT_OCR_BYTES = 10 * 1024 * 1024; // 10 MB

export type OcrDocumentPreset = 'invoice' | 'receipt' | 'label';

export const OCR_PRESET_CONFIGS: Record<
  OcrDocumentPreset,
  { maxWidth: number; maxHeight: number; quality: number; enhanceContrast: boolean }
> = {
  invoice: { maxWidth: 2200, maxHeight: 3000, quality: 0.86, enhanceContrast: false },
  receipt: { maxWidth: 1800, maxHeight: 2400, quality: 0.84, enhanceContrast: true },
  label: { maxWidth: 1600, maxHeight: 1600, quality: 0.82, enhanceContrast: false },
};

export interface OcrOptimizationOptions {
  preset?: OcrDocumentPreset;
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  mimeType?: 'image/jpeg' | 'image/webp';
  enhanceContrast?: boolean;
}

export interface OptimizedOcrImage {
  dataUrl: string;
  base64Data: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
  formattedSize: string;
}

/**
 * Strips data URL prefix (e.g., 'data:image/jpeg;base64,') to extract raw base64 and mime type.
 */
export function stripBase64Prefix(dataUrl: string): { base64Data: string; mimeType: string } {
  if (!dataUrl) return { base64Data: '', mimeType: 'image/jpeg' };

  if (dataUrl.includes(';base64,')) {
    const parts = dataUrl.split(';base64,');
    const mimeMatch = parts[0]?.match(/data:(.*?)$/);
    const mimeType = mimeMatch && mimeMatch[1] ? mimeMatch[1] : 'image/jpeg';
    return {
      base64Data: parts[1] || '',
      mimeType,
    };
  }

  return {
    base64Data: dataUrl,
    mimeType: 'image/jpeg',
  };
}

/**
 * Rotates an image Data URL by 90, 180, or 270 degrees clockwise.
 */
export async function rotateImage(dataUrl: string, degrees: 90 | 180 | 270 = 90): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return dataUrl;
  }

  return new Promise<string>(resolve => {
    let isSettled = false;
    const safeResolve = (res: string) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(safetyTimer);
      resolve(res);
    };

    // Safety fallback for jsdom or unresolvable buffers
    const safetyTimer = setTimeout(() => {
      safeResolve(dataUrl);
    }, 300);

    const img = new Image();

    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          safeResolve(dataUrl);
          return;
        }

        const isSideways = degrees === 90 || degrees === 270;
        canvas.width = isSideways ? img.naturalHeight || img.height : img.naturalWidth || img.width;
        canvas.height = isSideways
          ? img.naturalWidth || img.width
          : img.naturalHeight || img.height;

        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate((degrees * Math.PI) / 180);
        ctx.drawImage(
          img,
          -(img.naturalWidth || img.width) / 2,
          -(img.naturalHeight || img.height) / 2
        );

        safeResolve(canvas.toDataURL('image/jpeg', 0.85));
      } catch {
        safeResolve(dataUrl);
      }
    };

    img.onerror = () => safeResolve(dataUrl);
    img.src = dataUrl;
  });
}

/**
 * Optimizes an image File or Base64 Data URL for high-accuracy OCR processing:
 * - Resizes large images to max 1600x1600 (ideal for Gemini Vision text recognition)
 * - Compresses with quality 0.82 to dramatically reduce transfer latency (< 300KB)
 * - Generates both full Data URL and clean Base64 payload
 */
export async function optimizeOcrImage(
  source: File | string,
  options: OcrOptimizationOptions = {}
): Promise<OptimizedOcrImage> {
  const presetCfg = options.preset ? OCR_PRESET_CONFIGS[options.preset] : undefined;
  const maxWidth = options.maxWidth ?? presetCfg?.maxWidth ?? 1600;
  const maxHeight = options.maxHeight ?? presetCfg?.maxHeight ?? 1600;
  const quality = options.quality ?? presetCfg?.quality ?? 0.82;
  const mimeType = options.mimeType ?? 'image/jpeg';
  const enhanceContrast = options.enhanceContrast ?? presetCfg?.enhanceContrast ?? false;

  if (source instanceof File && source.size > MAX_CLIENT_OCR_BYTES) {
    throw new Error('حجم الملف يتجاوز الحد المسموح به (10 ميغابايت). يرجى تصغير الملف أو تقسيمه.');
  }

  let rawDataUrl: string;

  if (typeof source === 'string') {
    rawDataUrl = source;
  } else {
    // Read File to Data URL
    rawDataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = e => resolve((e.target?.result as string) || '');
      reader.onerror = err => reject(err);
      reader.readAsDataURL(source);
    });
  }

  // Fallback for non-browser environment or non-image content
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !rawDataUrl.startsWith('data:image/')
  ) {
    const { base64Data, mimeType: extractedMime } = stripBase64Prefix(rawDataUrl);
    const sizeBytes = getBase64SizeInBytes(rawDataUrl);
    if (sizeBytes > MAX_CLIENT_OCR_BYTES) {
      throw new Error('حجم الملف يتجاوز الحد المسموح به (10 ميغابايت).');
    }
    return {
      dataUrl: rawDataUrl,
      base64Data,
      mimeType: extractedMime,
      width: 0,
      height: 0,
      sizeBytes,
      formattedSize: formatBytesArabic(sizeBytes),
    };
  }

  return new Promise<OptimizedOcrImage>(resolve => {
    let isSettled = false;
    const safeResolve = (res: OptimizedOcrImage) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(safetyTimer);
      resolve(res);
    };

    const safetyTimeoutMs =
      (typeof process !== 'undefined' && process.env?.NODE_ENV === 'test') ||
      (typeof import.meta !== 'undefined' && import.meta.env?.MODE === 'test')
        ? 80
        : 1500;
    const safetyTimer = setTimeout(() => {
      const { base64Data, mimeType: extractedMime } = stripBase64Prefix(rawDataUrl);
      const sizeBytes = getBase64SizeInBytes(rawDataUrl);
      safeResolve({
        dataUrl: rawDataUrl,
        base64Data,
        mimeType: extractedMime,
        width: 0,
        height: 0,
        sizeBytes,
        formattedSize: formatBytesArabic(sizeBytes),
      });
    }, safetyTimeoutMs);

    const img = new Image();

    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width <= 0) width = 1200;
        if (height <= 0) height = 1200;

        // Maintain aspect ratio while bounding within maxWidth & maxHeight
        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          const { base64Data, mimeType: extractedMime } = stripBase64Prefix(rawDataUrl);
          const sizeBytes = getBase64SizeInBytes(rawDataUrl);
          safeResolve({
            dataUrl: rawDataUrl,
            base64Data,
            mimeType: extractedMime,
            width,
            height,
            sizeBytes,
            formattedSize: formatBytesArabic(sizeBytes),
          });
          return;
        }

        // Fill white background for JPEG exports
        if (mimeType === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
        }

        if (enhanceContrast && 'filter' in ctx) {
          try {
            ctx.filter = 'contrast(1.18) brightness(1.03)';
          } catch {
            /* ignore unsupported filter in jsdom */
          }
        }

        ctx.drawImage(img, 0, 0, width, height);

        if (enhanceContrast && 'filter' in ctx) {
          try {
            ctx.filter = 'none';
          } catch {
            /* ignore */
          }
        }

        const optimizedDataUrl = canvas.toDataURL(mimeType, quality);
        const { base64Data, mimeType: finalMime } = stripBase64Prefix(optimizedDataUrl);
        const sizeBytes = getBase64SizeInBytes(optimizedDataUrl);

        safeResolve({
          dataUrl: optimizedDataUrl,
          base64Data,
          mimeType: finalMime,
          width,
          height,
          sizeBytes,
          formattedSize: formatBytesArabic(sizeBytes),
        });
      } catch {
        const { base64Data, mimeType: extractedMime } = stripBase64Prefix(rawDataUrl);
        const sizeBytes = getBase64SizeInBytes(rawDataUrl);
        safeResolve({
          dataUrl: rawDataUrl,
          base64Data,
          mimeType: extractedMime,
          width: img.width || 0,
          height: img.height || 0,
          sizeBytes,
          formattedSize: formatBytesArabic(sizeBytes),
        });
      }
    };

    img.onerror = () => {
      const { base64Data, mimeType: extractedMime } = stripBase64Prefix(rawDataUrl);
      const sizeBytes = getBase64SizeInBytes(rawDataUrl);
      safeResolve({
        dataUrl: rawDataUrl,
        base64Data,
        mimeType: extractedMime,
        width: 0,
        height: 0,
        sizeBytes,
        formattedSize: formatBytesArabic(sizeBytes),
      });
    };

    img.src = rawDataUrl;
  });
}
