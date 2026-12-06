import React from 'react';
import { Paperclip } from 'lucide-react';
import { Modal } from '../Modal';
import { EntityAttachmentsSection } from './EntityAttachmentsSection';

interface EntityAttachmentsModalProps {
  isOpen: boolean;
  onClose: () => void;
  entityType: string;
  entityId: string | number | null;
  title?: string;
}

export const EntityAttachmentsModal: React.FC<EntityAttachmentsModalProps> = ({
  isOpen,
  onClose,
  entityType,
  entityId,
  title = 'المرفقات الرقمية للسجل',
}) => {
  if (!isOpen || entityId === null || entityId === undefined) return null;

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      maxWidth="max-w-lg"
      title={
        <div className="flex items-center gap-2 text-slate-800 dark:text-slate-100">
          <Paperclip className="w-5 h-5 text-indigo-600 dark:text-indigo-400" />
          <span className="font-bold text-base">{title}</span>
        </div>
      }
    >
      <div className="p-5 space-y-4" dir="rtl">
        <EntityAttachmentsSection
          targets={[{ entityType, entityId }]}
          isActive={isOpen}
          hideWhenEmpty={false}
        />
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-bold hover:bg-slate-200 dark:hover:bg-slate-700"
          >
            إغلاق
          </button>
        </div>
      </div>
    </Modal>
  );
};
