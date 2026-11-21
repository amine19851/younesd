/**
 * Image Compression Utility for SuperPOS
 * Compresses images locally in the browser/electron client using HTMLCanvasElement.
 * Significantly reduces storage footprint in IndexedDB/SQLite and network payload during sync.
 */

export interface ImageCompressionOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  mimeType?: 'image/jpeg' | 'image/webp' | 'image/png';
}

export interface CompressionResult {
  dataUrl: string;
  originalSize: number;
  compressedSize: number;
  savingsPercentage: number;
  width: number;
  height: number;
}

/**
 * Approximate byte length of a Base64 data URL
 */
export function getBase64SizeInBytes(dataUrl: string): number {
  if (!dataUrl) return 0;
  const parts = dataUrl.split(',');
  const base64Data = parts[1] || parts[0] || '';
  if (!base64Data) return 0;
  const match = base64Data.match(/=+$/);
  const padding = match && match[0] ? match[0].length : 0;
  return Math.max(0, Math.floor((base64Data.length * 3) / 4) - padding);
}

/**
 * Format bytes to readable Arabic string
 */
export function formatBytesArabic(bytes: number): string {
  if (bytes <= 0) return '0 بايت';
  if (bytes < 1024) return `${bytes} بايت`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ك.ب`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} م.ب`;
}

/**
 * Compresses an image File using HTMLCanvasElement.
 * Safely falls back to raw FileReader data URL if Canvas is unsupported or fails.
 */
export async function compressImageFile(
  file: File,
  options: ImageCompressionOptions = {}
): Promise<CompressionResult> {
  const { maxWidth = 800, maxHeight = 800, quality = 0.82, mimeType = 'image/jpeg' } = options;

  const originalSize = file.size;

  // 1. Read file to raw Data URL
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = e => resolve((e.target?.result as string) || '');
    reader.onerror = err => reject(err);
    reader.readAsDataURL(file);
  });

  // Non-image files fallback immediately
  if (!file.type.startsWith('image/')) {
    const size = getBase64SizeInBytes(rawDataUrl);
    return {
      dataUrl: rawDataUrl,
      originalSize,
      compressedSize: size,
      savingsPercentage: 0,
      width: 0,
      height: 0,
    };
  }

  // 2. Load into Image object
  return new Promise<CompressionResult>(resolve => {
    let isSettled = false;
    const safeResolve = (res: CompressionResult) => {
      if (isSettled) return;
      isSettled = true;
      clearTimeout(safetyTimer);
      resolve(res);
    };

    // Safety timer: fall back safely if Image decoding never resolves (e.g. jsdom or corrupt buffer)
    const safetyTimer = setTimeout(() => {
      const compressedSize = getBase64SizeInBytes(rawDataUrl);
      safeResolve({
        dataUrl: rawDataUrl,
        originalSize,
        compressedSize,
        savingsPercentage: 0,
        width: 0,
        height: 0,
      });
    }, 250);

    const ImageConstructor =
      typeof window !== 'undefined'
        ? window.Image
        : (globalThis as unknown as { Image?: typeof Image }).Image;

    if (!ImageConstructor) {
      const compressedSize = getBase64SizeInBytes(rawDataUrl);
      safeResolve({
        dataUrl: rawDataUrl,
        originalSize,
        compressedSize,
        savingsPercentage: 0,
        width: 0,
        height: 0,
      });
      return;
    }

    const img = new ImageConstructor();

    img.onload = () => {
      try {
        let width = img.naturalWidth || img.width;
        let height = img.naturalHeight || img.height;

        if (width <= 0) width = 800;
        if (height <= 0) height = 800;

        // Calculate aspect-ratio preserved dimensions
        if (width > maxWidth || height > maxHeight) {
          const ratio = Math.min(maxWidth / width, maxHeight / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        const canvas = typeof document !== 'undefined' ? document.createElement('canvas') : null;

        if (!canvas) {
          const compressedSize = getBase64SizeInBytes(rawDataUrl);
          safeResolve({
            dataUrl: rawDataUrl,
            originalSize,
            compressedSize,
            savingsPercentage: 0,
            width,
            height,
          });
          return;
        }

        canvas.width = width;
        canvas.height = height;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          // Fallback if Canvas 2D is unsupported in current environment (e.g., raw jsdom)
          const compressedSize = getBase64SizeInBytes(rawDataUrl);
          safeResolve({
            dataUrl: rawDataUrl,
            originalSize,
            compressedSize,
            savingsPercentage: 0,
            width,
            height,
          });
          return;
        }

        // Draw white background for transparent images when converting to JPEG
        if (mimeType === 'image/jpeg') {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
        }

        ctx.drawImage(img, 0, 0, width, height);
        const compressedDataUrl = canvas.toDataURL(mimeType, quality);
        const compressedSize = getBase64SizeInBytes(compressedDataUrl);
        const savingsPercentage =
          originalSize > 0 && compressedSize < originalSize
            ? Math.round(((originalSize - compressedSize) / originalSize) * 100)
            : 0;

        safeResolve({
          dataUrl: compressedDataUrl,
          originalSize,
          compressedSize,
          savingsPercentage,
          width,
          height,
        });
      } catch {
        // Fallback on any canvas/export exception
        const compressedSize = getBase64SizeInBytes(rawDataUrl);
        safeResolve({
          dataUrl: rawDataUrl,
          originalSize,
          compressedSize,
          savingsPercentage: 0,
          width: img.width || 0,
          height: img.height || 0,
        });
      }
    };

    img.onerror = () => {
      // Fallback if image loading fails
      const compressedSize = getBase64SizeInBytes(rawDataUrl);
      safeResolve({
        dataUrl: rawDataUrl,
        originalSize,
        compressedSize,
        savingsPercentage: 0,
        width: 0,
        height: 0,
      });
    };

    img.src = rawDataUrl;
  });
}
