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
import {
  getAdditionalBarcodes,
  getPackTiers,
  toProductMetadata,
} from '../../../../shared/utils/scaleBarcode';

interface ResolvedBarcodeHit {
  product: Product;
  scanQty: number;
}

const isCountablePhysicalProduct = (p: Product): boolean =>
  p.status !== 'deleted' &&
  p.status !== 'archived' &&
  toProductMetadata(p.metadata).isComposite !== true;

export const ProductPicker: React.FC = () => {
  const products = useStore((state: AppState) => state.products);
  const addProduct = useNewSessionStore((state: NewSessionState) => state.addProduct);
  const draft = useNewSessionStore((state: NewSessionState) => state.draft);

  const [searchTerm, setSearchTerm] = useState('');
  const [isFocused, setIsFocused] = useState(false);
  const [isCameraScannerOpen, setIsCameraScannerOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const resolveBarcodeHit = useCallback(
    (code: string): ResolvedBarcodeHit | undefined => {
      const normalized = code.trim();
      if (!normalized) return undefined;
      for (const p of products) {
        if (!isCountablePhysicalProduct(p)) continue;
        if (p.barcode === normalized || getAdditionalBarcodes(p).includes(normalized)) {
          return { product: p, scanQty: 1 };
        }
        if (p.wholesaleBarcode === normalized) {
          const units =
            typeof p.unitsPerPack === 'number' &&
            Number.isFinite(p.unitsPerPack) &&
            p.unitsPerPack > 1
              ? Math.round(p.unitsPerPack)
              : 1;
          return { product: p, scanQty: units };
        }
        const matchedTier = getPackTiers(p).find(t => t.barcode === normalized);
        if (matchedTier) {
          const units =
            typeof matchedTier.units === 'number' &&
            Number.isFinite(matchedTier.units) &&
            matchedTier.units > 0
              ? Number(matchedTier.units)
              : 1;
          return { product: p, scanQty: units };
        }
      }
      return undefined;
    },
    [products]
  );

  const handleScannedBarcode = useCallback(
    (scannedCode: string) => {
      const hit = resolveBarcodeHit(scannedCode);
      if (hit) {
        posSounds.playAdd();
        void addProduct(hit.product, { isScan: true, scanQty: hit.scanQty });
        setSearchTerm('');
      } else {
        posSounds.playError();
        notify.warning(`لم يتم العثور على منتج بالباركود: ${scannedCode}`);
      }
    },
    [resolveBarcodeHit, addProduct]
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
      const detail = (
        event as CustomEvent<
          (Product & { notFound?: boolean; scannedBarcode?: string }) | undefined
        >
      ).detail;
      if (!detail) return;
      if (detail.scannedBarcode) {
        const byScan = resolveBarcodeHit(detail.scannedBarcode);
        if (byScan) {
          posSounds.playAdd();
          void addProduct(byScan.product, { isScan: true, scanQty: byScan.scanQty });
          setSearchTerm('');
          return;
        }
      }
      if (detail.id != null) {
        const localMatch =
          products.find(p => String(p.id) === String(detail.id)) || (detail as Product);
        if (!isCountablePhysicalProduct(localMatch)) {
          posSounds.playError();
          notify.warning('الأصناف المركّبة أو المؤرشفة لا تُضاف إلى جلسة الجرد الفعلي');
          return;
        }
        posSounds.playAdd();
        void addProduct(localMatch, { isScan: true, scanQty: 1 });
        setSearchTerm('');
        return;
      }
      if (detail.barcode) {
        handleScannedBarcode(detail.barcode);
      }
    };
    window.addEventListener('phone_scan_barcode', handlePhoneScan);
    return () => window.removeEventListener('phone_scan_barcode', handlePhoneScan);
  }, [isCameraScannerOpen, products, addProduct, handleScannedBarcode, resolveBarcodeHit]);

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const trimmed = searchTerm.trim();
      if (!trimmed) return;
      const hit = resolveBarcodeHit(trimmed);
      if (hit) {
        e.preventDefault();
        posSounds.playAdd();
        void addProduct(hit.product, { isScan: true, scanQty: hit.scanQty });
        setSearchTerm('');
      }
    }
  };

  const searchLower = searchTerm.toLowerCase();
  const results = searchTerm
    ? products
        .filter((p: Product) => {
          if (!isCountablePhysicalProduct(p)) return false;
          // Exclude already added products
          if (draft && draft.rows.some((r: CountRow) => String(r.productId) === String(p.id)))
            return false;

          return (
            p.name.toLowerCase().includes(searchLower) ||
            p.barcode?.includes(searchTerm) ||
            p.wholesaleBarcode?.includes(searchTerm) ||
            getAdditionalBarcodes(p).some(b => b.includes(searchTerm)) ||
            getPackTiers(p).some(t => t.barcode.includes(searchTerm))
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
          onKeyDown={handleInputKeyDown}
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
