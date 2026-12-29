import { useEffect, useRef, useState } from 'react';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  PricingMode,
  Product,
  ProductCategory,
  ProductPayload,
} from '../types/domain';
import {
  CATEGORY_LABELS,
  composeSuggestedProductName,
  FORMAT_PRESETS,
  formatClp,
  formatGrams,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatStockAmount,
  isWeightedMode,
  normalizeSearchText,
  normalizeSupplierKey,
  PACK_SIZE_PRESETS,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_MODE_LABELS,
  PRODUCT_GROUP_PRESETS,
  SUPPLIER_PRESETS,
} from '../utils/format';
import { prepareProductImageDataUrl } from '../utils/imageUpload';
import { useModalDialog } from '../utils/useModalDialog';
import { CameraIcon, TrashIcon } from './Icons';
import { ProductImageFrame } from './ProductImageFrame';

export type ProductImageChange =
  | { kind: 'none' }
  | { kind: 'upload'; dataUrl: string }
  | { kind: 'remove' };

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  variantSourceProduct?: Product | null;
  hasActiveOperator: boolean;
  supplierSuggestions?: string[];
  brandSuggestions?: string[];
  groupSuggestions?: string[];
  onSave: (
    payload: ProductPayload,
    editingId: number | null,
    imageChange: ProductImageChange
  ) => Promise<void>;
  onClose: () => void;
}

type WeightInputUnit = 'kg' | 'g';

const CATEGORIES: ProductCategory[] = [
  'abarrotes',
  'bebidas',
  'confites',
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
    return {
      unit: 'kg',
      value: formatGramsAsKgInput(grams),
    };
  }
  return { unit: 'g', value: String(grams) };
}

