import React, { useState, useRef, useEffect } from 'react';
import { Search, Plus, Barcode, X } from 'lucide-react';
import { useStore, type AppState } from '../../../../store/useStore';
import { useNewSessionStore, type NewSessionState } from '../store/useNewSessionStore';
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
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-add if exact barcode matches
  useEffect(() => {
    if (searchTerm && products.length > 0) {
      const exactMatch = products.find(
        (p: Product) =>
          p.barcode === searchTerm ||
          p.wholesaleBarcode === searchTerm ||
          getAdditionalBarcodes(p).includes(searchTerm)
      );
      if (exactMatch) {
        addProduct(exactMatch);
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setSearchTerm('');
      }
    }
  }, [searchTerm, products, addProduct]);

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
        <div className="absolute inset-y-0 right-0 pr-4 flex items-center pointer-events-none text-slate-400">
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
          className="w-full pl-12 pr-12 py-4 bg-white border border-slate-200 rounded-2xl shadow-sm focus:ring-2 focus:ring-indigo-500 outline-none text-lg"
          dir="rtl"
        />
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center text-slate-400">
          {searchTerm ? (
            <button
              onClick={() => setSearchTerm('')}
              className="p-1 hover:text-rose-500 transition-colors"
            >
              <X size={20} />
            </button>
          ) : (
            <Barcode size={24} />
          )}
        </div>
      </div>

      {isFocused && results.length > 0 && (
        <div className="absolute top-full left-0 right-0 mt-2 bg-white rounded-xl shadow-xl border border-slate-100 overflow-hidden z-50 max-h-80 overflow-y-auto">
          {results.map((product: Product) => (
            <button
              key={product.id}
              onClick={() => {
                addProduct(product);
                setSearchTerm('');
                inputRef.current?.focus();
              }}
              className="w-full flex items-center justify-between p-4 hover:bg-indigo-50/50 border-b border-slate-50 transition-colors text-right"
              dir="rtl"
            >
              <div>
                <h4 className="font-bold text-slate-800">{product.name}</h4>
                <div className="flex gap-3 text-sm text-slate-500 mt-1">
                  <span className="font-mono">{product.barcode || 'بدون باركود'}</span>
                  <span>|</span>
                  <span>
                    الكمية: {Number(product.shopStock || 0) + Number(product.warehouseStock || 0)}
                  </span>
                </div>
              </div>
              <div className="w-8 h-8 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center">
                <Plus size={18} />
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
