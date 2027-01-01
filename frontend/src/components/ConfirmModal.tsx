import { useEffect, useRef } from 'react';
import { animateModalEntrance } from '../utils/motion';
import { useModalDialog } from '../utils/useModalDialog';
import { AlertTriangleIcon, ShieldCheckIcon } from './Icons';

interface ConfirmModalProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancelar',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      animateModalEntrance(backdropRef.current, dialogRef.current);
    }
  }, [open]);

  // Default initial focus to "Cancelar" on confirmation modals so an accidental Enter
  // or stray barcode scanner newline never commits an action unintentionally.
  const initialFocusRef = cancelBtnRef;

  useModalDialog({
    open,
    busy,
    onClose: onCancel,
    dialogRef,
    initialFocusRef,
  });

  if (!open) {
    return null;
  }

  return (
    <div
      ref={backdropRef}
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!busy) {
          onCancel();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--narrow"
        role="dialog"
        aria-modal="true"
        aria-labelledby="confirm-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-title-row">
          <span
            className={`modal-tone-icon modal-tone-icon--${tone}`}
            aria-hidden="true"
          >
            {tone === 'primary' ? (
              <ShieldCheckIcon size={20} />
            ) : (
              <AlertTriangleIcon size={20} />
            )}
          </span>
          <h2 id="confirm-modal-title" className="modal-title">
            {title}
          </h2>
        </div>

        <p className="modal-message">{message}</p>

        <div className="modal-actions">
          <button
            ref={cancelBtnRef}
            type="button"
            className="btn btn--secondary"
            onClick={onCancel}
            disabled={busy}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn btn--${tone}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Procesando…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
