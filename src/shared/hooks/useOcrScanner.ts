/**
 * Unified OCR Scanner Hook
 * src/shared/hooks/useOcrScanner.ts
 *
 * Manages the complete client-side scanning lifecycle:
 * capturing -> optimizing -> scanning -> reviewing -> state reset
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { notify } from '../notify';
import {
  optimizeOcrImage,
  OptimizedOcrImage,
  OcrOptimizationOptions,
} from '../utils/imageOptimizer';

export type OcrScanStatus = 'idle' | 'optimizing' | 'scanning' | 'success' | 'error';

export interface UseOcrScannerReturn {
  status: OcrScanStatus;
  isProcessing: boolean;
  progressText: string;
  errorMessage: string | null;
  lastOptimizedImage: OptimizedOcrImage | null;
  processScan: <T>(
    imageSource: File | string,
    scannerApiCall: (base64Data: string, mimeType: string, signal?: AbortSignal) => Promise<T>,
    onSuccess: (data: T) => void,
    optimizationOptions?: OcrOptimizationOptions
  ) => Promise<boolean>;
  reset: () => void;
}

export function useOcrScanner(): UseOcrScannerReturn {
  const [status, setStatus] = useState<OcrScanStatus>('idle');
  const [progressText, setProgressText] = useState<string>('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastOptimizedImage, setLastOptimizedImage] = useState<OptimizedOcrImage | null>(null);

  const isSubmittingRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const cancelOngoingScan = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cancelOngoingScan();
      isSubmittingRef.current = false;
    };
  }, [cancelOngoingScan]);

  const reset = useCallback(() => {
    cancelOngoingScan();
    isSubmittingRef.current = false;
    setStatus('idle');
    setProgressText('');
    setErrorMessage(null);
  }, [cancelOngoingScan]);

  const processScan = useCallback(
    async <T>(
      imageSource: File | string,
      scannerApiCall: (base64Data: string, mimeType: string, signal?: AbortSignal) => Promise<T>,
      onSuccess: (data: T) => void,
      optimizationOptions?: OcrOptimizationOptions
    ): Promise<boolean> => {
      if (isSubmittingRef.current) return false;
      isSubmittingRef.current = true;
      cancelOngoingScan();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setErrorMessage(null);
      setStatus('optimizing');
      setProgressText('جاري تحسين وضغط الصورة محلياً لتسريع المعالجة...');

      try {
        // Step 1: Pre-process and compress on client side
        const optimized = await optimizeOcrImage(imageSource, optimizationOptions);
        if (controller.signal.aborted) return false;
        setLastOptimizedImage(optimized);

        if (!optimized.base64Data) {
          throw new Error('تعذر معالجة أو قراءة بيانات الصورة.');
        }

        // Step 2: Send optimized payload to backend OCR service
        setStatus('scanning');
        setProgressText('جاري تحليل المستند واستخراج البيانات بالذكاء الاصطناعي...');

        const result =
          scannerApiCall.length >= 3
            ? await scannerApiCall(optimized.base64Data, optimized.mimeType, controller.signal)
            : await scannerApiCall(optimized.base64Data, optimized.mimeType);
        if (controller.signal.aborted) return false;

        setStatus('success');
        setProgressText('تم استخراج البيانات بنجاح.');
        onSuccess(result);
        return true;
      } catch (err: unknown) {
        if (
          controller.signal.aborted ||
          (err instanceof DOMException && err.name === 'AbortError')
        ) {
          setStatus('idle');
          return false;
        }
        setStatus('error');
        const message =
          err instanceof Error
            ? err.message
            : 'فشل تحليل المستند ضوئياً. يرجى التحقق من وضوح الصورة ومفتاح Gemini.';
        setErrorMessage(message);
        notify.error(message);
        return false;
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        isSubmittingRef.current = false;
      }
    },
    [cancelOngoingScan]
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
