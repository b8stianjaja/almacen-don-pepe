import { useEffect, useRef, useState } from 'react';
import type {
  PricingMode,
  Product,
  ProductCategory,
  ProductPayload,
} from '../types/domain';
import {
  CATEGORY_LABELS,
  formatClp,
  formatGrams,
  formatPriceWithUnit,
  formatStockAmount,
  getDefaultMinStockAmount,
  isWeightedMode,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  onSave: (payload: ProductPayload, editingId: number | null) => Promise<void>;
  onClose: () => void;
}

type WeightInputUnit = 'kg' | 'g';

const CATEGORIES: ProductCategory[] = [
  'abarrotes',
  'verduras',
  'frutas',
  'pan',
  'otros',
];

const PRICING_MODES: PricingMode[] = ['unit', 'weight_g', 'bundle', 'pan'];

function formatInitialMinStockWeight(grams: number): {
  unit: WeightInputUnit;
  value: string;
} {
  if (grams >= 1000) {
    const kg = grams / 1000;
    return {
      unit: 'kg',
      value: Number.isInteger(kg) ? String(kg) : String(kg).replace('.', ','),
    };
  }
  return { unit: 'g', value: String(grams) };
}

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
  const [minStockInput, setMinStockInput] = useState('');
  const [minStockWeightUnit, setMinStockWeightUnit] =
    useState<WeightInputUnit>('kg');
  const [quickAccess, setQuickAccess] = useState(false);
  const [active, setActive] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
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
      if (editingProduct.minStockAmount !== null) {
        if (isWeightedMode(editingProduct.pricingMode)) {
          const formatted = formatInitialMinStockWeight(
            editingProduct.minStockAmount
          );
          setMinStockWeightUnit(formatted.unit);
          setMinStockInput(formatted.value);
        } else {
          setMinStockWeightUnit('kg');
          setMinStockInput(String(editingProduct.minStockAmount));
        }
      } else {
        setMinStockWeightUnit('kg');
        setMinStockInput('');
      }
      setQuickAccess(editingProduct.quickAccess);
      setActive(editingProduct.active);
    } else {
      setName('');
      setBarcode('');
      setCategory('abarrotes');
      setPricingMode('unit');
      setSalePriceInput('');
      setCostInput('0');
      setMinStockInput('');
      setMinStockWeightUnit('kg');
      setQuickAccess(false);
      setActive(true);
    }

    setErrorMessage(null);
    setIsSaving(false);
    submittingRef.current = false;
  }, [open, editingProduct]);

  useModalDialog({
    open,
    busy: isSaving,
    onClose,
    dialogRef,
    initialFocusRef: nameInputRef,
  });

  if (!open) {
    return null;
  }

  const weighted = isWeightedMode(pricingMode);
  const parsedSalePrice = parseDigitsToInt(salePriceInput);
  const parsedCost = parseDigitsToInt(costInput) ?? 0;

  const trimmedMinStock = minStockInput.trim();
  const parsedMinStock =
    trimmedMinStock === ''
      ? null
      : weighted
        ? parseWeightInputToGrams(trimmedMinStock, minStockWeightUnit)
        : /^\d+$/.test(trimmedMinStock)
          ? parseDigitsToInt(trimmedMinStock)
          : null;

  const defaultMinStockLabel = formatStockAmount(
    getDefaultMinStockAmount(pricingMode),
    pricingMode
  );

  const priceLabel = weighted
    ? 'Precio de venta por kilo (CLP)'
    : pricingMode === 'bundle'
      ? 'Precio de venta por atado (CLP)'
      : 'Precio de venta por unidad (CLP)';

  const costLabel = weighted
    ? 'Costo referencial por kilo (CLP)'
    : 'Costo referencial (CLP)';

  const minStockLabel = weighted
    ? minStockWeightUnit === 'kg'
      ? 'Stock mínimo en kilos (opcional)'
      : 'Stock mínimo en gramos (opcional)'
    : pricingMode === 'bundle'
      ? 'Stock mínimo en atados (opcional)'
      : 'Stock mínimo en unidades (opcional)';

  const handlePricingModeChange = (nextMode: PricingMode) => {
    if (isWeightedMode(nextMode) !== weighted) {
      setMinStockInput('');
      setMinStockWeightUnit('kg');
    }
    setPricingMode(nextMode);
  };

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

    if (
      trimmedMinStock !== '' &&
      (parsedMinStock === null || parsedMinStock <= 0)
    ) {
      setErrorMessage(
        weighted
          ? 'Ingrese un stock mínimo válido mayor a 0 (ej: 3 kg o 500 g), o déjelo vacío para usar el valor por defecto.'
          : 'Ingrese un stock mínimo entero mayor a 0, o déjelo vacío para usar el valor por defecto.'
      );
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
          minStockAmount: parsedMinStock,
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
        ref={dialogRef}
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
                    handlePricingModeChange('pan');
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
                  handlePricingModeChange(event.target.value as PricingMode)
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
                maxLength={9}
                className="input input--numeric"
                value={salePriceInput}
                onChange={(event) =>
                  setSalePriceInput(
                    event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                  )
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
                maxLength={9}
                className="input input--numeric"
                value={costInput}
                onChange={(event) =>
                  setCostInput(
                    event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                  )
                }
                placeholder="Ej: 1450"
                disabled={isSaving}
              />
              <span className="field-hint">
                {parsedSalePrice !== null &&
                parsedSalePrice > 0 &&
                parsedCost > 0 ? (
                  parsedCost >= parsedSalePrice ? (
                    <span className="text-danger-strong">
                      Atención: el costo iguala o supera el precio de venta.
                    </span>
                  ) : (
                    <>
                      Margen estimado:{' '}
                      <strong className="text-success-strong">
                        {formatClp(parsedSalePrice - parsedCost)}
                      </strong>
                    </>
                  )
                ) : (
                  'Opcional (0 si aún no registra costo)'
                )}
              </span>
            </div>
          </div>

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="product-min-stock" className="field-label">
                {minStockLabel}
              </label>
              {weighted && (
                <div
                  className="segmented-control segmented-control--tight"
                  role="tablist"
                  aria-label="Unidad de stock mínimo"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={minStockWeightUnit === 'kg'}
                    className={`segmented-btn ${
                      minStockWeightUnit === 'kg' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => {
                      if (minStockWeightUnit !== 'kg') {
                        if (parsedMinStock !== null) {
                          const kg = parsedMinStock / 1000;
                          setMinStockInput(
                            Number.isInteger(kg)
                              ? String(kg)
                              : String(kg).replace('.', ',')
                          );
                        }
                        setMinStockWeightUnit('kg');
                      }
                    }}
                    disabled={isSaving}
                  >
                    kg
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={minStockWeightUnit === 'g'}
                    className={`segmented-btn ${
                      minStockWeightUnit === 'g' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => {
                      if (minStockWeightUnit !== 'g') {
                        if (parsedMinStock !== null) {
                          setMinStockInput(String(parsedMinStock));
                        }
                        setMinStockWeightUnit('g');
                      }
                    }}
                    disabled={isSaving}
                  >
                    g
                  </button>
                </div>
              )}
            </div>
            <input
              id="product-min-stock"
              type="text"
              inputMode={
                weighted && minStockWeightUnit === 'kg' ? 'decimal' : 'numeric'
              }
              className="input input--numeric"
              value={minStockInput}
              onChange={(event) => {
                const raw = event.target.value;
                setMinStockInput(
                  weighted && minStockWeightUnit === 'kg'
                    ? raw.replace(/[^\d.,]/g, '')
                    : raw.replace(/[^\d]/g, '')
                );
              }}
              placeholder={
                weighted
                  ? minStockWeightUnit === 'kg'
                    ? 'Vacío = 2 kg por defecto'
                    : 'Vacío = 2000 g por defecto'
                  : 'Vacío = 5 por defecto'
              }
              disabled={isSaving}
            />
            <span className="field-hint">
              {parsedMinStock !== null
                ? weighted
                  ? `Avisará "Stock bajo" desde ${formatGrams(parsedMinStock)} (${formatStockAmount(parsedMinStock, pricingMode)}).`
                  : `Avisará "Stock bajo" desde ${formatStockAmount(parsedMinStock, pricingMode)}.`
                : `Si se deja vacío, avisará "Stock bajo" desde ${defaultMinStockLabel}.`}
            </span>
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
                // Prevent USB barcode scanner trailing Enter from submitting the modal prematurely.
                if (event.key === 'Enter') {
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
              className="btn btn--success"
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
