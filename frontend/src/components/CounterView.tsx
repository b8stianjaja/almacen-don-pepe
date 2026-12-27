import { useEffect, useMemo, useRef, useState } from 'react';
import { lookupProductByBarcode } from '../api/products';
import { createQuickSale } from '../api/sales';
import type {
  CreateSalePayload,
  FiadoCustomer,
  Operator,
  PaymentMethod,
  Product,
  RecentSalesResponse,
  SaleRecord,
} from '../types/domain';
import {
  calculateReverseWeightGrams,
  calculateWeightedTotalClp,
  CATEGORY_LABELS,
  formatChileTime,
  formatClp,
  formatFiadoBalanceLabel,
  formatGrams,
  formatPriceWithUnit,
  formatSaleQuantity,
  isWeightedMode,
  parseDigitsToInt,
  PAYMENT_METHOD_LABELS,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';

interface CounterViewProps {
  products: Product[];
  recentSales: RecentSalesResponse | null;
  fiadoCustomers: FiadoCustomer[];
  activeOperator: Operator | null;
  isLoadingData: boolean;
  onRequestOperatorPin: (reason?: string) => void;
  onSaleRecorded: (sale: SaleRecord) => Promise<void>;
}

type WeightInputMode = 'grams' | 'reverse_clp';

const GRAM_PRESETS = [250, 500, 750, 1000];
const REVERSE_CLP_PRESETS = [500, 1000, 1500, 2000, 3000];

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function CounterView({
  products,
  recentSales,
  fiadoCustomers,
  activeOperator,
  isLoadingData,
  onRequestOperatorPin,
  onSaleRecorded,
}: CounterViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(
    null
  );
  const [scannedOverrideProduct, setScannedOverrideProduct] =
    useState<Product | null>(null);

  const [quantityInput, setQuantityInput] = useState('1');
  const [weightMode, setWeightMode] = useState<WeightInputMode>('grams');
  const [gramsInput, setGramsInput] = useState('500');
  const [reverseClpInput, setReverseClpInput] = useState('1000');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    null
  );
  const [neighborFilter, setNeighborFilter] = useState('');
  const [pendingOverLimitPayload, setPendingOverLimitPayload] =
    useState<CreateSalePayload | null>(null);

  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<string | null>(null);
  const [saleError, setSaleError] = useState<string | null>(null);
  const [saleSuccess, setSaleSuccess] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const submittingSaleRef = useRef(false);
  const barcodeLookupRef = useRef(false);

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products]
  );

  const quickAccessProducts = useMemo(
    () => activeProducts.filter((product) => product.quickAccess),
    [activeProducts]
  );

  const activeNeighbors = useMemo(
    () => fiadoCustomers.filter((customer) => customer.active),
    [fiadoCustomers]
  );

  const filteredNeighbors = useMemo(() => {
    const normalized = normalizeText(neighborFilter);
    if (normalized === '') {
      return activeNeighbors;
    }
    return activeNeighbors.filter((neighbor) => {
      const nameMatch = normalizeText(neighbor.name).includes(normalized);
      const noteMatch =
        neighbor.nicknameOrNote !== null &&
        normalizeText(neighbor.nicknameOrNote).includes(normalized);
      return nameMatch || noteMatch;
    });
  }, [activeNeighbors, neighborFilter]);

  const selectedNeighbor = useMemo(() => {
    if (selectedCustomerId === null) {
      return null;
    }
    return (
      activeNeighbors.find((neighbor) => neighbor.id === selectedCustomerId) ??
      null
    );
  }, [activeNeighbors, selectedCustomerId]);

  const selectedProduct = useMemo(() => {
    if (selectedProductId === null) {
      return null;
    }
    const fromCatalog = activeProducts.find(
      (product) => product.id === selectedProductId
    );
    if (fromCatalog) {
      return fromCatalog;
    }
    if (
      scannedOverrideProduct &&
      scannedOverrideProduct.id === selectedProductId &&
      scannedOverrideProduct.active
    ) {
      return scannedOverrideProduct;
    }
    return null;
  }, [activeProducts, selectedProductId, scannedOverrideProduct]);

  const filteredProducts = useMemo(() => {
    const normalized = normalizeText(searchTerm);
    if (normalized === '') {
      return [];
    }

    return activeProducts
      .filter((product) => {
        const nameMatches = normalizeText(product.name).includes(normalized);
        const barcodeMatches =
          product.barcode !== null &&
          product.barcode.toLowerCase().includes(normalized);
        return nameMatches || barcodeMatches;
      })
      .slice(0, 8);
  }, [activeProducts, searchTerm]);

  useEffect(() => {
    searchInputRef.current?.focus();
  }, []);

  const selectProduct = (product: Product, focusValueInput = true) => {
    if (!product.active) {
      setLookupFeedback(
        `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
      );
      return;
    }

    setSelectedProductId(product.id);
    setScannedOverrideProduct(product);
    setQuantityInput('1');
    setWeightMode('grams');
    setGramsInput('500');
    setReverseClpInput('1000');
    setPaymentMethod('cash');
    setSelectedCustomerId(null);
    setNeighborFilter('');
    setPendingOverLimitPayload(null);
    setLookupFeedback(null);
    setSaleError(null);

    if (focusValueInput) {
      window.setTimeout(() => {
        valueInputRef.current?.focus();
        valueInputRef.current?.select();
      }, 20);
    }
  };

  const handleSearchSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (barcodeLookupRef.current || submittingSaleRef.current) {
      return;
    }

    const trimmed = searchTerm.trim();
    if (trimmed === '') {
      return;
    }

    setLookupFeedback(null);
    setSaleError(null);

    // 1. Exact barcode match in already-loaded catalog
    const localBarcodeMatch = products.find(
      (product) => product.barcode !== null && product.barcode === trimmed
    );
    if (localBarcodeMatch) {
      if (!localBarcodeMatch.active) {
        setLookupFeedback(
          `El producto "${localBarcodeMatch.name}" está inactivo en el catálogo.`
        );
        return;
      }
      selectProduct(localBarcodeMatch, true);
      setSearchTerm('');
      return;
    }

    // 2. If it looks like a scanned barcode (no spaces, digits or long code), verify directly against backend
    const looksLikeBarcode = !/\s/.test(trimmed) && /^\d{4,}$/.test(trimmed);
    if (looksLikeBarcode) {
      barcodeLookupRef.current = true;
      setIsLookingUpBarcode(true);
      try {
        const found = await lookupProductByBarcode(trimmed);
        if (!found.active) {
          setLookupFeedback(
            `El producto "${found.name}" está inactivo en el catálogo.`
          );
          return;
        }
        selectProduct(found, true);
        setSearchTerm('');
      } catch (error) {
        setLookupFeedback(
          error instanceof Error
            ? error.message
            : `No se encontró ningún producto con el código "${trimmed}".`
        );
      } finally {
        barcodeLookupRef.current = false;
        setIsLookingUpBarcode(false);
      }
      return;
    }

    // 3. Otherwise select top text match
    if (filteredProducts.length > 0) {
      selectProduct(filteredProducts[0], true);
      setSearchTerm('');
      return;
    }

    setLookupFeedback(`No se encontraron productos para "${trimmed}".`);
  };

  // Compute live preview figures mirroring backend calculation rules
  const calculation = useMemo(() => {
    if (!selectedProduct) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null as number | null,
        errorHint: null as string | null,
      };
    }

    if (isWeightedMode(selectedProduct.pricingMode)) {
      if (weightMode === 'grams') {
        const grams = parseDigitsToInt(gramsInput);
        if (grams === null || grams <= 0) {
          return {
            valid: false,
            totalClp: 0,
            computedGrams: null,
            errorHint: 'Ingrese un peso en gramos mayor a 0.',
          };
        }
        return {
          valid: true,
          totalClp: calculateWeightedTotalClp(grams, selectedProduct.salePriceClp),
          computedGrams: grams,
          errorHint: null,
        };
      }

      const requestedClp = parseDigitsToInt(reverseClpInput);
      if (requestedClp === null || requestedClp <= 0) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: null,
          errorHint: 'Ingrese un monto en CLP mayor a $0.',
        };
      }

      const targetGrams = calculateReverseWeightGrams(
        requestedClp,
        selectedProduct.salePriceClp
      );
      if (targetGrams < 1) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: 0,
          errorHint:
            'El monto es demasiado bajo para el precio por kilo de este producto.',
        };
      }

      return {
        valid: true,
        totalClp: requestedClp,
        computedGrams: targetGrams,
        errorHint: null,
      };
    }

    const quantity = parseDigitsToInt(quantityInput);
    if (quantity === null || quantity <= 0) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null,
        errorHint: 'Ingrese una cantidad entera mayor a 0.',
      };
    }

    return {
      valid: true,
      totalClp: quantity * selectedProduct.salePriceClp,
      computedGrams: null,
      errorHint: null,
    };
  }, [
    selectedProduct,
    weightMode,
    gramsInput,
    reverseClpInput,
    quantityInput,
  ]);

  const projectedFiadoBalanceClp =
    paymentMethod === 'fiado' && selectedNeighbor && calculation.valid
      ? selectedNeighbor.currentBalanceClp + calculation.totalClp
      : null;

  const exceedsSoftLimit =
    paymentMethod === 'fiado' &&
    selectedNeighbor !== null &&
    selectedNeighbor.creditLimitClp !== null &&
    projectedFiadoBalanceClp !== null &&
    projectedFiadoBalanceClp > selectedNeighbor.creditLimitClp;

  const commitSale = async (payload: CreateSalePayload) => {
    if (submittingSaleRef.current) {
      return;
    }

    submittingSaleRef.current = true;
    setIsSubmittingSale(true);
    setSaleError(null);
    setSaleSuccess(null);

    try {
      const response = await createQuickSale(payload);
      const savedSale = response.sale;
      const quantityText = formatSaleQuantity(
        savedSale.pricingMode,
        savedSale.quantity,
        savedSale.grams
      );

      const fiadoSuffix =
        savedSale.paymentMethod === 'fiado' && response.customer
          ? ` · Vecino: ${response.customer.name} (nuevo saldo: ${formatFiadoBalanceLabel(
              response.customer.currentBalanceClp
            )})`
          : '';

      setSaleSuccess(
        `Venta registrada: ${savedSale.productName} (${quantityText}) — ${formatClp(
          savedSale.totalClp
        )} · ${PAYMENT_METHOD_LABELS[savedSale.paymentMethod]}${fiadoSuffix}`
      );
      setPendingOverLimitPayload(null);

      // Reset inputs immediately after backend commit so a refresh hiccup cannot cause a duplicate charge.
      setQuantityInput('1');
      setPaymentMethod('cash');
      setSelectedCustomerId(null);
      setNeighborFilter('');
      searchInputRef.current?.focus();

      try {
        await onSaleRecorded(savedSale);
      } catch (refreshError) {
        console.error('Error al actualizar totales tras registrar la venta:', refreshError);
        setSaleError(
          'La venta quedó registrada, pero no se pudo actualizar el resumen en pantalla. Recargue para ver el total actualizado.'
        );
      }
    } catch (error) {
      setPendingOverLimitPayload(null);
      setSaleError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar la venta.'
      );
    } finally {
      submittingSaleRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  const handleRecordSale = async (event?: React.FormEvent) => {
    if (event) {
      event.preventDefault();
    }

    if (submittingSaleRef.current || !selectedProduct || !calculation.valid) {
      return;
    }

    if (!activeOperator) {
      setSaleError(
        'Debe ingresar su PIN de operador antes de registrar una venta.'
      );
      onRequestOperatorPin(
        'Active su PIN de operador para registrar ventas en el mostrador.'
      );
      return;
    }

    if (paymentMethod === 'fiado' && !selectedNeighbor) {
      setSaleError('Seleccione un vecino antes de registrar una venta fiada.');
      return;
    }

    const payload: CreateSalePayload = {
      operatorId: activeOperator.id,
      productId: selectedProduct.id,
      paymentMethod,
    };

    if (paymentMethod === 'fiado' && selectedNeighbor) {
      payload.customerId = selectedNeighbor.id;
    }

    if (isWeightedMode(selectedProduct.pricingMode)) {
      if (weightMode === 'grams') {
        const grams = parseDigitsToInt(gramsInput);
        if (grams === null || grams <= 0) {
          setSaleError('Ingrese los gramos antes de registrar la venta.');
          return;
        }
        payload.grams = grams;
      } else {
        const requestedClp = parseDigitsToInt(reverseClpInput);
        if (requestedClp === null || requestedClp <= 0) {
          setSaleError('Ingrese el monto en CLP antes de registrar la venta.');
          return;
        }
        payload.requestedClp = requestedClp;
      }
    } else {
      const quantity = parseDigitsToInt(quantityInput);
      if (quantity === null || quantity <= 0) {
        setSaleError('Ingrese la cantidad antes de registrar la venta.');
        return;
      }
      payload.quantity = quantity;
    }

    // Soft credit limit warning: ask staff to confirm explicitly instead of hard-blocking.
    if (exceedsSoftLimit) {
      setPendingOverLimitPayload(payload);
      return;
    }

    await commitSale(payload);
  };

  const adjustQuantity = (delta: number) => {
    const current = parseDigitsToInt(quantityInput) ?? 1;
    const next = Math.max(1, current + delta);
    setQuantityInput(String(next));
  };

  return (
    <div className="counter-layout">
      <div className="counter-main">
        {/* Scan / Search Panel */}
        <section className="panel" aria-label="Búsqueda y escáner">
          <form
            onSubmit={(event) => void handleSearchSubmit(event)}
            className="search-form"
          >
            <label htmlFor="counter-search" className="panel-heading">
              Escanear código de barras o buscar producto
            </label>
            <div className="search-row">
              <input
                ref={searchInputRef}
                id="counter-search"
                type="text"
                className="input input--lg"
                value={searchTerm}
                onChange={(event) => {
                  setSearchTerm(event.target.value);
                  setLookupFeedback(null);
                }}
                placeholder="Escanee código USB o escriba nombre (ej: pan, limones, arroz)…"
                autoComplete="off"
                disabled={isLookingUpBarcode}
              />
              {searchTerm !== '' && (
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => {
                    setSearchTerm('');
                    setLookupFeedback(null);
                    searchInputRef.current?.focus();
                  }}
                >
                  Limpiar
                </button>
              )}
              <button
                type="submit"
                className="btn btn--primary"
                disabled={isLookingUpBarcode || searchTerm.trim() === ''}
              >
                {isLookingUpBarcode ? 'Buscando…' : 'Buscar'}
              </button>
            </div>
          </form>

          {lookupFeedback && (
            <div className="alert alert--warning" role="status">
              {lookupFeedback}
            </div>
          )}

          {searchTerm.trim() !== '' && (
            <div className="search-results" role="region" aria-label="Resultados de búsqueda">
              {filteredProducts.length === 0 ? (
                <p className="empty-inline">
                  Sin coincidencias en el catálogo activo. Presione Enter si escaneó un código.
                </p>
              ) : (
                <ul className="result-list">
                  {filteredProducts.map((product) => (
                    <li key={product.id}>
                      <button
                        type="button"
                        className={`result-item ${
                          selectedProduct?.id === product.id
                            ? 'result-item--selected'
                            : ''
                        }`}
                        onClick={() => {
                          selectProduct(product, true);
                          setSearchTerm('');
                        }}
                      >
                        <div className="result-item-main">
                          <span className="result-item-name">{product.name}</span>
                          <span className="result-item-meta">
                            {CATEGORY_LABELS[product.category]} ·{' '}
                            {PRICING_MODE_LABELS[product.pricingMode]}
                            {product.barcode ? ` · Cód. ${product.barcode}` : ''}
                          </span>
                        </div>
                        <span className="result-item-price">
                          {formatPriceWithUnit(
                            product.salePriceClp,
                            product.pricingMode
                          )}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {/* Quick-Tap Staples */}
          {quickAccessProducts.length > 0 && (
            <div className="quick-access-block">
              <h2 className="section-label">Accesos rápidos</h2>
              <div className="quick-grid">
                {quickAccessProducts.map((product) => {
                  const isSelected = selectedProduct?.id === product.id;
                  return (
                    <button
                      key={product.id}
                      type="button"
                      className={`quick-tile ${
                        isSelected ? 'quick-tile--selected' : ''
                      }`}
                      onClick={() => selectProduct(product, true)}
                    >
                      <span className="quick-tile-name">{product.name}</span>
                      <span className="quick-tile-price">
                        {formatPriceWithUnit(
                          product.salePriceClp,
                          product.pricingMode
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Sale Feedback Banner */}
        {saleSuccess && (
          <div className="alert alert--success" role="status" aria-live="polite">
            {saleSuccess}
          </div>
        )}
        {saleError && (
          <div className="alert alert--error" role="alert">
            {saleError}
          </div>
        )}

        {/* Active Item Calculator & 1-Click Sale */}
        <section className="panel panel--accent" aria-label="Calculadora de venta rápida">
          {!selectedProduct ? (
            <div className="empty-calculator">
              <p className="empty-calculator-title">
                {isLoadingData
                  ? 'Cargando productos del almacén…'
                  : 'Seleccione un producto o escanee un código de barras'}
              </p>
              <p className="empty-calculator-subtitle">
                Use los accesos rápidos de arriba o escanee directamente para calcular el precio y registrar la venta en un clic.
              </p>
            </div>
          ) : (
            <form
              onSubmit={(event) => void handleRecordSale(event)}
              className="calculator-form"
            >
              <div className="selected-header">
                <div>
                  <div className="selected-badges">
                    <span className="pill pill--neutral">
                      {CATEGORY_LABELS[selectedProduct.category]}
                    </span>
                    <span className="pill pill--neutral">
                      {PRICING_MODE_LABELS[selectedProduct.pricingMode]}
                    </span>
                    {selectedProduct.barcode && (
                      <span className="pill pill--mono">
                        {selectedProduct.barcode}
                      </span>
                    )}
                  </div>
                  <h2 className="selected-name">{selectedProduct.name}</h2>
                </div>
                <div className="selected-unit-price">
                  <span className="selected-unit-label">Precio vigente</span>
                  <span className="selected-unit-value">
                    {formatPriceWithUnit(
                      selectedProduct.salePriceClp,
                      selectedProduct.pricingMode
                    )}
                  </span>
                </div>
              </div>

              {isWeightedMode(selectedProduct.pricingMode) ? (
                <div className="weighted-controls">
                  <div
                    className="segmented-control"
                    role="tablist"
                    aria-label="Modo de cálculo por peso"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={weightMode === 'grams'}
                      className={`segmented-btn ${
                        weightMode === 'grams' ? 'segmented-btn--active' : ''
                      }`}
                      onClick={() => {
                        setWeightMode('grams');
                        window.setTimeout(() => {
                          valueInputRef.current?.focus();
                          valueInputRef.current?.select();
                        }, 10);
                      }}
                    >
                      Por gramos (pesa)
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={weightMode === 'reverse_clp'}
                      className={`segmented-btn ${
                        weightMode === 'reverse_clp'
                          ? 'segmented-btn--active'
                          : ''
                      }`}
                      onClick={() => {
                        setWeightMode('reverse_clp');
                        window.setTimeout(() => {
                          valueInputRef.current?.focus();
                          valueInputRef.current?.select();
                        }, 10);
                      }}
                    >
                      Por monto ($)
                    </button>
                  </div>

                  {weightMode === 'grams' ? (
                    <div className="calc-input-block">
                      <label htmlFor="grams-input" className="field-label">
                        Peso en gramos (g)
                      </label>
                      <input
                        ref={valueInputRef}
                        id="grams-input"
                        type="text"
                        inputMode="numeric"
                        className="input input--xl input--numeric"
                        value={gramsInput}
                        onChange={(event) =>
                          setGramsInput(event.target.value.replace(/[^\d]/g, ''))
                        }
                        placeholder="Ej: 450"
                        disabled={isSubmittingSale}
                      />
                      <div className="preset-row">
                        {GRAM_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className="chip-btn"
                            onClick={() => setGramsInput(String(preset))}
                            disabled={isSubmittingSale}
                          >
                            {formatGrams(preset)}
                          </button>
                        ))}
                      </div>
                      <p className="field-hint">
                        El total aplica redondeo chileno al $10 (1–5 hacia abajo, 6–9 hacia arriba).
                      </p>
                    </div>
                  ) : (
                    <div className="calc-input-block">
                      <label htmlFor="reverse-clp-input" className="field-label">
                        Monto pedido por el cliente (CLP)
                      </label>
                      <input
                        ref={valueInputRef}
                        id="reverse-clp-input"
                        type="text"
                        inputMode="numeric"
                        className="input input--xl input--numeric"
                        value={reverseClpInput}
                        onChange={(event) =>
                          setReverseClpInput(
                            event.target.value.replace(/[^\d]/g, '')
                          )
                        }
                        placeholder="Ej: 1000"
                        disabled={isSubmittingSale}
                      />
                      <div className="preset-row">
                        {REVERSE_CLP_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            className="chip-btn"
                            onClick={() => setReverseClpInput(String(preset))}
                            disabled={isSubmittingSale}
                          >
                            {formatClp(preset)}
                          </button>
                        ))}
                      </div>
                      {calculation.valid && calculation.computedGrams !== null && (
                        <div className="scale-callout">
                          <span className="scale-callout-label">
                            Pesar en balanza:
                          </span>
                          <strong className="scale-callout-value">
                            {formatGrams(calculation.computedGrams)}
                          </strong>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <div className="unit-controls">
                  <label htmlFor="quantity-input" className="field-label">
                    {selectedProduct.pricingMode === 'bundle'
                      ? 'Cantidad de atados'
                      : 'Cantidad de unidades'}
                  </label>
                  <div className="stepper-row">
                    <button
                      type="button"
                      className="btn btn--secondary stepper-btn"
                      onClick={() => adjustQuantity(-1)}
                      disabled={isSubmittingSale}
                      aria-label="Disminuir cantidad"
                    >
                      −
                    </button>
                    <input
                      ref={valueInputRef}
                      id="quantity-input"
                      type="text"
                      inputMode="numeric"
                      className="input input--xl input--numeric stepper-input"
                      value={quantityInput}
                      onChange={(event) =>
                        setQuantityInput(event.target.value.replace(/[^\d]/g, ''))
                      }
                      disabled={isSubmittingSale}
                    />
                    <button
                      type="button"
                      className="btn btn--secondary stepper-btn"
                      onClick={() => adjustQuantity(1)}
                      disabled={isSubmittingSale}
                      aria-label="Aumentar cantidad"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              {calculation.errorHint && (
                <p className="inline-error" role="alert">
                  {calculation.errorHint}
                </p>
              )}

              {/* Payment Method */}
              <div className="payment-block">
                <span className="field-label">Medio de pago</span>
                <div className="payment-toggle">
                  <button
                    type="button"
                    className={`payment-btn ${
                      paymentMethod === 'cash' ? 'payment-btn--active' : ''
                    }`}
                    onClick={() => {
                      setPaymentMethod('cash');
                      setSaleError(null);
                    }}
                    disabled={isSubmittingSale}
                  >
                    Efectivo
                  </button>
                  <button
                    type="button"
                    className={`payment-btn ${
                      paymentMethod === 'fiado' ? 'payment-btn--active' : ''
                    }`}
                    onClick={() => {
                      setPaymentMethod('fiado');
                      setSaleError(null);
                    }}
                    disabled={isSubmittingSale}
                  >
                    Fiado
                  </button>
                </div>

                {paymentMethod === 'fiado' && (
                  <div className="fiado-selector-box">
                    <div className="fiado-selector-header">
                      <label
                        htmlFor="counter-neighbor-filter"
                        className="field-label"
                      >
                        Seleccione el vecino para anotar en libreta
                      </label>
                      {selectedNeighbor && (
                        <span className="pill pill--info">
                          Seleccionado: {selectedNeighbor.name}
                        </span>
                      )}
                    </div>

                    {activeNeighbors.length === 0 ? (
                      <div className="alert alert--warning alert--compact">
                        No hay vecinos activos en la libreta. Agréguelos primero
                        en la pestaña <strong>Fiado vecinos</strong>.
                      </div>
                    ) : (
                      <>
                        {activeNeighbors.length > 5 && (
                          <input
                            id="counter-neighbor-filter"
                            type="text"
                            className="input"
                            value={neighborFilter}
                            onChange={(event) =>
                              setNeighborFilter(event.target.value)
                            }
                            placeholder="Filtrar vecino por nombre o apodo…"
                            disabled={isSubmittingSale}
                          />
                        )}

                        {filteredNeighbors.length === 0 ? (
                          <p className="empty-inline">
                            Sin coincidencias para "{neighborFilter}".
                          </p>
                        ) : (
                          <div
                            className="neighbor-picker-grid"
                            role="listbox"
                            aria-label="Vecinos activos para fiado"
                          >
                            {filteredNeighbors.map((neighbor) => {
                              const isChosen =
                                selectedNeighbor?.id === neighbor.id;
                              return (
                                <button
                                  key={neighbor.id}
                                  type="button"
                                  role="option"
                                  aria-selected={isChosen}
                                  className={`neighbor-pick-tile ${
                                    isChosen
                                      ? 'neighbor-pick-tile--selected'
                                      : ''
                                  } ${
                                    neighbor.overCreditLimit
                                      ? 'neighbor-pick-tile--warn'
                                      : ''
                                  }`}
                                  onClick={() => {
                                    setSelectedCustomerId(neighbor.id);
                                    setSaleError(null);
                                  }}
                                  disabled={isSubmittingSale}
                                >
                                  <span className="neighbor-pick-name">
                                    {neighbor.name}
                                  </span>
                                  {neighbor.nicknameOrNote && (
                                    <span className="neighbor-pick-note">
                                      {neighbor.nicknameOrNote}
                                    </span>
                                  )}
                                  <span className="neighbor-pick-balance">
                                    {formatFiadoBalanceLabel(
                                      neighbor.currentBalanceClp
                                    )}
                                    {neighbor.creditLimitClp !== null
                                      ? ` · Tope ${formatClp(
                                          neighbor.creditLimitClp
                                        )}`
                                      : ''}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}

                    {exceedsSoftLimit &&
                      selectedNeighbor &&
                      selectedNeighbor.creditLimitClp !== null &&
                      projectedFiadoBalanceClp !== null && (
                        <div
                          className="alert alert--warning alert--compact"
                          role="alert"
                        >
                          Atención: con esta venta,{' '}
                          <strong>{selectedNeighbor.name}</strong> quedará con
                          saldo de{' '}
                          <strong>{formatClp(projectedFiadoBalanceClp)}</strong>{' '}
                          (supera su tope referencial de{' '}
                          {formatClp(selectedNeighbor.creditLimitClp)}). Al
                          presionar Registrar, se pedirá confirmación.
                        </div>
                      )}
                  </div>
                )}
              </div>

              {!activeOperator && (
                <div className="operator-gate-banner" role="alert">
                  <span>
                    Ingrese su PIN de operador para habilitar el registro de
                    ventas.
                  </span>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() =>
                      onRequestOperatorPin(
                        'Active su PIN de operador para registrar ventas en el mostrador.'
                      )
                    }
                  >
                    Ingresar PIN
                  </button>
                </div>
              )}

              {/* Big Total + 1-Click Submit */}
              <div className="checkout-bar">
                <div className="total-display">
                  <span className="total-label">Total a cobrar</span>
                  <strong className="total-amount">
                    {calculation.valid ? formatClp(calculation.totalClp) : '—'}
                  </strong>
                </div>

                <button
                  type="submit"
                  className="btn btn--success btn--xl"
                  disabled={
                    isSubmittingSale ||
                    !calculation.valid ||
                    !activeOperator ||
                    (paymentMethod === 'fiado' && !selectedNeighbor)
                  }
                >
                  {isSubmittingSale
                    ? 'Registrando venta…'
                    : !activeOperator
                      ? 'Ingrese PIN para vender'
                      : calculation.valid
                        ? paymentMethod === 'fiado'
                          ? `Anotar fiado (${formatClp(calculation.totalClp)})`
                          : `Registrar venta (${formatClp(calculation.totalClp)})`
                        : 'Registrar venta'}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>

      {/* Right Column: Today's Summary & Recent Sales (Chile local day) */}
      <aside className="counter-sidebar" aria-label="Resumen de ventas de hoy">
        <section className="panel">
          <div className="sidebar-header">
            <h2 className="panel-heading">Hoy en mostrador</h2>
            {recentSales && (
              <span className="pill pill--neutral">
                {recentSales.businessDate}
              </span>
            )}
          </div>

          <div className="today-summary">
            <div className="today-stat">
              <span className="today-stat-label">Total hoy</span>
              <strong className="today-stat-value">
                {formatClp(recentSales?.today.totalClp ?? 0)}
              </strong>
            </div>
            <div className="today-stat">
              <span className="today-stat-label">Ventas</span>
              <strong className="today-stat-value">
                {recentSales?.today.salesCount ?? 0}
              </strong>
            </div>
          </div>

          <div className="today-split">
            <span>
              Efectivo:{' '}
              <strong>{formatClp(recentSales?.today.cashTotalClp ?? 0)}</strong>
            </span>
            <span>
              Fiado:{' '}
              <strong>{formatClp(recentSales?.today.fiadoTotalClp ?? 0)}</strong>
            </span>
          </div>

          <h3 className="section-label">Últimas ventas de hoy</h3>
          {!recentSales || recentSales.sales.length === 0 ? (
            <p className="empty-inline">
              Todavía no hay ventas registradas hoy.
            </p>
          ) : (
            <ul className="recent-sales-list">
              {recentSales.sales.map((sale) => (
                <li key={sale.id} className="recent-sale-row">
                  <div className="recent-sale-top">
                    <span className="recent-sale-name">{sale.productName}</span>
                    <strong className="recent-sale-total">
                      {formatClp(sale.totalClp)}
                    </strong>
                  </div>
                  <div className="recent-sale-meta">
                    <span>
                      {formatSaleQuantity(
                        sale.pricingMode,
                        sale.quantity,
                        sale.grams
                      )}
                    </span>
                    <span>·</span>
                    <span
                      className={
                        sale.paymentMethod === 'fiado'
                          ? 'text-warning-strong'
                          : ''
                      }
                    >
                      {sale.paymentMethod === 'fiado' && sale.fiadoCustomerName
                        ? `Fiado · ${sale.fiadoCustomerName}`
                        : PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                    </span>
                    {sale.operatorName && (
                      <>
                        <span>·</span>
                        <span>{sale.operatorName}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{formatChileTime(sale.soldAt)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </aside>

      <ConfirmModal
        open={pendingOverLimitPayload !== null}
        title="Confirmar fiado sobre tope referencial"
        message={
          selectedNeighbor &&
          selectedNeighbor.creditLimitClp !== null &&
          projectedFiadoBalanceClp !== null
            ? `${selectedNeighbor.name} tiene un tope referencial de ${formatClp(
                selectedNeighbor.creditLimitClp
              )}. Con esta venta de ${formatClp(
                calculation.totalClp
              )}, su saldo quedará en ${formatClp(
                projectedFiadoBalanceClp
              )}. ¿Desea autorizar y anotar el fiado de todas formas?`
            : 'Esta venta supera el tope referencial del vecino. ¿Desea anotar el fiado de todas formas?'
        }
        confirmLabel="Sí, autorizar fiado"
        tone="warning"
        busy={isSubmittingSale}
        onConfirm={() => {
          if (pendingOverLimitPayload) {
            void commitSale(pendingOverLimitPayload);
          }
        }}
        onCancel={() => setPendingOverLimitPayload(null)}
      />
    </div>
  );
}
