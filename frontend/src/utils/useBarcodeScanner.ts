import { useEffect, useRef } from 'react';

interface UseBarcodeScannerOptions {
  enabled: boolean;
  onScan: (barcode: string) => void;
}

const MAX_INTER_KEY_MS = 80;
const MAX_ENTER_DELAY_MS = 140;
const MIN_BARCODE_LENGTH = 4;
const MAX_BARCODE_LENGTH = 64;
const BARCODE_CHAR_PATTERN = /^[A-Za-z0-9._-]$/;

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable;
}

/**
 * Captures USB keyboard-wedge barcode scans even when focus is on a button or page body,
 * preventing trailing Enter/Tab from accidentally clicking the focused button.
 */
export function useBarcodeScanner({
  enabled,
  onScan,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const bufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearBuffer = () => {
      bufferRef.current = '';
      lastKeyTimeRef.current = 0;
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
        resetTimerRef.current = null;
      }
    };

    if (!enabled) {
      clearBuffer();
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        document.querySelector('[aria-modal="true"]') !== null ||
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        clearBuffer();
        return;
      }

      const now = Date.now();
      const key = event.key;

      if (key === 'Enter' || key === 'Tab') {
        const scanned = bufferRef.current;
        const elapsed = now - lastKeyTimeRef.current;
        if (
          scanned.length >= MIN_BARCODE_LENGTH &&
          elapsed <= MAX_ENTER_DELAY_MS
        ) {
          event.preventDefault();
          event.stopPropagation();
          clearBuffer();
          onScanRef.current(scanned);
        } else {
          clearBuffer();
        }
        return;
      }

      if (key.length === 1 && BARCODE_CHAR_PATTERN.test(key)) {
        const elapsed = now - lastKeyTimeRef.current;
        if (bufferRef.current.length === 0 || elapsed <= MAX_INTER_KEY_MS) {
          if (bufferRef.current.length < MAX_BARCODE_LENGTH) {
            bufferRef.current += key;
          }
        } else {
          bufferRef.current = key;
        }
        lastKeyTimeRef.current = now;

        if (resetTimerRef.current !== null) {
          window.clearTimeout(resetTimerRef.current);
        }
        resetTimerRef.current = window.setTimeout(() => {
          bufferRef.current = '';
          lastKeyTimeRef.current = 0;
          resetTimerRef.current = null;
        }, 200);
        return;
      }

      if (key !== 'Shift') {
        clearBuffer();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      clearBuffer();
    };
  }, [enabled]);
}
