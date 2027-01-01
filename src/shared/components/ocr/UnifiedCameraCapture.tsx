/**
 * Unified Camera & File Capture Component for OCR
 * src/shared/components/ocr/UnifiedCameraCapture.tsx
 *
 * Provides a responsive, live webcam stream with flip/switch controls,
 * drag-and-drop file upload, rotation, and client-side pre-processing.
 */

import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Camera,
  UploadCloud,
  RotateCw,
  RefreshCw,
  CheckCircle2,
  X,
  FlipHorizontal,
  Eye,
  FileText,
  Plus,
} from 'lucide-react';
import { rotateImage, MAX_CLIENT_OCR_BYTES } from '../../utils/imageOptimizer';
import { notify } from '../../notify';

export interface UnifiedCameraCaptureProps {
  onCapture: (capturedDataUrl: string) => void;
  onCaptureMultiple?: (capturedDataUrls: string[]) => void;
  onCancel?: () => void;
  title?: string;
  description?: string;
  acceptPdf?: boolean;
  allowMultiPage?: boolean;
  maxPages?: number;
  disabled?: boolean;
  className?: string;
}

export const UnifiedCameraCapture: React.FC<UnifiedCameraCaptureProps> = ({
  onCapture,
  onCaptureMultiple,
  onCancel,
  title = 'مسح وتصوير المستند',
  description = 'وجه الكاميرا نحو المستند بوضوح أو اسحب ملف الصورة هنا',
  acceptPdf = false,
  allowMultiPage = false,
  maxPages = 5,
  disabled = false,
  className = '',
}) => {
  const [mode, setMode] = useState<'upload' | 'camera'>('upload');
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [queuedPages, setQueuedPages] = useState<string[]>([]);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraAvailable, setCameraAvailable] = useState<boolean>(true);
  const [isRotating, setIsRotating] = useState<boolean>(false);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const cameraRequestIdRef = useRef<number>(0);

  // Stop active camera stream tracks
  const stopCameraStream = useCallback(() => {
    cameraRequestIdRef.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => {
        try {
          track.stop();
        } catch {
          // Ignore track stop exceptions
        }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  // Start live webcam stream
  const startCameraStream = useCallback(
    async (targetFacing: 'environment' | 'user' = facingMode) => {
      stopCameraStream();
      const requestId = ++cameraRequestIdRef.current;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraAvailable(false);
        setMode('upload');
        notify.warning('كاميرا الويب غير مدعومة في هذا المتصفح. يرجى اختيار ملف صورة.');
        return;
      }

      try {
        const constraints: MediaStreamConstraints = {
          video: {
            facingMode: { ideal: targetFacing },
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        };

        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        // If component unmounted or user switched modes while getUserMedia was pending, stop tracks immediately!
        if (!isMountedRef.current || requestId !== cameraRequestIdRef.current) {
          stream.getTracks().forEach(track => {
            try {
              track.stop();
            } catch {
              /* ignore */
            }
          });
          return;
        }
        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        if (isMountedRef.current && requestId === cameraRequestIdRef.current) {
          setCameraAvailable(true);
        }
      } catch (err) {
        if (process.env.NODE_ENV !== 'test') {
          console.warn('Unable to access webcam stream:', err);
        }
        if (isMountedRef.current && requestId === cameraRequestIdRef.current) {
          setCameraAvailable(false);
          setMode('upload');
          notify.warning('تعذر الوصول إلى الكاميرا. يرجى التأكد من منح الإذن أو رفع ملف صورة.');
        }
      }
    },
    [facingMode, stopCameraStream]
  );

  // Switch to camera mode via user action
  const handleSwitchToCamera = async () => {
    setMode('camera');
    await startCameraStream();
  };

  // Switch to upload mode via user action
  const handleSwitchToUpload = () => {
    setMode('upload');
    stopCameraStream();
  };

  // Switch camera between front and back
  const handleToggleFacingMode = async () => {
    const nextFacing = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(nextFacing);
    await startCameraStream(nextFacing);
  };

  // Cleanup stream on component unmount only
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stopCameraStream();
    };
  }, [stopCameraStream]);

  // Capture current video frame
  const handleSnapPhoto = () => {
    if (!videoRef.current) return;

    try {
      const video = videoRef.current;
      const width = video.videoWidth || 1280;
      const height = video.videoHeight || 720;

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, width, height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);

      stopCameraStream();
      setCapturedImage(dataUrl);
    } catch {
      notify.error('فشل التقاط الصورة من الكاميرا.');
    }
  };

  // Handle file selected from file picker or dropzone
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    processFile(file);
    e.target.value = '';
  };

  const processFile = (file: File) => {
    const isImage = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf';

    if (!isImage && (!acceptPdf || !isPdf)) {
      notify.error(
        acceptPdf
          ? 'يرجى اختيار ملف صورة صالح (JPG, PNG, WebP) أو مستند PDF.'
          : 'يرجى اختيار ملف صورة صالح (JPG, PNG, WebP).'
      );
      return;
    }

    if (file.size > MAX_CLIENT_OCR_BYTES) {
      notify.error('حجم الملف يتجاوز الحد الأقصى المسموح به (10 ميغابايت).');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      if (result) {
        setCapturedImage(result);
      }
    };
    reader.readAsDataURL(file);
  };

  // Drag and drop events
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    if (!disabled) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (disabled) return;

    const file = e.dataTransfer.files?.[0];
    if (file) {
      processFile(file);
    }
  };

  // Rotate captured image 90 degrees
  const handleRotate = async () => {
    if (!capturedImage || isRotating) return;
    setIsRotating(true);
    try {
      const rotated = await rotateImage(capturedImage, 90);
      setCapturedImage(rotated);
    } catch {
      notify.error('فشل تدوير الصورة.');
    } finally {
      setIsRotating(false);
    }
  };

  // Retake photo or clear selection
  const handleRetake = () => {
    setCapturedImage(null);
    if (mode === 'camera') {
      startCameraStream();
    }
  };

  // Queue current page and prepare camera/dropzone for another page
  const handleAddNextPage = () => {
    if (!capturedImage || queuedPages.length + 1 >= maxPages) return;
    setQueuedPages(prev => [...prev, capturedImage]);
    setCapturedImage(null);
    if (mode === 'camera') {
      startCameraStream();
    }
  };

  // Confirm image(s) and send to parent
  const handleConfirm = () => {
    if (!capturedImage) return;
    const allPages = [...queuedPages, capturedImage];
    if (onCaptureMultiple && (allowMultiPage || allPages.length > 1)) {
      setQueuedPages([]);
      onCaptureMultiple(allPages);
      return;
    }
    onCapture(capturedImage);
  };

  return (
    <div
      className={`w-full flex flex-col bg-slate-50 dark:bg-slate-900/60 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 ${className}`}
      dir="rtl"
    >
      {/* Header */}
      <div className="flex items-center justify-between pb-3 mb-3 border-b border-slate-200/80 dark:border-slate-800">
        <div>
          <h4 className="text-base font-bold text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Camera className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            {title}
          </h4>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">{description}</p>
        </div>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="p-1.5 text-slate-400 hover:text-red-500 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-xl transition-colors"
            title="إلغاء"
          >
            <X className="w-5 h-5" />
          </button>
        )}
      </div>

      {/* Main Content Area */}
      {!capturedImage ? (
        <>
          {/* Mode Tabs */}
          <div className="flex items-center gap-2 mb-4">
            <button
              type="button"
              onClick={handleSwitchToUpload}
              className={`flex-1 py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                mode === 'upload'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-sm border border-emerald-200 dark:border-emerald-800/60'
                  : 'bg-slate-100 dark:bg-slate-800/40 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
              }`}
            >
              <UploadCloud className="w-4 h-4" />
              رفع ملف أو صورة
            </button>

            <button
              type="button"
              onClick={handleSwitchToCamera}
              disabled={!cameraAvailable}
              className={`flex-1 py-2 px-3 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                mode === 'camera'
                  ? 'bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-400 shadow-sm border border-emerald-200 dark:border-emerald-800/60'
                  : 'bg-slate-100 dark:bg-slate-800/40 text-slate-600 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800 disabled:opacity-50'
              }`}
            >
              <Camera className="w-4 h-4" />
              كاميرا الويب المباشرة
            </button>
          </div>

          {/* Mode 1: File Dropzone */}
          {mode === 'upload' && (
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => !disabled && fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-2xl p-6 sm:p-8 flex flex-col items-center justify-center cursor-pointer transition-all ${
                isDragging
                  ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/20'
                  : 'border-slate-300 dark:border-slate-700 hover:border-emerald-500/60 dark:hover:border-emerald-500/40 bg-white dark:bg-slate-800/50'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept={acceptPdf ? 'image/*,application/pdf' : 'image/*'}
                onChange={handleFileChange}
                className="hidden"
                disabled={disabled}
              />
              <div className="w-14 h-14 rounded-2xl bg-emerald-100 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mb-3">
                <UploadCloud className="w-7 h-7" />
              </div>
              <p className="text-sm font-bold text-slate-800 dark:text-slate-200 mb-1">
                اسحب وأفلت صورة الوصل هنا، أو انقر للاستعراض
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                الصيغ المدعومة: JPG، PNG، WebP {acceptPdf && 'أو PDF'} (بحد أقصى 10 ميغابايت)
                {allowMultiPage && queuedPages.length > 0 && (
                  <span className="mr-2 text-emerald-600 dark:text-emerald-400 font-bold">
                    — تم تجهيز {queuedPages.length} صفحة، أضف الصفحة التالية
                  </span>
                )}
              </p>
            </div>
          )}

          {/* Mode 2: Live Camera View */}
          {mode === 'camera' && (
            <div className="relative rounded-2xl overflow-hidden bg-black aspect-video flex items-center justify-center border border-slate-700">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-contain"
              />

              {/* Camera Action Overlay Controls */}
              <div className="absolute top-3 left-3 flex gap-2">
                <button
                  type="button"
                  onClick={handleToggleFacingMode}
                  className="p-2.5 rounded-xl bg-slate-900/75 hover:bg-slate-900 text-white backdrop-blur-md shadow-lg transition-transform active:scale-95"
                  title="تبديل الكاميرا (أمامية/خلفية)"
                >
                  <FlipHorizontal className="w-4 h-4" />
                </button>
              </div>

              {/* Bottom Snap Button */}
              <div className="absolute bottom-4 inset-x-0 flex justify-center">
                <button
                  type="button"
                  onClick={handleSnapPhoto}
                  disabled={disabled}
                  className="px-6 py-3 rounded-full bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white font-bold text-sm shadow-xl flex items-center gap-2 transition-all"
                >
                  <Camera className="w-5 h-5" />
                  التقاط لقطة فورية
                </button>
              </div>
            </div>
          )}
        </>
      ) : (
        /* Image Preview & Confirmation Screen */
        <div className="flex flex-col gap-4">
          <div className="relative rounded-2xl overflow-hidden bg-slate-950 max-h-[360px] flex items-center justify-center border border-slate-700">
            {capturedImage.startsWith('data:application/pdf') ? (
              <div className="p-8 text-center text-slate-300 flex flex-col items-center">
                <FileText className="w-16 h-16 text-emerald-400 mb-2" />
                <span className="font-bold text-sm">مستند PDF تم اختياره وجاهز للتحليل</span>
              </div>
            ) : (
              <img
                src={capturedImage}
                alt="المعاينة الملتقطة"
                className="max-h-[350px] w-auto object-contain transition-transform duration-300"
              />
            )}

            <div className="absolute top-3 right-3 bg-slate-900/80 backdrop-blur-md text-emerald-400 text-xs px-2.5 py-1 rounded-lg flex items-center gap-1.5 font-bold">
              <Eye className="w-3.5 h-3.5" />
              معاينة ما قبل المعالجة
            </div>
          </div>

          {/* Action Toolbar */}
          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleRotate}
                disabled={
                  isRotating || disabled || capturedImage.startsWith('data:application/pdf')
                }
                className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                <RotateCw className={`w-4 h-4 ${isRotating ? 'animate-spin' : ''}`} />
                تدوير 90°
              </button>

              <button
                type="button"
                onClick={handleRetake}
                disabled={disabled}
                className="px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-bold flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-4 h-4" />
                إعادة التصوير
              </button>
            </div>

            <div className="flex items-center gap-2">
              {allowMultiPage && queuedPages.length + 1 < maxPages && (
                <button
                  type="button"
                  onClick={handleAddNextPage}
                  disabled={disabled}
                  className="px-3.5 py-2.5 rounded-xl border border-indigo-200 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-100 text-xs font-bold flex items-center gap-1.5 transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  إضافة صفحة ({queuedPages.length + 1}/{maxPages})
                </button>
              )}

              <button
                type="button"
                onClick={handleConfirm}
                disabled={disabled}
                className="px-6 py-2.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-95 text-white font-bold text-sm shadow-md shadow-emerald-600/20 flex items-center gap-2 transition-all"
              >
                <CheckCircle2 className="w-4 h-4" />
                {queuedPages.length > 0
                  ? `تأكيد ومسح (${queuedPages.length + 1} صفحات)`
                  : 'تأكيد وبدء المسح الذكي'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
