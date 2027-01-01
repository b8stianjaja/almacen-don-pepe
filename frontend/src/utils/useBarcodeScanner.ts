import { useEffect, useRef } from 'react';
import { readScannerBounceGuardMs, sanitizeScannerText } from './barcode';

export interface BarcodeScanMeta {
  rawCode: string;
  code: string;
  charCount: number;
  avgKeyMs: number;
  terminator: 'Enter' | 'Tab';
  layoutCorrected: boolean;
}

interface UseBarcodeScannerOptions {
  enabled: boolean;
  allowInModal?: boolean;
  ignoreBounceGuard?: boolean;
  onScan: (barcode: string, meta: BarcodeScanMeta) => void;
}

// Tuned for both wired USB HID and 2.4GHz wireless scanners on Windows.
const MAX_INTER_KEY_MS = 115;
const MAX_ENTER_DELAY_MS = 220;
const BUFFER_RESET_MS = 260;
const MIN_BARCODE_LENGTH = 4;
const MAX_BARCODE_LENGTH = 64;
const CAPTURE_CHAR_PATTERN = /^[^\s]$/;
const VALID_SCANNED_CODE_PATTERN = /^[A-Za-z0-9._+-=]+$/;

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
 * repairing common US-HID-on-Spanish-Chile keyboard layout mismatches, guarding against
 * hardware double-fire bounce, and preventing trailing Enter/Tab from clicking focused buttons.
 */
export function useBarcodeScanner({
  enabled,
  allowInModal = false,
  ignoreBounceGuard = false,
  onScan,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const bufferRef = useRef('');
  const firstKeyTimeRef = useRef(0);
  const lastKeyTimeRef = useRef(0);
  const keyCountRef = useRef(0);
  const resetTimerRef = useRef<number | null>(null);
  const lastAcceptedCodeRef = useRef('');
  const lastAcceptedAtRef = useRef(0);

  useEffect(() => {
    const clearBuffer = () => {
      bufferRef.current = '';
      firstKeyTimeRef.current = 0;
      lastKeyTimeRef.current = 0;
      keyCountRef.current = 0;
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
        (!allowInModal && document.querySelector('[aria-modal="true"]') !== null) ||
        isEditableElement(event.target) ||
        isEditableElement(document.activeElement)
      ) {
        clearBuffer();
        return;
      }

      const now = Date.now();
      const key = event.key;

      if (key === 'Enter' || key === 'Tab') {
        const rawCode = bufferRef.current;
        const firstTime = firstKeyTimeRef.current;
        const lastTime = lastKeyTimeRef.current;
        const charCount = keyCountRef.current;
        const elapsed = now - lastTime;

        if (rawCode.length >= MIN_BARCODE_LENGTH && elapsed <= MAX_ENTER_DELAY_MS) {
          event.preventDefault();
          event.stopPropagation();

          const { code, layoutCorrected } = sanitizeScannerText(rawCode, {
            fixChileanHidLayout: true,
          });
          const avgKeyMs =
            charCount > 1 ? Math.round((lastTime - firstTime) / (charCount - 1)) : 0;

          clearBuffer();

          if (
            code.length < MIN_BARCODE_LENGTH ||
            !VALID_SCANNED_CODE_PATTERN.test(code)
          ) {
            return;
          }

          if (!ignoreBounceGuard) {
            const guardMs = readScannerBounceGuardMs();
            if (
              code === lastAcceptedCodeRef.current &&
              now - lastAcceptedAtRef.current < guardMs
            ) {
              return;
            }
          }

          lastAcceptedCodeRef.current = code;
          lastAcceptedAtRef.current = now;

          onScanRef.current(code, {
            rawCode,
            code,
            charCount,
            avgKeyMs,
            terminator: key,
            layoutCorrected,
          });
        } else {
          clearBuffer();
        }
        return;
      }

      if (key.length === 1 && CAPTURE_CHAR_PATTERN.test(key)) {
        const elapsed = now - lastKeyTimeRef.current;
        if (bufferRef.current.length === 0 || elapsed <= MAX_INTER_KEY_MS) {
          if (bufferRef.current.length === 0) {
            firstKeyTimeRef.current = now;
            keyCountRef.current = 0;
          }
          if (bufferRef.current.length < MAX_BARCODE_LENGTH) {
            bufferRef.current += key;
            keyCountRef.current += 1;
          }
        } else {
          bufferRef.current = key;
          firstKeyTimeRef.current = now;
          keyCountRef.current = 1;
        }
        lastKeyTimeRef.current = now;

        if (resetTimerRef.current !== null) {
          window.clearTimeout(resetTimerRef.current);
        }
        resetTimerRef.current = window.setTimeout(() => {
          clearBuffer();
        }, BUFFER_RESET_MS);
        return;
      }

      if (key !== 'Shift' && key !== 'Dead' && key !== 'CapsLock') {
        clearBuffer();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      clearBuffer();
    };
  }, [enabled, allowInModal, ignoreBounceGuard]);
}