export function ProductFormModal({
  open,
  editingProduct,
  variantSourceProduct = null,
  hasActiveOperator,
  supplierSuggestions = [],
  brandSuggestions = [],
  groupSuggestions = [],
  onSave,
  onClose,
}: ProductFormModalProps) {
  const { config: storeConfig } = useAppConfig();
  const [name, setName] = useState('');
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState<ProductCategory>('abarrotes');
  const [pricingMode, setPricingMode] = useState<PricingMode>('unit');
  const [productGroup, setProductGroup] = useState('');
  const [brand, setBrand] = useState('');
  const [formatLabel, setFormatLabel] = useState('');
  const [salePriceInput, setSalePriceInput] = useState('');
  const [costInput, setCostInput] = useState('0');
  const [minStockInput, setMinStockInput] = useState('');
  const [minStockWeightUnit, setMinStockWeightUnit] =
    useState<WeightInputUnit>('kg');
  const [supplierName, setSupplierName] = useState('');
  const [defaultPackSizeInput, setDefaultPackSizeInput] = useState('');
  const [quickAccess, setQuickAccess] = useState(false);
  const [active, setActive] = useState(true);
  const [imageChange, setImageChange] = useState<ProductImageChange>({
    kind: 'none',
  });
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [barcodeScannedHint, setBarcodeScannedHint] = useState(false);
  const wasOpenRef = useRef(false);
  const prevTargetKeyRef = useRef<string | null>(null);

  // Reset form ONLY when modal opens (false -> true) or switches target product/variant,
  // so background refreshes never wipe typed fields.
  useEffect(() => {
    const currentTargetKey = editingProduct
      ? `edit:${editingProduct.id}`
      : variantSourceProduct
        ? `variant:${variantSourceProduct.id}`
        : 'new';
    const justOpened = open && !wasOpenRef.current;
    const switchedTarget =
      open && wasOpenRef.current && prevTargetKeyRef.current !== currentTargetKey;

    wasOpenRef.current = open;
    prevTargetKeyRef.current = currentTargetKey;

    if (!justOpened && !switchedTarget) {
      return;
    }

    if (editingProduct) {
      setName(editingProduct.name);
      setNameManuallyEdited(true);
      setBarcode(editingProduct.barcode ?? '');
      setCategory(editingProduct.category);
      setPricingMode(editingProduct.pricingMode);
      setProductGroup(editingProduct.productGroup ?? '');
      setBrand(editingProduct.brand ?? '');
      setFormatLabel(editingProduct.formatLabel ?? '');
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
      setSupplierName(editingProduct.supplierName ?? '');
      setDefaultPackSizeInput(
        editingProduct.defaultPackSize !== null
          ? String(editingProduct.defaultPackSize)
          : ''
      );
      setQuickAccess(editingProduct.quickAccess);
      setActive(editingProduct.active);
    } else if (variantSourceProduct) {
      const nextGroup = variantSourceProduct.productGroup ?? '';
      const nextBrand = variantSourceProduct.brand ?? '';
      const suggested = composeSuggestedProductName(nextGroup, nextBrand, '');
      setName(suggested !== '' ? suggested : variantSourceProduct.name);
      setNameManuallyEdited(suggested === '');
      setBarcode('');
      setCategory(variantSourceProduct.category);
      setPricingMode(variantSourceProduct.pricingMode);
      setProductGroup(nextGroup);
      setBrand(nextBrand);
      setFormatLabel('');
      setSalePriceInput('');
      setCostInput('0');
      if (variantSourceProduct.minStockAmount !== null) {
        if (isWeightedMode(variantSourceProduct.pricingMode)) {
          const formatted = formatInitialMinStockWeight(
            variantSourceProduct.minStockAmount
          );
          setMinStockWeightUnit(formatted.unit);
          setMinStockInput(formatted.value);
        } else {
          setMinStockWeightUnit('kg');
          setMinStockInput(String(variantSourceProduct.minStockAmount));
        }
      } else {
        setMinStockWeightUnit('kg');
        setMinStockInput('');
      }
      setSupplierName(variantSourceProduct.supplierName ?? '');
      setDefaultPackSizeInput(
        variantSourceProduct.defaultPackSize !== null
          ? String(variantSourceProduct.defaultPackSize)
          : ''
      );
      setQuickAccess(false);
      setActive(true);
    } else {
      setName('');
      setNameManuallyEdited(false);
      setBarcode('');
      setCategory('abarrotes');
      setPricingMode('unit');
      setProductGroup('');
      setBrand('');
      setFormatLabel('');
      setSalePriceInput('');
      setCostInput('0');
      setMinStockInput('');
      setMinStockWeightUnit('kg');
      setSupplierName('');
      setDefaultPackSizeInput('');
      setQuickAccess(false);
      setActive(true);
    }

    setImageChange({ kind: 'none' });
    setBarcodeScannedHint(false);
    setIsProcessingImage(false);
    setIsDragActive(false);
    setErrorMessage(null);
    setIsSaving(false);
    submittingRef.current = false;
  }, [open, editingProduct, variantSourceProduct]);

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

  const trimmedPackSize = defaultPackSizeInput.trim();
  const parsedPackSize =
    weighted || trimmedPackSize === ''
      ? null
      : /^\d+$/.test(trimmedPackSize)
        ? parseDigitsToInt(trimmedPackSize)
        : null;

  const supplierChips = (() => {
    const seen = new Map<string, string>();
    for (const preset of SUPPLIER_PRESETS) {
      seen.set(normalizeSupplierKey(preset), preset);
    }
    for (const custom of supplierSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSupplierKey(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    return Array.from(seen.values());
  })();

  const groupOptionValues = (() => {
    const seen = new Map<string, string>();
    for (const custom of groupSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSearchText(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    for (const preset of PRODUCT_GROUP_PRESETS) {
      const key = normalizeSearchText(preset);
      if (!seen.has(key)) {
        seen.set(key, preset);
      }
    }
    return Array.from(seen.values());
  })();

  const brandOptionValues = (() => {
    const seen = new Map<string, string>();
    for (const custom of brandSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSearchText(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    return Array.from(seen.values());
  })();

  const normalizedCurrentSupplier = normalizeSupplierKey(supplierName);
  const normalizedCurrentFormat = normalizeSearchText(formatLabel);
  const suggestedComposedName = composeSuggestedProductName(
    productGroup,
    brand,
    formatLabel
  );

  const syncNameFromAttributes = (
    nextGroup: string,
    nextBrand: string,
    nextFormat: string
  ) => {
    if (!editingProduct && !nameManuallyEdited) {
      const composed = composeSuggestedProductName(
        nextGroup,
        nextBrand,
        nextFormat
      );
      if (composed !== '') {
        setName(composed);
      }
    }
  };

  const defaultMinStockAmount = weighted
    ? storeConfig.thresholds.lowStockGrams
    : storeConfig.thresholds.lowStockUnit;

  const defaultMinStockLabel = formatStockAmount(
    defaultMinStockAmount,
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
      if (isWeightedMode(nextMode)) {
        setDefaultPackSizeInput('');
      }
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

    if (
      parsedSalePrice === null ||
      parsedSalePrice <= 0 ||
      parsedSalePrice > storeConfig.limits.maxClpAmount
    ) {
      setErrorMessage(
        `Ingrese un precio de venta entero entre $1 y ${formatClp(storeConfig.limits.maxClpAmount)}.`
      );
      return;
    }

    if (parsedCost < 0 || parsedCost > storeConfig.limits.maxClpAmount) {
      setErrorMessage(
        `El costo debe estar entre $0 y ${formatClp(storeConfig.limits.maxClpAmount)}.`
      );
      return;
    }

    const maxMinStock = weighted
      ? storeConfig.limits.maxBulkGrams
      : storeConfig.limits.maxBulkQuantity;

    if (
      trimmedMinStock !== '' &&
      (parsedMinStock === null ||
        parsedMinStock <= 0 ||
        parsedMinStock > maxMinStock)
    ) {
      setErrorMessage(
        weighted
          ? `Ingrese un stock mínimo válido entre 1 g y ${formatGrams(maxMinStock)}, o déjelo vacío.`
          : `Ingrese un stock mínimo entero entre 1 y ${maxMinStock.toLocaleString('es-CL')}, o déjelo vacío.`
      );
      return;
    }

    if (
      !weighted &&
      trimmedPackSize !== '' &&
      (parsedPackSize === null || parsedPackSize <= 0 || parsedPackSize > 10000)
    ) {
      setErrorMessage(
        'Las unidades por pack deben ser un número entero entre 1 y 10.000, o déjelo vacío.'
      );
      return;
    }

    const trimmedBarcode = barcode.trim();
    if (/\s/.test(trimmedBarcode)) {
      setErrorMessage('El código de barras no debe contener espacios.');
      return;
    }

    const trimmedSupplier = supplierName.trim();
    const trimmedBrand = brand.trim();
    const trimmedFormat = formatLabel.trim();
    const trimmedGroup = productGroup.trim();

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
          supplierName: trimmedSupplier === '' ? null : trimmedSupplier,
          brand: trimmedBrand === '' ? null : trimmedBrand,
          formatLabel: trimmedFormat === '' ? null : trimmedFormat,
          productGroup: trimmedGroup === '' ? null : trimmedGroup,
          defaultPackSize: weighted ? null : parsedPackSize,
          quickAccess,
          active,
        },
        editingProduct?.id ?? null,
        imageChange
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

  const previewImageUrl =
    imageChange.kind === 'upload'
      ? imageChange.dataUrl
      : imageChange.kind === 'remove'
        ? null
        : (editingProduct?.imageUrl ?? null);

  const handleImageFileSelected = async (file: File | null) => {
    if (!file || isSaving || isProcessingImage) {
      return;
    }
    setErrorMessage(null);
    setIsProcessingImage(true);
    try {
      const preparedDataUrl = await prepareProductImageDataUrl(file);
      setImageChange({ kind: 'upload', dataUrl: preparedDataUrl });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo procesar la foto seleccionada.'
      );
    } finally {
      setIsProcessingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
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
          <div>
            <h2 id="product-modal-title" className="modal-title">
              {editingProduct
                ? 'Editar producto'
                : variantSourceProduct
                  ? 'Nueva presentación / variante'
                  : 'Nuevo producto'}
            </h2>
            {!editingProduct && variantSourceProduct && (
              <p className="panel-subtitle">
                Basado en <strong>{variantSourceProduct.name}</strong> · Ajuste
                tamaño, marca, código de barras y precios.
              </p>
            )}
          </div>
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

          {/* Generous Visual Product Photo Placeholder & Dropzone */}
          <div className="field">
            <div className="field-label-row">
              <span className="field-label">Foto del producto (opcional)</span>
              {previewImageUrl && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setImageChange({ kind: 'remove' })}
                  disabled={isSaving || isProcessingImage}
                >
                  <TrashIcon size={14} />
                  <span>Quitar foto</span>
                </button>
              )}
            </div>

            <div
              className={`photo-dropzone ${
                isDragActive ? 'photo-dropzone--drag' : ''
              }`}
              onDragOver={(event) => {
                event.preventDefault();
                if (!isSaving && !isProcessingImage) {
                  setIsDragActive(true);
                }
              }}
              onDragLeave={() => setIsDragActive(false)}
              onDrop={(event) => {
                event.preventDefault();
                setIsDragActive(false);
                const droppedFile = event.dataTransfer.files?.[0] ?? null;
                void handleImageFileSelected(droppedFile);
              }}
            >
              <button
                type="button"
                className="photo-dropzone-trigger"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSaving || isProcessingImage}
              >
                <ProductImageFrame
                  imageUrl={previewImageUrl}
                  category={category}
                  productName={name.trim() || 'Vista previa del producto'}
                  size="dropzone"
                  showPlaceholderPrompt
                  promptLabel={
                    isProcessingImage
                      ? 'Optimizando foto…'
                      : 'Haz clic o arrastra una foto aquí'
                  }
                />
                {previewImageUrl && (
                  <span className="photo-dropzone-overlay">
                    <CameraIcon size={16} />
                    <span>
                      {isProcessingImage ? 'Optimizando…' : 'Cambiar foto'}
                    </span>
                  </span>
                )}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="sr-only"
                aria-label="Seleccionar foto del producto"
                onChange={(event) => {
                  const chosen = event.target.files?.[0] ?? null;
                  void handleImageFileSelected(chosen);
                }}
              />
            </div>
            <span className="field-hint">
              Se guarda 100% local en tu equipo (JPG, PNG o WebP, optimizada automáticamente).
              {imageChange.kind !== 'none' && !hasActiveOperator
                ? ' Requiere PIN de operador activo para guardar el cambio de foto.'
                : ''}
            </span>
          </div>

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="product-name" className="field-label">
                Nombre visible del producto
              </label>
              {suggestedComposedName !== '' &&
                suggestedComposedName !== name.trim() && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setName(suggestedComposedName);
                      setNameManuallyEdited(false);
                    }}
                    disabled={isSaving}
                  >
                    Armar: "{suggestedComposedName}"
                  </button>
                )}
            </div>
            <input
              ref={nameInputRef}
              id="product-name"
              type="text"
              className="input"
              value={name}
              onChange={(event) => {
                const nextVal = event.target.value;
                setName(nextVal);
                setNameManuallyEdited(nextVal.trim() !== '');
              }}
              placeholder="Ej: Mayonesa Hellmann's Clásica 400 g, Pan marraqueta, Limones"
              maxLength={120}
              required
              disabled={isSaving}
            />
          </div>

          <div className="product-attributes-box">
            <div className="product-attributes-header">
              <span className="field-label">
                Detalle de presentación (opcional)
              </span>
              <span className="field-hint">
                Ideal para diferenciar marcas y tamaños (ej: Mayonesa Hellmann's
                400 g vs. JB 500 g).
              </span>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <label htmlFor="product-group" className="field-label">
                  Tipo / familia
                </label>
                <input
                  id="product-group"
                  type="text"
                  list="product-group-suggestions"
                  className="input"
                  value={productGroup}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    setProductGroup(nextVal);
                    syncNameFromAttributes(nextVal, brand, formatLabel);
                  }}
                  placeholder="Ej: Mayonesa, Ketchup, Bebida"
                  maxLength={60}
                  disabled={isSaving}
                />
                <datalist id="product-group-suggestions">
                  {groupOptionValues.map((opt) => (
                    <option key={opt} value={opt} />
                  ))}
                </datalist>
              </div>

              <div className="field">
                <label htmlFor="product-brand" className="field-label">
                  Marca
                </label>
                <input
                  id="product-brand"
                  type="text"
                  list="product-brand-suggestions"
                  className="input"
                  value={brand}
                  onChange={(event) => {
                    const nextVal = event.target.value;
                    setBrand(nextVal);
                    syncNameFromAttributes(productGroup, nextVal, formatLabel);
                  }}
                  placeholder="Ej: Hellmann's, JB, Heinz, Colún"
                  maxLength={80}
                  disabled={isSaving}
                />
                <datalist id="product-brand-suggestions">
                  {brandOptionValues.map((opt) => (
                    <option key={opt} value={opt} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="field">
              <label htmlFor="product-format" className="field-label">
                Tamaño / formato
              </label>
              <input
                id="product-format"
                type="text"
                className="input"
                value={formatLabel}
                onChange={(event) => {
                  const nextVal = event.target.value;
                  setFormatLabel(nextVal);
                  syncNameFromAttributes(productGroup, brand, nextVal);
                }}
                placeholder={
                  weighted
                    ? 'Opcional (ej: Malla, Bolsa)'
                    : 'Ej: 200 g, 400 g, 800 g, 1,5 L'
                }
                maxLength={40}
                disabled={isSaving}
              />
              {!weighted && (
                <div className="preset-row" aria-label="Tamaños frecuentes">
                  {FORMAT_PRESETS.map((size) => {
                    const isSelected =
                      normalizedCurrentFormat !== '' &&
                      normalizeSearchText(size) === normalizedCurrentFormat;
                    return (
                      <button
                        key={size}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          isSelected ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          const nextFormat = isSelected ? '' : size;
                          setFormatLabel(nextFormat);
                          syncNameFromAttributes(productGroup, brand, nextFormat);
                        }}
                        disabled={isSaving}
                      >
                        {size}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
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
              {editingProduct && editingProduct.stockAmount !== 0 && (
                <span className="field-hint">
                  Stock actual:{' '}
                  {formatStockAmount(
                    editingProduct.stockAmount,
                    editingProduct.pricingMode
                  )}
                  . Cambiar entre unidad y peso requiere stock en 0.
                </span>
              )}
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
                      <strong className="text-success-strong tabular-nums">
                        +{formatClp(parsedSalePrice - parsedCost)} (
                        {Math.round(
                          ((parsedSalePrice - parsedCost) / parsedSalePrice) *
                            100
                        )}
                        %)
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
                          setMinStockInput(formatGramsAsKgInput(parsedMinStock));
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
                    ? `Vacío = ${formatGramsAsKgInput(storeConfig.thresholds.lowStockGrams)} kg por defecto`
                    : `Vacío = ${storeConfig.thresholds.lowStockGrams} g por defecto`
                  : `Vacío = ${storeConfig.thresholds.lowStockUnit} por defecto`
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
            <label htmlFor="product-supplier" className="field-label">
              Proveedor / distribuidora (opcional)
            </label>
            <input
              id="product-supplier"
              type="text"
              className="input"
              value={supplierName}
              onChange={(event) => setSupplierName(event.target.value)}
              placeholder="Ej: Coca-Cola, CCU, Fruna, Feria, Mayorista"
              maxLength={120}
              disabled={isSaving}
            />
            <div className="preset-row">
              {supplierChips.map((chip) => {
                const isSelected =
                  normalizedCurrentSupplier !== '' &&
                  normalizeSupplierKey(chip) === normalizedCurrentSupplier;
                return (
                  <button
                    key={chip}
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      isSelected ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setSupplierName(isSelected ? '' : chip)}
                    disabled={isSaving}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
            <span className="field-hint">
              Quién le vende o trae el camión (ej: Mayorista, Alvi, CCU,
              Coca-Cola). Puede ser distinto a la marca del producto.
            </span>
          </div>

          {!weighted && (
            <div className="field">
              <label htmlFor="product-pack-size" className="field-label">
                Unidades por pack / caja / display (opcional)
              </label>
              <input
                id="product-pack-size"
                type="text"
                inputMode="numeric"
                maxLength={5}
                className="input input--numeric"
                value={defaultPackSizeInput}
                onChange={(event) =>
                  setDefaultPackSizeInput(
                    event.target.value.replace(/[^\d]/g, '').slice(0, 5)
                  )
                }
                placeholder="Ej: 6, 12, 24, 36"
                disabled={isSaving}
              />
              <div className="preset-row">
                {PACK_SIZE_PRESETS.map((size) => (
                  <button
                    key={size}
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      defaultPackSizeInput === String(size)
                        ? 'chip-btn--active'
                        : ''
                    }`}
                    onClick={() =>
                      setDefaultPackSizeInput(
                        defaultPackSizeInput === String(size)
                          ? ''
                          : String(size)
                      )
                    }
                    disabled={isSaving}
                  >
                    Pack ×{size}
                  </button>
                ))}
              </div>
              <span className="field-hint">
                Se rellena automáticamente al ingresar un pedido de camión.
              </span>
            </div>
          )}

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="product-barcode" className="field-label">
                Código de barras (opcional · escáner USB)
              </label>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setBarcodeScannedHint(false);
                  barcodeInputRef.current?.focus();
                  barcodeInputRef.current?.select();
                }}
                disabled={isSaving}
              >
                Enfocar para escanear
              </button>
            </div>
            <input
              ref={barcodeInputRef}
              id="product-barcode"
              type="text"
              className="input input--mono"
              value={barcode}
              onChange={(event) => {
                setBarcode(event.target.value);
                setBarcodeScannedHint(false);
              }}
              onKeyDown={(event) => {
                // Prevent USB barcode scanner trailing Enter from submitting the modal prematurely.
                if (event.key === 'Enter') {
                  event.preventDefault();
                  if (barcode.trim() !== '') {
                    setBarcodeScannedHint(true);
                  }
                }
              }}
              placeholder="Haga clic aquí y dispare el lector USB (o deje vacío si no tiene)"
              maxLength={64}
              disabled={isSaving}
            />
            {barcodeScannedHint && barcode.trim() !== '' && (
              <span className="field-hint text-success-strong">
                Código capturado: {barcode.trim()} · Revise los demás campos y
                presione guardar.
              </span>
            )}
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
