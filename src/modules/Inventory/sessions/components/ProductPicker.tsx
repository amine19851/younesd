import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Search, Plus, Barcode, X, Camera } from 'lucide-react';
import { useStore, type AppState } from '../../../../store/useStore';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import { BarcodeScannerModal } from '../../../../shared/components/BarcodeScannerModal';
import { notify } from '../../../../shared/notify';
import { posSounds } from '../../../../shared/utils/audioUtils';
import type { Product } from '../../../../shared/types';
import type { CountRow } from '../types';

type ProductMetadata = { additionalBarcodes?: string[] };

const getAdditionalBarcodes = (product: Product): string[] => {
  const metadata = product.metadata;
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return [];

  const additionalBarcodes = (metadata as ProductMetadata).additionalBarcodes;
  return Array.isArray(additionalBarcodes)
    ? additionalBarcodes.filter((barcode): barcode is string => typeof barcode === 'string')
    : [];
};

export const ProductPicker: React.FC = () => {
  const products = useStore((state: AppState) => state.products);
  const addProduct = useNewSessionStore((state: NewSessionState) => state.addProduct);
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);

  const [searchTerm, setSearchTerm] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const findProductByBarcode = useCallback(
    (code: string): Product | undefined => {
      const normalized = code.trim();
      if (!normalized) return undefined;
      return products.find(
        (p: Product) =>
          p.barcode === normalized ||
          p.wholesaleBarcode === normalized ||
          getAdditionalBarcodes(p).includes(normalized)
      );
    },
    [products]
  );

  const handleScannedBarcode = useCallback(
    (scannedCode: string) => {
      const matched = findProductByBarcode(scannedCode);
      if (matched) {
        posSounds.playAdd();
        addProduct(matched, { isScan: true });
        setSearchTerm('');
      } else {
        posSounds.playError();
        notify.warning(`لم يتم العثور على منتج بالباركود: ${scannedCode}`);
      }
    },
    [findProductByBarcode, addProduct]
  );

  useBarcodeScanner(scannedCode => {
    if (
      typeof document !== 'undefined' &&
      Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
    ) {
      return;
    }
    handleScannedBarcode(scannedCode);
  }, !isCameraScannerOpen);

  useEffect(() => {
    if (isCameraScannerOpen) return;
    const handlePhoneScan = (event: Event) => {
      if (
        typeof document !== 'undefined' &&
        Boolean(document.querySelector('[role="dialog"], [aria-modal="true"]'))
      ) {
        return;
      }
      const detail = (event as CustomEvent<(Product & { notFound?: boolean }) | undefined>).detail;
      if (!detail) return;
      if (detail.id != null) {
        const localMatch =
          products.find(p => String(p.id) === String(detail.id)) || (detail as Product);
        posSounds.playAdd();
        addProduct(localMatch, { isScan: true });
        setSearchTerm('');
        return;
      }
      if (detail.barcode) {
        handleScannedBarcode(detail.barcode);
      }
    };
    window.addEventListener('phone_scan_barcode', handlePhoneScan);
    return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
  }, [isCameraScannerOpen, products, addProduct, handleScannedBarcode]);

  // Auto-add if exact barcode matches typed input
  useEffect(() => {
    if (searchTerm && products.length > 0) {
      const exactMatch = findProductByBarcode(searchTerm);
      if (exactMatch) {
        addProduct(exactMatch, { isScan: true });
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSearchTerm('');
      }
    }
  }, [searchTerm, products, findProductByBarcode, addProduct]);

  const searchLower = searchTerm.toLowerCase();
  const results = searchTerm
    ? products
        .filter((p: Product) => {
          // Exclude already added products
          if (draft && draft.rows.some((r: CountRow) => r.productId === Number(p.id))) return false;

          return (
            p.name.toLowerCase().includes(searchLower) ||
            p.barcode?.includes(searchTerm) ||
            p.wholesaleBarcode?.includes(searchTerm)
          );
        })
        .slice(0, 10)
    : [];

  return (
    <div className="relative mb-6">
      <div className="relative">
        <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none text-slate-400 dark:text-slate-500">
          <Search size={20} />
        </div>
        <input
          ref={inputRef}
          type="text"
          value={searchTerm}
          onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSearchTerm(e.target.value)}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setTimeout(() => setIsFocused(false), 200)}
          placeholder="ابحث بالاسم أو امسح الباركود لإضافة منتج..."
          className="w-full pl-20 pr-12 py-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm focus:ring-2 focus:ring-indigo-500 outline-none text-lg text-slate-800 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
          dir="rtl"
        />
        <div className="absolute inset-y-0 left-0 pl-3 flex items-center gap-2 text-slate-400 dark:text-slate-500">
          {searchTerm ? (
            <button
              type="button"
              onClick={() => setSearchTerm('')}
              className="p-1 hover:text-rose-500 dark:hover:text-rose-400 transition-colors"
            >
              <X size={20} />
            </button>
          ) : (
            <Barcode size={22} />
          )}
          <button
            type="button"
            onClick={() => setIsCameraScannerOpen(true)}
            title="مسح الباركود بالكاميرا"
            className="p-1.5 rounded-lg hover:bg-indigo-50 dark:hover:bg-indigo-950/40 hover:text-indigo-600 dark:hover:text-indigo-400 transition-colors"
          >
            <Camera size={20} />
          </button>
        </div>
      </div>

      <BarcodeScannerModal
        isOpen={isCameraScannerOpen}
        onClose={() => setIsCameraScannerOpen(false)}
        onScan={handleScannedBarcode}
        title="مسح الباركود لإضافته لجلسة الجرد"
      />

      {isFocused && results.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-white dark:bg-slate-900 rounded-xl shadow-xl border border-slate-100 dark:border-slate-800 overflow-hidden z-50 max-h-80 overflow-y-auto">
          {results.map((product: Product) => (
            <button
              key={product.id}
              onClick={() => {
                addProduct(product, { isScan: false });
                setSearchTerm('');
                inputRef.current?.focus();
              }}
              className="w-full flex items-center justify-between p-4 hover:bg-indigo-50/50 dark:hover:bg-indigo-950/40 border-b border-slate-50 dark:border-slate-800 transition-colors text-right"
              dir="rtl"
            >
              <div>
                <h4 className="font-bold text-slate-800 dark:text-slate-100">{product.name}</h4>
                <div className="flex gap-3 text-sm text-slate-500 dark:text-slate-400 mt-1">
                  <span className="font-mono">{product.barcode || 'بدون باركود'}</span>
                  <span>|</span>
                  <span>
                    الكمية: {Number(product.shopStock || 0) + Number(product.warehouseStock || 0)}
                  </span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-full bg-indigo-100 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                <Plus size={18} />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
