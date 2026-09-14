import React from 'react';
import { motion } from 'framer-motion';
import { Modal } from '../../../../shared/components/Modal';
import { Clock, User, Package, PlayCircle, Trash2 } from 'lucide-react';
import { posSounds } from '../../../../shared/utils/audioUtils';
import { HeldCart, CartItem } from '../../../../shared/types';
import { lineTotal as calcLine, roundMoney } from '../../../../core/financial/money';
import { formatDZD } from '../../../../shared/utils/format';

interface HoldCartModalProps {
  isOpen: boolean;
  onClose: () => void;
  heldCarts: HeldCart[];
  onRestoreCart: (cartIndex: number) => void;
  onDeleteCart: (cartIndex: number) => void;
}

export const HoldCartModal = ({
  isOpen,
  onClose,
  heldCarts,
  onRestoreCart,
  onDeleteCart,
}: HoldCartModalProps) => {
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        <>
          <Clock className="text-blue-500" />
          السلال المعلقة
          <span className="bg-blue-100 text-blue-700 text-sm px-2 py-0.5 rounded-full">
            {heldCarts.length}
          </span>
        </>
      }
    >
      <div className="flex-1 overflow-y-auto p-4 space-y-3 custom-scrollbar h-[70vh] max-h-[420px]">
        {heldCarts.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-gray-400">
            <Package size={64} className="opacity-20 mb-4" />
            <p className="text-xl font-bold">لا توجد سلال معلقة حالياً</p>
            <p className="text-sm mt-2">اضغط على زر (تعليق) أو (F8) لتعليق سلة زبون.</p>
          </div>
        ) : (
          heldCarts.map((heldCart: HeldCart, index: number) => {
            const total = roundMoney(
              heldCart.cart.reduce(
                (sum: number, item: CartItem) => sum + calcLine(item.price, item.qty),
                0
              )
            );
            const itemCount = heldCart.cart.reduce(
              (sum: number, item: CartItem) => sum + item.qty,
              0
            );
            const timeStr = new Date(heldCart.timestamp).toLocaleTimeString('ar-DZ', {
              hour: '2-digit',
              minute: '2-digit',
            });

            return (
              <motion.div
                key={heldCart.timestamp}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex items-center justify-between p-4 bg-white border border-gray-100 rounded-2xl shadow-sm hover:shadow-md transition-shadow"
              >
                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-2">
                    <span className="font-bold text-gray-800 flex items-center gap-1">
                      <Clock size={14} className="text-gray-400" /> {timeStr}
                    </span>
                    {heldCart.customer && (
                      <span className="text-sm font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md flex items-center gap-1">
                        <User size={14} /> {heldCart.customer.name}
                      </span>
                    )}
                  </div>
                  <div className="text-sm text-gray-500 flex gap-4">
                    <span>
                      المنتجات: <span className="font-bold text-gray-700">{itemCount}</span>
                    </span>
                    <span>
                      الإجمالي: <span className="font-bold text-gray-700">{formatDZD(total)}</span>
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => {
                      posSounds.playRemove();
                      onDeleteCart(index);
                    }}
                    className="p-3 text-gray-400 hover:text-red-500 hover:bg-red-50 rounded-xl transition-colors"
                    title="حذف نهائياً"
                  >
                    <Trash2 size={20} />
                  </button>
                  <button
                    onClick={() => {
                      posSounds.playSuccess();
                      onRestoreCart(index);
                    }}
                    className="px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-xl shadow-lg shadow-blue-500/30 flex items-center gap-2 transition-all active:scale-95"
                  >
                    <PlayCircle size={20} />
                    استرجاع
                  </button>
                </div>
              </motion.div>
            );
          })
        )}
      </div>
    </Modal>
  );
};
