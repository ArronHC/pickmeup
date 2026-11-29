import React, { useState, useEffect } from 'react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxHeightClass?: string;
}

const EXIT_DURATION_MS = 180;

const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  children,
  maxHeightClass = 'max-h-[90vh]',
}) => {
  const [rendered, setRendered] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      setClosing(false);
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
    }, EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, rendered]);

  if (!rendered) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        className={`absolute inset-0 bg-black/45 dark:bg-black/65 ${
          closing ? 'animate-fade-out' : 'animate-fade-in'
        }`}
        onClick={onClose}
      />

      <div
        className={`relative w-full max-w-lg sheet-surface rounded-t-[26px] shadow-2xl flex flex-col ${maxHeightClass} pb-safe ${
          closing ? 'animate-sheet-down' : 'animate-sheet-up'
        }`}
      >
        <div
          className="w-full flex justify-center pt-3 pb-2 cursor-pointer"
          onClick={onClose}
        >
          <div className="w-10 h-1 bg-slate-300 dark:bg-slate-700 rounded-full" />
        </div>
        {children}
      </div>
    </div>
  );
};

export default BottomSheet;
