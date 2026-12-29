import { type RefObject, useEffect, useId } from 'react';

const openModalStack: string[] = [];

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
  ].join(', ');

  return Array.from(container.querySelectorAll<HTMLElement>(selector)).filter(
    (element) => element.offsetParent !== null
  );
}

interface UseModalDialogOptions {
  open: boolean;
  busy?: boolean;
  onClose: () => void;
  dialogRef: RefObject<HTMLDivElement | null>;
  initialFocusRef?: RefObject<HTMLElement | null>;
  enableEscape?: boolean;
}

/**
 * Shared modal ergonomics hook:
 * - Tracks nested modal stack so only the topmost dialog handles Escape & Tab trapping
 * - Locks body scroll safely across nested dialogs
 * - Restores focus to the triggering element when closed
 */
export function useModalDialog({
  open,
  busy = false,
  onClose,
  dialogRef,
  initialFocusRef,
  enableEscape = true,
}: UseModalDialogOptions) {
  const modalId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    const previouslyFocused =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    openModalStack.push(modalId);
    if (openModalStack.length === 1) {
      document.body.style.overflow = 'hidden';
    }

    const focusTimer = window.setTimeout(() => {
      if (openModalStack[openModalStack.length - 1] !== modalId) {
        return;
      }
      if (initialFocusRef?.current) {
        initialFocusRef.current.focus();
      } else if (dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        focusables[0]?.focus();
      }
    }, 25);

    return () => {
      window.clearTimeout(focusTimer);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) {
        openModalStack.splice(idx, 1);
      }
      if (openModalStack.length === 0) {
        document.body.style.overflow = '';
      }
      if (previouslyFocused && document.contains(previouslyFocused)) {
        previouslyFocused.focus();
      }
    };
  }, [open, modalId, dialogRef, initialFocusRef]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openModalStack[openModalStack.length - 1] !== modalId) {
        return;
      }

      if (event.key === 'Escape' && enableEscape && !busy) {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'Tab' && dialogRef.current) {
        const focusables = getFocusableElements(dialogRef.current);
        if (focusables.length === 0) {
          // Keep focus trapped inside the dialog even when all controls are temporarily disabled (busy).
          event.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (event.shiftKey) {
          if (active === first || !dialogRef.current.contains(active)) {
            event.preventDefault();
            last.focus();
          }
        } else if (active === last || !dialogRef.current.contains(active)) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, busy, enableEscape, onClose, dialogRef, modalId]);
}
