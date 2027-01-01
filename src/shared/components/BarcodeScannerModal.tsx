import React, { useEffect, useState, useRef } from 'react';
import type { Html5Qrcode } from 'html5-qrcode';
import { Camera, X, AlertTriangle, RefreshCw } from 'lucide-react';
import { logger } from '../utils/logger';

export interface BarcodeScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onScan: (barcode: string) => void;
  title?: string;
}

export function BarcodeScannerModal({
  isOpen,
  onClose,
  onScan,
  title = 'مسح الباركود بالكاميرا',
}: BarcodeScannerModalProps) {
  const [error, setError] = useState<string | null>(null);
  const [isInitializing, setIsInitializing] = useState(true);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const isStoppingRef = useRef(false);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onScanRef.current = onScan;
    onCloseRef.current = onClose;
  }, [onScan, onClose]);

  useEffect(() => {
    if (!isOpen) return;

    let mounted = true;
    isStoppingRef.current = false;

    const containerId = 'barcode-camera-reader';

    const startScanner = async () => {
      try {
        if (!mounted) return;
        setError(null);
        setIsInitializing(true);

        const { Html5Qrcode: Html5QrcodeCtor } = await import('html5-qrcode');
        if (!mounted) return;

        // Enable Chromium hardware BarcodeDetector API when available for fast 1D/2D decoding
        const scanner = new Html5QrcodeCtor(containerId, {
          useBarCodeDetectorIfSupported: true,
          verbose: false,
        } as never);
        scannerRef.current = scanner;

        await scanner.start(
          { facingMode: 'environment' },
          {
            fps: 15,
            qrbox: { width: 260, height: 160 },
            aspectRatio: 1.333333,
            videoConstraints: {
              facingMode: 'environment',
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
          },
          (decodedText: string) => {
            if (!mounted || isStoppingRef.current) return;
            isStoppingRef.current = true;
            onScanRef.current(decodedText.trim());
            void stopScanner();
            onCloseRef.current();
          },
          () => {
            // Frame error - ignored as frames scan continuously
          }
        );

        // Guard against unmount completing while scanner.start() was still awaiting getUserMedia
        if (!mounted) {
          await stopScanner();
          return;
        }
        setIsInitializing(false);
      } catch (err) {
        logger.error('Failed to start barcode camera scanner:', err);
        if (mounted) {
          setError(
            'تعذر الوصول إلى الكاميرا. يرجى التأكد من توصيل الكاميرا ومنح إذن الاستخدام في المتصفح.'
          );
          setIsInitializing(false);
        }
      }
    };

    const stopScanner = async () => {
      const currentScanner = scannerRef.current;
      scannerRef.current = null;
      if (currentScanner) {
        try {
          if (currentScanner.isScanning) {
            await currentScanner.stop();
          }
          currentScanner.clear();
        } catch (err) {
          logger.warn('Error stopping barcode camera scanner:', err);
        }
      }
      // Belt-and-suspenders: release any orphaned MediaStream tracks on video elements inside container
      if (typeof document !== 'undefined') {
        const containerEl = document.getElementById(containerId);
        const videos = containerEl?.querySelectorAll('video') ?? [];
        videos.forEach(video => {
          const mediaStream = video.srcObject as MediaStream | null;
          if (mediaStream && typeof mediaStream.getTracks === 'function') {
            mediaStream.getTracks().forEach(track => {
              try {
                track.stop();
              } catch {
                /* ignore */
              }
            });
          }
          video.srcObject = null;
        });
      }
    };

    // Small delay to allow container to mount in DOM
    const timer = setTimeout(() => {
      startScanner();
    }, 150);

    return () => {
      mounted = false;
      clearTimeout(timer);
      stopScanner();
    };
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200"
    >
      <div className="bg-white dark:bg-slate-900 rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-100 dark:border-slate-800 space-y-4 relative overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-black text-slate-800 dark:text-slate-100">{title}</h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                وجّه الكاميرا نحو الباركود أو الـ QR للالتقاط التلقائي
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Camera Container */}
        <div className="relative w-full aspect-4/3 bg-slate-950 rounded-2xl overflow-hidden border border-slate-800 flex items-center justify-center shadow-inner">
          <div id="barcode-camera-reader" className="w-full h-full" />

          {isInitializing && !error && (
            <div className="absolute inset-0 bg-slate-900/80 flex flex-col items-center justify-center text-white gap-2 p-4">
              <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
              <p className="text-xs font-bold">جاري تشغيل الكاميرا...</p>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 bg-slate-900/90 flex flex-col items-center justify-center text-center p-6 gap-3">
              <div className="w-12 h-12 rounded-full bg-rose-500/20 text-rose-400 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <p className="text-xs text-rose-200 leading-relaxed max-w-xs">{error}</p>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-400 font-medium">
            يدعم EAN-13، Code-128، QR Codes
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl transition-colors"
          >
            إلغاء
          </button>
        </div>
      </div>
    </div>
  );
}
