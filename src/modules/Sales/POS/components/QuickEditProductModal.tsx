import React, { useState } from 'react';
import { X, Save, Plus, Trash2 } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

import { Product } from '../../../../shared/types';

type ProductMetadata = Record<string, unknown> & {
  additionalBarcodes?: string[];
};

const toProductMetadata = (metadata: Product['metadata']): ProductMetadata => {
  if (metadata && typeof metadata === 'object' && !Array.isArray(metadata)) {
    return metadata as ProductMetadata;
  }
  return {};
};

const getAdditionalBarcodes = (metadata: Product['metadata']): string[] => {
  const additionalBarcodes = toProductMetadata(metadata).additionalBarcodes;
  return Array.isArray(additionalBarcodes)
    ? additionalBarcodes.filter((barcode): barcode is string => typeof barcode === 'string')
    : [];
};

type QuickEditFormData = {
  name: string;
  sellPrice: number;
  buyPrice: number;
  barcode: string;
  additionalBarcodes: string[];
};

interface QuickEditProductModalProps {
  product: Product;
  onClose: () => void;
  onSave: (updatedProduct: Product) => void;
}

export const QuickEditProductModal = ({ product, onClose, onSave }: QuickEditProductModalProps) => {
  const [formData, setFormData] = useState<QuickEditFormData>({
    name: product.name,
    sellPrice: product.sellPrice,
    buyPrice: product.buyPrice,
    barcode: product.barcode,
    additionalBarcodes: getAdditionalBarcodes(product.metadata),
  });

  const [newBarcode, setNewBarcode] = useState('');

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev: QuickEditFormData) => ({
      ...prev,
      [name]: name.includes('Price') ? parseFloat(value) || 0 : value,
    }));
  };

  const addBarcode = () => {
    const trimmedBarcode = newBarcode.trim();
    if (!trimmedBarcode) return;

    if (
      !formData.additionalBarcodes.includes(trimmedBarcode) &&
      formData.barcode !== trimmedBarcode
    ) {
      setFormData((prev: QuickEditFormData) => ({
        ...prev,
        additionalBarcodes: [...prev.additionalBarcodes, trimmedBarcode],
      }));
    }
    setNewBarcode('');
  };

  const handleAddBarcode = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addBarcode();
    }
  };

  const removeBarcode = (barcodeToRemove: string) => {
    setFormData((prev: QuickEditFormData) => ({
      ...prev,
      additionalBarcodes: prev.additionalBarcodes.filter((b: string) => b !== barcodeToRemove),
    }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const updatedMetadata = {
      ...toProductMetadata(product.metadata),
      additionalBarcodes: formData.additionalBarcodes,
    };

    const updatedProduct: Product = {
      ...product,
      name: formData.name,
      sellPrice: formData.sellPrice,
      buyPrice: formData.buyPrice,
      barcode: formData.barcode,
      metadata: updatedMetadata,
    };

    onSave(updatedProduct);
  };

  return (
    <AnimatePresence>
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        dir="rtl"
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-white rounded-2xl shadow-xl w-full max-w-md overflow-hidden flex flex-col"
        >
          {/* Header */}
          <div className="px-5 py-4 border-b flex justify-between items-center bg-slate-50">
            <h2 className="text-lg font-bold text-slate-800">التعديل السريع: {product.name}</h2>
            <button
              onClick={onClose}
              className="p-2 hover:bg-slate-200 rounded-full transition-colors"
            >
              <X className="w-5 h-5 text-slate-500" />
            </button>
          </div>

          {/* Body */}
          <div className="p-5 overflow-y-auto max-h-[60vh]">
            <form id="quick-edit-form" onSubmit={handleSubmit} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">اسم المنتج</label>
                <input
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                  required
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    سعر الشراء (دج)
                  </label>
                  <input
                    type="number"
                    name="buyPrice"
                    value={formData.buyPrice}
                    onChange={handleChange}
                    className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                    min="0"
                    step="0.01"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-600 mb-1">
                    سعر البيع (دج)
                  </label>
                  <input
                    type="number"
                    name="sellPrice"
                    value={formData.sellPrice}
                    onChange={handleChange}
                    className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none"
                    min="0"
                    step="0.01"
                    required
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  الباركود الأساسي
                </label>
                <input
                  type="text"
                  name="barcode"
                  value={formData.barcode}
                  onChange={handleChange}
                  className="w-full border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-600 mb-1">
                  باركودات إضافية (اختياري)
                </label>
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={newBarcode}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
                      setNewBarcode(e.target.value)
                    }
                    onKeyDown={handleAddBarcode}
                    placeholder="امسح الباركود الإضافي واضغط Enter"
                    className="flex-1 border rounded-xl px-4 py-2 text-sm focus:ring-2 focus:ring-indigo-500 outline-none font-mono"
                  />
                  <button
                    type="button"
                    onClick={addBarcode}
                    className="bg-indigo-50 text-indigo-600 p-2 rounded-xl hover:bg-indigo-100"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                </div>

                {formData.additionalBarcodes.length > 0 && (
                  <div className="flex flex-wrap gap-2 mt-2">
                    {formData.additionalBarcodes.map((b: string, index: number) => (
                      <div
                        key={index}
                        className="flex items-center gap-1 bg-slate-100 border px-2 py-1 rounded-lg text-xs font-mono"
                      >
                        <span>{b}</span>
                        <button
                          type="button"
                          onClick={() => removeBarcode(b)}
                          className="text-red-500 hover:text-red-700 ml-1"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </form>
          </div>

          {/* Footer */}
          <div className="px-5 py-4 border-t bg-slate-50 flex gap-3">
            <button
              type="submit"
              form="quick-edit-form"
              className="flex-1 bg-indigo-600 text-white font-bold py-2.5 rounded-xl hover:bg-indigo-700 transition-colors flex items-center justify-center gap-2"
            >
              <Save className="w-4 h-4" />
              حفظ التعديلات
            </button>
            <button
              type="button"
              onClick={onClose}
              className="flex-1 bg-white border font-bold text-slate-700 py-2.5 rounded-xl hover:bg-slate-50 transition-colors"
            >
              إلغاء
            </button>
          </div>
        </motion.div>
      </div>
    </AnimatePresence>
  );
};
