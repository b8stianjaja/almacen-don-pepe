import { useRef, useState } from 'react';
import type { Operator, StoreCategory } from '../types/domain';
import { useModalDialog } from '../utils/useModalDialog';
import { CategoryManagerPanel } from './CategoryManagerPanel';

interface CategoryManagerModalProps {
  open: boolean;
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onCategoriesChanged?: (categories: StoreCategory[]) => void;
  onClose: () => void;
}

export function CategoryManagerModal({
  open,
  activeOperator,
  onRequestOperatorPin,
  onCategoriesChanged,
  onClose,
}: CategoryManagerModalProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  useModalDialog({
    open,
    busy: isBusy,
    onClose,
    dialogRef,
  });

  if (!open) {
    return null;
  }

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isBusy) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide"
        role="dialog"
        aria-modal="true"
        aria-labelledby="category-manager-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="category-manager-modal-title" className="modal-title">
            Administrar categorías
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isBusy}
          >
            Cerrar
          </button>
        </div>

        <CategoryManagerPanel
          activeOperator={activeOperator}
          onRequestOperatorPin={onRequestOperatorPin}
          onCategoriesChanged={onCategoriesChanged}
          onBusyChange={setIsBusy}
          compact
        />
      </div>
    </div>
  );
}
