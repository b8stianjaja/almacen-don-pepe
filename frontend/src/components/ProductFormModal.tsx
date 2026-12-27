import { useEffect, useRef, useState } from 'react';
import type {
  PricingMode,
  Product,
  ProductCategory,
  ProductPayload,
} from '../types/domain';
import {
  CATEGORY_LABELS,
  formatPriceWithUnit,
  isWeightedMode,
  parseDigitsToInt,
  PRICING_MODE_LABELS,
} from '../utils/format';

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  onSave: (payload: ProductPayload, editingId: number | null) => Promise<void>;
  onClose: () => void;
}

const CATEGORIES: ProductCategory[] = [
  'abarrotes',
  'verduras',
  'frutas',
  'pan',
  'otros',
];

const PRICING_MODES: PricingMode[] = ['unit', 'weight_g', 'bundle', 'pan'];

export function ProductFormModal({
  open,
  editingProduct,
  onSave,
  onClose,
}: ProductFormModalProps) {
  const [name, setName] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState<ProductCategory>('abarrotes');
  const [pricingMode, setPricingMode] = useState<PricingMode>('unit');
  const [salePriceInput, setSalePriceInput] = useState('');
  const [costInput, setCostInput] = useState('0');
  const [quickAccess, setQuickAccess] = useState(false);
  const [active, setActive] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    if (editingProduct) {
      setName(editingProduct.name);
      setBarcode(editingProduct.barcode ?? '');
      setCategory(editingProduct.category);
      setPricingMode(editingProduct.pricingMode);
      setSalePriceInput(String(editingProduct.salePriceClp));
      setCostInput(String(editingProduct.costClp));
      setQuickAccess(editingProduct.quickAccess);
      setActive(editingProduct.active);
    } else {
      setName('');
      setBarcode('');
      setCategory('abarrotes');
      setPricingMode('unit');
      setSalePriceInput('');
      setCostInput('0');
      setQuickAccess(false);
      setActive(true);
    }

    setErrorMessage(null);
    setIsSaving(false);
    submittingRef.current = false;

    const timer = window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(timer);
  }, [open, editingProduct]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submittingRef.current) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const parsedSalePrice = parseDigitsToInt(salePriceInput);
  const parsedCost = parseDigitsToInt(costInput) ?? 0;
  const priceLabel = isWeightedMode(pricingMode)
    ? 'Precio de venta por kilo (CLP)'
    : pricingMode === 'bundle'
      ? 'Precio de venta por atado (CLP)'
      : 'Precio de venta por unidad (CLP)';

  const costLabel = isWeightedMode(pricingMode)
    ? 'Costo referencial por kilo (CLP)'
    : 'Costo referencial (CLP)';

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName === '') {
      setErrorMessage('Ingrese el nombre del producto.');
      return;
    }

    if (parsedSalePrice === null || parsedSalePrice <= 0) {
      setErrorMessage('Ingrese un precio de venta entero mayor a $0.');
      return;
    }

    const trimmedBarcode = barcode.trim();
    if (/\s/.test(trimmedBarcode)) {
      setErrorMessage('El código de barras no debe contener espacios.');
      return;
    }

    submittingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      await onSave(
        {
          name: trimmedName,
          barcode: trimmedBarcode === '' ? null : trimmedBarcode,
          category,
          pricingMode,
          salePriceClp: parsedSalePrice,
          costClp: parsedCost,
          quickAccess,
          active,
        },
        editingProduct?.id ?? null
      );
      onClose();
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el producto.'
      );
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSaving) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2 id="product-modal-title" className="modal-title">
            {editingProduct ? 'Editar producto' : 'Nuevo producto'}
          </h2>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSaving}
          >
            Cerrar
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)} className="form-stack">
          {errorMessage && (
            <div className="alert alert--error" role="alert">
              {errorMessage}
            </div>
          )}

          <div className="field">
            <label htmlFor="product-name" className="field-label">
              Nombre del producto
            </label>
            <input
              ref={nameInputRef}
              id="product-name"
              type="text"
              className="input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Ej: Pan marraqueta, Limones, Arroz 1 kg"
              maxLength={120}
              required
              disabled={isSaving}
            />
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="product-category" className="field-label">
                Categoría
              </label>
              <select
                id="product-category"
                className="input"
                value={category}
                onChange={(event) => {
                  const nextCategory = event.target.value as ProductCategory;
                  setCategory(nextCategory);
                  if (nextCategory === 'pan' && !editingProduct) {
                    setPricingMode('pan');
                  }
                }}
                disabled={isSaving}
              >
                {CATEGORIES.map((item) => (
                  <option key={item} value={item}>
                    {CATEGORY_LABELS[item]}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="product-mode" className="field-label">
                Modo de venta
              </label>
              <select
                id="product-mode"
                className="input"
                value={pricingMode}
                onChange={(event) =>
                  setPricingMode(event.target.value as PricingMode)
                }
                disabled={isSaving}
              >
                {PRICING_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {PRICING_MODE_LABELS[mode]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="product-sale-price" className="field-label">
                {priceLabel}
              </label>
              <input
                id="product-sale-price"
                type="text"
                inputMode="numeric"
                className="input input--numeric"
                value={salePriceInput}
                onChange={(event) =>
                  setSalePriceInput(event.target.value.replace(/[^\d]/g, ''))
                }
                placeholder="Ej: 2200"
                required
                disabled={isSaving}
              />
              {parsedSalePrice !== null && parsedSalePrice > 0 && (
                <span className="field-hint">
                  Vista previa: {formatPriceWithUnit(parsedSalePrice, pricingMode)}
                </span>
              )}
            </div>

            <div className="field">
              <label htmlFor="product-cost" className="field-label">
                {costLabel}
              </label>
              <input
                id="product-cost"
                type="text"
                inputMode="numeric"
                className="input input--numeric"
                value={costInput}
                onChange={(event) =>
                  setCostInput(event.target.value.replace(/[^\d]/g, ''))
                }
                placeholder="Ej: 1450"
                disabled={isSaving}
              />
              <span className="field-hint">
                Opcional (0 si aún no registra costo)
              </span>
            </div>
          </div>

          <div className="field">
            <label htmlFor="product-barcode" className="field-label">
              Código de barras (opcional)
            </label>
            <input
              id="product-barcode"
              type="text"
              className="input input--mono"
              value={barcode}
              onChange={(event) => setBarcode(event.target.value)}
              onKeyDown={(event) => {
                // Prevent USB barcode scanner trailing Enter from submitting incomplete forms.
                if (event.key === 'Enter' && name.trim() === '') {
                  event.preventDefault();
                }
              }}
              placeholder="Escanee o escriba el código (deje vacío si no tiene)"
              maxLength={64}
              disabled={isSaving}
            />
          </div>

          <div className="checkbox-group">
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={quickAccess}
                onChange={(event) => setQuickAccess(event.target.checked)}
                disabled={isSaving}
              />
              <span>Mostrar como botón de acceso rápido en el mostrador</span>
            </label>

            {editingProduct && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(event) => setActive(event.target.checked)}
                  disabled={isSaving}
                />
                <span>Producto activo (disponible para la venta)</span>
              </label>
            )}
          </div>

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={onClose}
              disabled={isSaving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--primary"
              disabled={isSaving}
            >
              {isSaving
                ? 'Guardando…'
                : editingProduct
                  ? 'Guardar cambios'
                  : 'Agregar producto'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
