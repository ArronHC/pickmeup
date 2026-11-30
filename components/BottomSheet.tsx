import React, { useState, useEffect, useRef, useCallback } from 'react';

interface BottomSheetProps {
  isOpen: boolean;
  onClose: () => void;
  children: React.ReactNode;
  maxHeightClass?: string;
}

const EXIT_DURATION_MS = 180;
const DISMISS_DISTANCE_PX = 84;
const DISMISS_VELOCITY_PX_PER_MS = 0.45;
const QUICK_FLICK_MIN_PX = 32;

const findScrollableAncestor = (
  target: EventTarget | null,
  boundary: HTMLElement
): HTMLElement | null => {
  let node = target instanceof HTMLElement ? target : null;
  while (node && node !== boundary) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const isScrollableStyle = overflowY === 'auto' || overflowY === 'scroll';
    if (isScrollableStyle && node.scrollHeight > node.clientHeight + 2) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
};

const BottomSheet: React.FC<BottomSheetProps> = ({
  isOpen,
  onClose,
  children,
  maxHeightClass = 'max-h-[90vh]',
}) => {
  const [rendered, setRendered] = useState(isOpen);
  const [closing, setClosing] = useState(false);

  const sheetRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const handleRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const resetTransforms = useCallback(() => {
    if (sheetRef.current) {
      sheetRef.current.style.transition = '';
      sheetRef.current.style.transform = '';
    }
    if (backdropRef.current) {
      backdropRef.current.style.transition = '';
      backdropRef.current.style.opacity = '';
    }
  }, []);

  useEffect(() => {
    if (isOpen) {
      setRendered(true);
      setClosing(false);
      resetTransforms();
      return;
    }
    if (!rendered) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      setRendered(false);
      setClosing(false);
      resetTransforms();
    }, EXIT_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [isOpen, rendered, resetTransforms]);

  // 弹窗打开时锁定底层页面滚动，防止穿透滑动
  useEffect(() => {
    if (!rendered) return;
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverscroll = document.documentElement.style.overscrollBehaviorY;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehaviorY = 'none';
    return () => {
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overscrollBehaviorY = prevHtmlOverscroll;
    };
  }, [rendered]);

  // 原生非被动触摸拖拽手势：下拉顶部手柄、非滚动头部区域或列表到顶后下拉，均可平滑跟手关闭弹窗
  useEffect(() => {
    if (!rendered || closing) return;
    const sheetEl = sheetRef.current;
    const handleEl = handleRef.current;
    if (!sheetEl) return;

    let tracking = false;
    let dragging = false;
    let startedOnHandle = false;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    let currentDeltaY = 0;
    let scrollableEl: HTMLElement | null = null;

    const applyDragOffset = (offsetY: number) => {
      const clamped = Math.max(0, offsetY);
      currentDeltaY = clamped;
      sheetEl.style.transition = 'none';
      sheetEl.style.transform = `translate3d(0, ${clamped}px, 0)`;
      if (backdropRef.current) {
        const progress = Math.min(1, clamped / 360);
        backdropRef.current.style.transition = 'none';
        backdropRef.current.style.opacity = String(Math.max(0.15, 1 - progress * 0.85));
      }
    };

    const finishDrag = () => {
      if (!tracking) return;
      tracking = false;

      if (!dragging) {
        return;
      }
      dragging = false;

      const elapsed = Math.max(1, Date.now() - startTime);
      const velocity = currentDeltaY / elapsed;
      const shouldDismiss =
        currentDeltaY >= DISMISS_DISTANCE_PX ||
        (currentDeltaY >= QUICK_FLICK_MIN_PX && velocity >= DISMISS_VELOCITY_PX_PER_MS);

      if (shouldDismiss) {
        sheetEl.style.transition = `transform ${EXIT_DURATION_MS}ms cubic-bezier(0.32, 0.72, 0, 1)`;
        sheetEl.style.transform = 'translate3d(0, 105%, 0)';
        if (backdropRef.current) {
          backdropRef.current.style.transition = `opacity ${EXIT_DURATION_MS}ms ease-out`;
          backdropRef.current.style.opacity = '0';
        }
        onCloseRef.current();
      } else {
        sheetEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
        sheetEl.style.transform = 'translate3d(0, 0, 0)';
        if (backdropRef.current) {
          backdropRef.current.style.transition = 'opacity 220ms ease-out';
          backdropRef.current.style.opacity = '1';
        }
      }
      currentDeltaY = 0;
    };

    const isEditableInput = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
    };

    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.touches[0];
      const target = event.target;

      startedOnHandle = Boolean(handleEl && target instanceof Node && handleEl.contains(target));
      if (!startedOnHandle && isEditableInput(target)) {
        tracking = false;
        return;
      }

      scrollableEl = startedOnHandle ? null : findScrollableAncestor(target, sheetEl);
      tracking = true;
      dragging = false;
      startX = touch.clientX;
      startY = touch.clientY;
      startTime = Date.now();
      currentDeltaY = 0;
    };

    const onTouchMove = (event: TouchEvent) => {
      if (!tracking || event.touches.length !== 1) return;
      const touch = event.touches[0];
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;

      if (!dragging) {
        // 手柄区只要向下滑动即刻接管；其他区域需确保明显纵向向下且内部列表已处于顶部
        if (startedOnHandle) {
          if (dy > 4) {
            dragging = true;
          } else if (Math.abs(dx) > 14 && Math.abs(dx) > Math.abs(dy)) {
            tracking = false;
            return;
          } else {
            return;
          }
        } else {
          if (dy <= 6 || Math.abs(dx) > Math.abs(dy)) {
            if (dy < -6) {
              tracking = false;
            }
            return;
          }
          if (scrollableEl && scrollableEl.scrollTop > 1) {
            tracking = false;
            return;
          }
          dragging = true;
        }
      }

      if (dragging) {
        if (event.cancelable) {
          event.preventDefault();
        }
        applyDragOffset(dy);
      }
    };

    const onTouchEnd = () => finishDrag();
    const onTouchCancel = () => finishDrag();

    // 桌面鼠标调试兼容：允许拖动顶部手柄下拉关闭
    let mouseDown = false;
    const onMouseDown = (event: MouseEvent) => {
      if (event.button !== 0) return;
      mouseDown = true;
      tracking = true;
      dragging = false;
      startedOnHandle = true;
      startX = event.clientX;
      startY = event.clientY;
      startTime = Date.now();
      currentDeltaY = 0;
    };
    const onMouseMove = (event: MouseEvent) => {
      if (!mouseDown) return;
      const dy = event.clientY - startY;
      if (!dragging && dy > 4) {
        dragging = true;
      }
      if (dragging) {
        event.preventDefault();
        applyDragOffset(dy);
      }
    };
    const onMouseUp = () => {
      if (!mouseDown) return;
      mouseDown = false;
      finishDrag();
    };

    sheetEl.addEventListener('touchstart', onTouchStart, { passive: true });
    sheetEl.addEventListener('touchmove', onTouchMove, { passive: false });
    sheetEl.addEventListener('touchend', onTouchEnd, { passive: true });
    sheetEl.addEventListener('touchcancel', onTouchCancel, { passive: true });

    if (handleEl) {
      handleEl.addEventListener('mousedown', onMouseDown);
      window.addEventListener('mousemove', onMouseMove);
      window.addEventListener('mouseup', onMouseUp);
    }

    return () => {
      sheetEl.removeEventListener('touchstart', onTouchStart);
      sheetEl.removeEventListener('touchmove', onTouchMove);
      sheetEl.removeEventListener('touchend', onTouchEnd);
      sheetEl.removeEventListener('touchcancel', onTouchCancel);
      if (handleEl) {
        handleEl.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('mousemove', onMouseMove);
        window.removeEventListener('mouseup', onMouseUp);
      }
    };
  }, [rendered, closing]);

  if (!rendered) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center overscroll-none">
      <div
        ref={backdropRef}
        className={`absolute inset-0 bg-black/45 dark:bg-black/65 touch-none ${
          closing ? 'animate-fade-out' : 'animate-fade-in'
        }`}
        onClick={onClose}
      />

      <div
        ref={sheetRef}
        className={`relative w-full max-w-lg sheet-surface rounded-t-[26px] shadow-2xl flex flex-col ${maxHeightClass} pb-safe overscroll-contain ${
          closing ? 'animate-sheet-down' : 'animate-sheet-up'
        }`}
      >
        <div
          ref={handleRef}
          aria-label="下拉关闭弹窗"
          className="w-full flex justify-center pt-3.5 pb-3 touch-none select-none cursor-grab active:cursor-grabbing flex-shrink-0"
        >
          <div className="w-11 h-1.5 bg-slate-300 dark:bg-slate-600 rounded-full" />
        </div>
        {children}
      </div>
    </div>
  );
};

export default BottomSheet;
