import React from 'react';

interface ConfirmDialogProps {
  isOpen: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  confirmVariant?: 'danger' | 'default';
  onConfirm: () => void;
  onCancel: () => void;
}

const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  title,
  message,
  confirmLabel = '确定',
  cancelLabel = '取消',
  confirmVariant = 'default',
  onConfirm,
  onCancel,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center">
      <div
        className="absolute inset-0 bg-black/45 dark:bg-black/65 animate-fade-in"
        onClick={onCancel}
      />

      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        className="relative w-[280px] bg-white dark:bg-slate-800 rounded-2xl overflow-hidden shadow-2xl animate-dialog-pop"
      >
        <div className="px-4 pt-5 pb-4 text-center">
          <h3
            id="confirm-dialog-title"
            className="text-[17px] font-semibold text-slate-900 dark:text-white leading-snug"
          >
            {title}
          </h3>
          <p className="mt-1.5 text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
            {message}
          </p>
        </div>

        <div className="h-px bg-slate-200/80 dark:bg-slate-700" />

        <div className="flex">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 py-3 text-[16px] font-normal text-blue-600 dark:text-blue-400 active:bg-slate-100 dark:active:bg-slate-700/60 transition-colors"
          >
            {cancelLabel}
          </button>

          <div className="w-px bg-slate-200/80 dark:bg-slate-700" />

          <button
            type="button"
            onClick={onConfirm}
            className={`flex-1 py-3 text-[16px] font-semibold active:bg-slate-100 dark:active:bg-slate-700/60 transition-colors ${
              confirmVariant === 'danger'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-blue-600 dark:text-blue-400'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};

export default ConfirmDialog;
