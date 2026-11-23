/**
 * Unified OCR Scanner Hook
 * src/shared/hooks/useOcrScanner.ts
 *
 * Manages the complete client-side scanning lifecycle:
 * capturing -> optimizing -> scanning -> reviewing -> state reset
 */

import { useState, useCallback, useRef } from 'react';
import { notify } from '../notify';
import { optimizeOcrImage, OptimizedOcrImage } from '../utils/imageOptimizer';

export type OcrScanStatus = 'idle' | 'optimizing' | 'scanning' | 'success' | 'error';

export interface UseOcrScannerReturn {
  status: OcrScanStatus;
  isProcessing: boolean;
  progressText: string;
  errorMessage: string | null;
  lastOptimizedImage: OptimizedOcrImage | null;
  processScan: <T>(
    imageSource: File | string,
    scannerApiCall: (base64Data: string, mimeType: string) => Promise<T>,
    onSuccess: (data: T) => void
  ) => Promise<boolean>;
  reset: () => void;
}

export function useOcrScanner(): UseOcrScannerReturn {
  const [status, setStatus] = useState<OcrScanStatus>('idle');
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastOptimizedImage, setLastOptimizedImage] = useState<OptimizedOcrImage | null>(null);

  const isSubmittingRef = useRef(false);

  const reset = useCallback(() => {
    isSubmittingRef.current = false;
    setStatus('idle');
    setProgressText('');
    setErrorMessage(null);
  }, []);

  const processScan = useCallback(
    async <T>(
      imageSource: File | string,
      scannerApiCall: (base64Data: string, mimeType: string) => Promise<T>,
      onSuccess: (data: T) => void
    ): Promise<boolean> => {
      if (isSubmittingRef.current) return false;
      isSubmittingRef.current = true;

      setErrorMessage(null);
      setStatus('optimizing');
      setProgressText('جاري تحسين وضغط الصورة محلياً لتسريع المعالجة...');

      try {
        // Step 1: Pre-process and compress on client side
        const optimized = await optimizeOcrImage(imageSource);
        setLastOptimizedImage(optimized);

        if (!optimized.base64Data) {
          throw new Error('تعذر معالجة أو قراءة بيانات الصورة.');
        }

        // Step 2: Send optimized payload to backend OCR service
        setStatus('scanning');
        setProgressText('جاري تحليل المستند واستخراج البيانات بالذكاء الاصطناعي...');

        const result = await scannerApiCall(optimized.base64Data, optimized.mimeType);

        setStatus('success');
        setProgressText('تم استخراج البيانات بنجاح.');
        onSuccess(result);
        return true;
      } catch (err: unknown) {
        setStatus('error');
        const message =
          err instanceof Error
            ? err.message
            : 'فشل تحليل المستند ضوئياً. يرجى التحقق من وضوح الصورة ومفتاح Gemini.';
        setErrorMessage(message);
        notify.error(message);
        return false;
      } finally {
        isSubmittingRef.current = false;
      }
    },
    []
  );

  return {
    status,
    isProcessing: status === 'optimizing' || status === 'scanning',
    progressText,
    errorMessage,
    lastOptimizedImage,
    processScan,
    reset,
  };
}
