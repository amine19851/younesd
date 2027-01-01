import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, ScanBarcode, Package, Calendar, Layers, PlusCircle, X } from 'lucide-react';
import type { Product } from '../../../../shared/types';
import { formatDZD } from '../../../../shared/utils/format';
import { getAssetUrl } from '../../../../api/client';
import {
  getAdditionalBarcodes,
  getPackTiers,
  parseBarcodeOrScale,
  type ParseBarcodeOptions,
} from '../../../../shared/utils/scaleBarcode';
import { normalizeAzertyBarcodeInput } from '../../../../shared/utils/normalizeArabic';
import { useBarcodeScanner } from '../../../../hooks/useBarcodeScanner';
import { useStore } from '../../../../store/useStore';
import { posSounds } from '../../../../shared/utils/audioUtils';

export interface PriceCheckModalProps {
  isOpen: boolean;
  onClose: () => void;
  products: Product[];
  onAddToCart?: (product: Product) => void;
}

export const PriceCheckModal: React.FC<PriceCheckModalProps> = ({
  isOpen,
  onClose,
  products,
  onAddToCart,
}) => {
  const [query, setQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [notFoundCode, setNotFoundCode] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const settings = useStore(state => state.settings);

  const scaleOptions = useMemo<ParseBarcodeOptions>(() => {
    const weightPrefixes =
      typeof settings?.scaleWeightPrefixes === 'string' && settings.scaleWeightPrefixes.trim()
        ? settings.scaleWeightPrefixes
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
        : undefined;
    const pricePrefixes =
      typeof settings?.scalePricePrefixes === 'string' && settings.scalePricePrefixes.trim()
        ? settings.scalePricePrefixes
            .split(',')
            .map(s => s.trim())
            .filter(Boolean)
        : undefined;
    const parsedDivisor = Number(settings?.scalePriceDivisor);
    return {
      weightPrefixes,
      pricePrefixes,
      priceDivisor: Number.isFinite(parsedDivisor) && parsedDivisor > 0 ? parsedDivisor : 1,
      validateChecksum:
        typeof settings?.scaleValidateChecksum === 'boolean'
          ? settings.scaleValidateChecksum
          : undefined,
    };
  }, [settings]);

  useBarcodeScanner(scannedCode => {
    const raw = scannedCode.trim();
    if (!raw) return;
    const normalized = normalizeAzertyBarcodeInput(raw, 3);
    const parsed =
      parseBarcodeOrScale(raw, products, scaleOptions) ??
      (normalized !== raw ? parseBarcodeOrScale(normalized, products, scaleOptions) : null);
    if (parsed) {
      setSelectedProduct(parsed.product);
      setNotFoundCode(null);
      setQuery('');
      posSounds.playAdd();
    } else {
      setSelectedProduct(null);
      setNotFoundCode(raw);
      setQuery('');
      posSounds.playError();
    }
  }, isOpen);

  useEffect(() => {
    if (!isOpen) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setQuery('');
      setSelectedProduct(null);
      setNotFoundCode(null);
      return;
    }
    const timer = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select?.();
    }, 30);
    return () => clearTimeout(timer);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const normalizedDigits = normalizeAzertyBarcodeInput(query.trim(), 3);
    const out: Product[] = [];
    for (const p of products) {
      const nameHit = (p.name || '').toLowerCase().includes(q);
      const barcodeHit =
        (p.barcode || '').includes(query.trim()) ||
        (p.barcode || '').includes(normalizedDigits) ||
        (p.wholesaleBarcode || '').includes(query.trim()) ||
        getAdditionalBarcodes(p).some(b => b.includes(query.trim())) ||
        getPackTiers(p).some(t => t.barcode.includes(query.trim()));
      if (nameHit || barcodeHit) {
        out.push(p);
        if (out.length >= 8) break;
      }
    }
    return out;
  }, [products, query]);

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    e.stopPropagation();
    const raw = query.trim();
    if (!raw && selectedProduct && onAddToCart) {
      onAddToCart(selectedProduct);
      onClose();
      return;
    }
    if (!raw) return;

    const normalized = normalizeAzertyBarcodeInput(raw, 3);
    const parsed =
      parseBarcodeOrScale(raw, products, scaleOptions) ??
      (normalized !== raw ? parseBarcodeOrScale(normalized, products, scaleOptions) : null);
    if (parsed) {
      setSelectedProduct(parsed.product);
      setNotFoundCode(null);
      setQuery('');
      return;
    }
    if (matches.length > 0) {
      setSelectedProduct(matches[0]!);
      setNotFoundCode(null);
      setQuery('');
      return;
    }
    setSelectedProduct(null);
    setNotFoundCode(raw);
    setQuery('');
  };

  if (!isOpen) return null;

  const packTiers = selectedProduct ? getPackTiers(selectedProduct) : [];
  const nearestExpiry = selectedProduct?.expiryBatches
    ?.filter(b => (b.qty ?? 0) > 0 && b.expiryDate)
    .map(b => b.expiryDate)
    .sort()[0];

  return (
    <div
      data-testid="price-check-modal"
      role="dialog"
      aria-modal="true"
      aria-label="فحص السعر والمخزون الفوري"
      dir="rtl"
      onClick={e => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-900/55 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-zinc-200 dark:border-slate-800 bg-[#fafafa] dark:bg-slate-800/70">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4f46e5] dark:text-indigo-400 flex items-center justify-center border border-indigo-100 dark:border-indigo-900">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-black text-slate-900 dark:text-white">
                فحص السعر والمخزون الفوري
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                امسح أي باركود أو ابحث بالاسم دون تعديل سلة الزبون الحالي (Alt+P)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق فحص السعر"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              data-testid="price-check-input"
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="امسح الباركود أو اكتب اسم المنتج ثم اضغط Enter..."
              className="w-full h-11 pr-10 pl-4 rounded-xl border-2 border-indigo-200 dark:border-indigo-800 bg-white dark:bg-slate-800 text-slate-900 dark:text-white text-sm font-bold focus:border-[#4f46e5] focus:ring-2 focus:ring-[#4f46e5]/20 outline-none"
            />
            <Search className="w-4 h-4 text-[#4f46e5] absolute right-3.5 top-1/2 -translate-y-1/2" />
          </div>

          {notFoundCode && (
            <div className="p-3.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-bold">
              لم يتم العثور على أي منتج مطابق لـ &quot;{notFoundCode}&quot; في الكتالوج.
            </div>
          )}

          {query.trim().length > 0 && matches.length > 0 && (
            <div className="max-h-40 overflow-y-auto border border-zinc-200 dark:border-slate-700 rounded-xl divide-y divide-zinc-100 dark:divide-slate-800">
              {matches.map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setSelectedProduct(p);
                    setNotFoundCode(null);
                    setQuery('');
                  }}
                  className="w-full px-3.5 py-2 flex items-center justify-between text-right hover:bg-indigo-50/70 dark:hover:bg-indigo-950/40 transition-colors"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                      {p.name}
                    </div>
                    <div className="text-[10px] font-mono text-slate-400">{p.barcode || '—'}</div>
                  </div>
                  <span className="text-xs font-sans tabular-nums font-black text-[#4f46e5] dark:text-indigo-400 shrink-0 mr-2">
                    {formatDZD(p.sellPrice)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {selectedProduct ? (
            <div
              data-testid="price-check-result"
              className="rounded-2xl border border-zinc-200 dark:border-slate-700 bg-[#fafafa] dark:bg-slate-800/60 p-4 space-y-3.5"
            >
              <div className="flex items-start gap-3">
                {selectedProduct.imageUrl ? (
                  <img
                    src={getAssetUrl(selectedProduct.imageUrl)}
                    alt={selectedProduct.name}
                    className="w-16 h-16 rounded-xl object-contain bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 p-1 shrink-0"
                  />
                ) : (
                  <div className="w-16 h-16 rounded-xl bg-indigo-50 dark:bg-indigo-950/60 text-[#4f46e5] dark:text-indigo-300 flex items-center justify-center font-black text-2xl border border-indigo-100 dark:border-indigo-900 shrink-0">
                    <Package className="w-7 h-7" />
                  </div>
                )}
                <div className="flex-1 min-w-0">
                  <h3 className="text-base font-black text-slate-900 dark:text-white leading-snug">
                    {selectedProduct.name}
                  </h3>
                  <div className="flex items-center flex-wrap gap-2 mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <span className="font-mono bg-white dark:bg-slate-900 px-2 py-0.5 rounded border border-zinc-200 dark:border-slate-700">
                      {selectedProduct.barcode || 'بدون باركود'}
                    </span>
                    {selectedProduct.category && (
                      <span className="font-bold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/50 px-2 py-0.5 rounded">
                        {selectedProduct.category}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl bg-white dark:bg-slate-900 border-2 border-[#4f46e5]/30 p-2.5 text-center">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                    سعر التجزئة
                  </div>
                  <div className="text-xl font-sans tabular-nums font-black text-[#4f46e5] dark:text-indigo-400 mt-0.5">
                    {formatDZD(selectedProduct.sellPrice)}
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 p-2.5 text-center">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                    نصف جملة
                  </div>
                  <div className="text-base font-sans tabular-nums font-black text-purple-700 dark:text-purple-300 mt-1">
                    {selectedProduct.semiWholesalePrice
                      ? formatDZD(selectedProduct.semiWholesalePrice)
                      : '—'}
                  </div>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 p-2.5 text-center">
                  <div className="text-[10px] font-bold text-slate-500 dark:text-slate-400">
                    سعر الجملة
                  </div>
                  <div className="text-base font-sans tabular-nums font-black text-amber-700 dark:text-amber-300 mt-1">
                    {selectedProduct.wholesalePrice
                      ? formatDZD(selectedProduct.wholesalePrice)
                      : '—'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">رصيد المحل:</span>
                  <span
                    className={`font-sans tabular-nums font-black ${
                      (selectedProduct.shopStock ?? 0) <= 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-emerald-600 dark:text-emerald-400'
                    }`}
                  >
                    {selectedProduct.shopStock ?? 0}
                  </span>
                </div>
                <div className="rounded-xl bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 px-3 py-2 flex items-center justify-between">
                  <span className="text-slate-500 dark:text-slate-400 font-bold">
                    رصيد المستودع:
                  </span>
                  <span className="font-sans tabular-nums font-black text-slate-800 dark:text-slate-100">
                    {selectedProduct.warehouseStock ?? 0}
                  </span>
                </div>
              </div>

              {nearestExpiry && (
                <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-3 py-1.5 rounded-xl">
                  <Calendar className="w-3.5 h-3.5 shrink-0" />
                  <span>أقرب تاريخ صلاحية: {nearestExpiry}</span>
                </div>
              )}

              {packTiers.length > 0 && (
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] font-bold text-slate-500 dark:text-slate-400">
                    <Layers className="w-3.5 h-3.5" />
                    <span>أسعار العبوات والكراتين:</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {packTiers.map(tier => (
                      <span
                        key={tier.barcode}
                        className="text-[11px] font-sans tabular-nums font-bold px-2 py-0.5 rounded-lg bg-white dark:bg-slate-900 border border-zinc-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
                      >
                        {tier.label || `عبوة ×${tier.units}`}:{' '}
                        {tier.unitPrice ? formatDZD(tier.unitPrice * tier.units) : `×${tier.units}`}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {onAddToCart && (
                <button
                  type="button"
                  data-testid="price-check-add-btn"
                  onClick={() => {
                    onAddToCart(selectedProduct);
                    onClose();
                  }}
                  className="w-full h-10 rounded-xl bg-[#4f46e5] hover:bg-indigo-700 text-white font-black text-xs flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>إضافة هذا المنتج إلى السلة (Enter)</span>
                </button>
              )}
            </div>
          ) : (
            <div className="py-6 text-center text-slate-400 dark:text-slate-500 text-xs font-bold">
              في انتظار مسح الباركود أو كتابة اسم السلعة...
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
