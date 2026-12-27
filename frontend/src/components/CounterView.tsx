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
  const barcodeControllerRef = useRef<AbortController | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const lastProductSelectAtRef = useRef(0);

  const scheduleFocus = (
    elementGetter: () => HTMLInputElement | null,
    options: { select?: boolean; delayMs?: number } = {}
  ) => {
    const { select = false, delayMs = 20 } = options;
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      const target = elementGetter();
      target?.focus();
      if (select) {
        target?.select();
      }
    }, delayMs);
  };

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
    return () => {
      barcodeControllerRef.current?.abort();
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // Clear any pending over-limit confirmation if the active operator changes or locks.
    setPendingOverLimitPayload(null);
  }, [activeOperator?.id]);

  const selectProduct = (product: Product, focusValueInput = true) => {
    if (!product.active) {
      setLookupFeedback(
        `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
      );
      scheduleFocus(() => searchInputRef.current, { select: true });
      return;
    }

    lastProductSelectAtRef.current = Date.now();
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
      scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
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
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      selectProduct(localBarcodeMatch, true);
      setSearchTerm('');
      return;
    }

    // 2. If it looks like a scanned barcode (no spaces, digits or long code), verify directly against backend
    const looksLikeBarcode = !/\s/.test(trimmed) && /^\d{4,}$/.test(trimmed);
    if (looksLikeBarcode) {
      barcodeControllerRef.current?.abort();
      const controller = new AbortController();
      barcodeControllerRef.current = controller;

      barcodeLookupRef.current = true;
      setIsLookingUpBarcode(true);
      try {
        const found = await lookupProductByBarcode(trimmed, controller.signal);
        if (controller.signal.aborted) {
          return;
        }
        if (!found.active) {
          setLookupFeedback(
            `El producto "${found.name}" está inactivo en el catálogo.`
          );
          scheduleFocus(() => searchInputRef.current, { select: true });
          return;
        }
        selectProduct(found, true);
        setSearchTerm('');
      } catch (error) {
        if (controller.signal.aborted) {
          return;
        }
        setLookupFeedback(
          error instanceof Error
            ? error.message
            : `No se encontró ningún producto con el código "${trimmed}".`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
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
    scheduleFocus(() => searchInputRef.current, { select: true });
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
    <div className="counter-page">
      {/* Sale Feedback Banners */}
      {saleSuccess && (
        <div
          className="alert alert--success alert--no-top"
          role="status"
          aria-live="polite"
        >
          {saleSuccess}
        </div>
      )}
      {saleError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {saleError}
        </div>
      )}

      {/* Main 2-Column Hero Layout (58% / 42%) */}
      <div className="counter-layout">
        {/* Left Column: Barcode/Search + Quick Access Grid */}
        <div className="counter-left">
          <section className="panel panel--compact" aria-label="Búsqueda y escáner">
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
                    className="btn btn--secondary btn--lg"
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
                  className="btn btn--primary btn--lg"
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
              <div
                className="search-results"
                role="region"
                aria-label="Resultados de búsqueda"
              >
                {filteredProducts.length === 0 ? (
                  <p className="empty-inline">
                    Sin coincidencias en el catálogo activo. Presione Enter si
                    escaneó un código.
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
                            <span className="result-item-name">
                              {product.name}
                            </span>
                            <span className="result-item-meta">
                              {CATEGORY_LABELS[product.category]} ·{' '}
                              {PRICING_MODE_LABELS[product.pricingMode]}
                              {product.barcode
                                ? ` · Cód. ${product.barcode}`
                                : ''}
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
          </section>

          {/* Quick-Tap Staples */}
          <section className="panel panel--compact" aria-label="Accesos rápidos">
            <div className="quick-access-header">
              <h2 className="panel-heading">Accesos rápidos</h2>
              {quickAccessProducts.length > 0 && (
                <span className="quick-access-count">
                  {quickAccessProducts.length} productos
                </span>
              )}
            </div>

            {isLoadingData ? (
              <p className="empty-inline">Cargando accesos rápidos…</p>
            ) : quickAccessProducts.length === 0 ? (
              <p className="empty-inline">
                No hay productos marcados como acceso rápido. Puede activarlos
                desde la pestaña <strong>Catálogo</strong>.
              </p>
            ) : (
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
                      <div className="quick-tile-top">
                        <span className="quick-tile-category">
                          {CATEGORY_LABELS[product.category]}
                        </span>
                        <span className="quick-tile-name">{product.name}</span>
                      </div>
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
            )}
          </section>
        </div>

        {/* Right Column: Sticky Balanza / Calculadora Panel */}
        <aside className="counter-right" aria-label="Balanza y calculadora de venta">
          <section className="panel calculator-panel">
            <div className="calculator-panel-title">
              <h2 className="panel-heading">Balanza / Calculadora</h2>
              {selectedProduct && (
                <span className="pill pill--neutral">
                  {PRICING_MODE_LABELS[selectedProduct.pricingMode]}
                </span>
              )}
            </div>

            {!selectedProduct ? (
              <div className="empty-calculator">
                <p className="empty-calculator-title">
                  {isLoadingData
                    ? 'Cargando productos del almacén…'
                    : 'Seleccione un producto o escanee un código'}
                </p>
                <p className="empty-calculator-subtitle">
                  Toque cualquier acceso rápido a la izquierda o escanee un
                  código de barras para calcular el monto y registrar la venta.
                </p>
              </div>
            ) : (
              <form
                onSubmit={(event) => void handleRecordSale(event)}
                onKeyDown={(event) => {
                  // Guard against USB barcode scanner double-Enter / CR+LF jitter right after selection.
                  if (
                    event.key === 'Enter' &&
                    Date.now() - lastProductSelectAtRef.current < 300
                  ) {
                    event.preventDefault();
                  }
                }}
                className="calculator-form"
              >
                <div className="selected-header">
                  <div>
                    <div className="selected-badges">
                      <span className="pill pill--neutral">
                        {CATEGORY_LABELS[selectedProduct.category]}
                      </span>
                      {selectedProduct.barcode && (
                        <span className="pill pill--mono">
                          {selectedProduct.barcode}
                        </span>
                      )}
                    </div>
                    <h3 className="selected-name">{selectedProduct.name}</h3>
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

                {/* High-Contrast Digital Scale Readout */}
                <div
                  className={`scale-display ${
                    !isWeightedMode(selectedProduct.pricingMode)
                      ? 'scale-display--single'
                      : ''
                  }`}
                  aria-live="polite"
                >
                  <div className="scale-display-cell">
                    <span className="scale-display-label">Total a cobrar</span>
                    <strong className="scale-display-total">
                      {calculation.valid ? formatClp(calculation.totalClp) : '—'}
                    </strong>
                  </div>

                  {isWeightedMode(selectedProduct.pricingMode) && (
                    <div className="scale-display-cell scale-display-cell--right">
                      <span className="scale-display-label">
                        {weightMode === 'reverse_clp'
                          ? 'Pesar en balanza'
                          : 'Peso ingresado'}
                      </span>
                      <strong className="scale-display-weight">
                        {calculation.valid && calculation.computedGrams !== null
                          ? formatGrams(calculation.computedGrams)
                          : '—'}
                      </strong>
                    </div>
                  )}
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
                          scheduleFocus(() => valueInputRef.current, {
                            select: true,
                            delayMs: 10,
                          });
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
                          scheduleFocus(() => valueInputRef.current, {
                            select: true,
                            delayMs: 10,
                          });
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
                          maxLength={6}
                          className="input input--xl input--numeric"
                          value={gramsInput}
                          onChange={(event) =>
                            setGramsInput(
                              event.target.value
                                .replace(/[^\d]/g, '')
                                .slice(0, 6)
                            )
                          }
                          placeholder="Ej: 450"
                          disabled={isSubmittingSale}
                        />
                        <div className="preset-row">
                          {GRAM_PRESETS.map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              className={`chip-btn ${
                                gramsInput === String(preset)
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => setGramsInput(String(preset))}
                              disabled={isSubmittingSale}
                            >
                              {formatGrams(preset)}
                            </button>
                          ))}
                        </div>
                        <p className="field-hint">
                          Redondeo chileno al $10 (1–5 hacia abajo, 6–9 hacia
                          arriba).
                        </p>
                      </div>
                    ) : (
                      <div className="calc-input-block">
                        <label
                          htmlFor="reverse-clp-input"
                          className="field-label"
                        >
                          Monto pedido por el cliente (CLP)
                        </label>
                        <input
                          ref={valueInputRef}
                          id="reverse-clp-input"
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          className="input input--xl input--numeric"
                          value={reverseClpInput}
                          onChange={(event) =>
                            setReverseClpInput(
                              event.target.value
                                .replace(/[^\d]/g, '')
                                .slice(0, 8)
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
                              className={`chip-btn ${
                                reverseClpInput === String(preset)
                                  ? 'chip-btn--active'
                                  : ''
                              }`}
                              onClick={() => setReverseClpInput(String(preset))}
                              disabled={isSubmittingSale}
                            >
                              {formatClp(preset)}
                            </button>
                          ))}
                        </div>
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
                        maxLength={5}
                        className="input input--xl input--numeric stepper-input"
                        value={quantityInput}
                        onChange={(event) =>
                          setQuantityInput(
                            event.target.value
                              .replace(/[^\d]/g, '')
                              .slice(0, 5)
                          )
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
                          Vecino para anotar en libreta
                        </label>
                        {selectedNeighbor && (
                          <span className="pill pill--info">
                            {selectedNeighbor.name}
                          </span>
                        )}
                      </div>

                      {activeNeighbors.length === 0 ? (
                        <div className="alert alert--warning alert--compact">
                          No hay vecinos activos en la libreta. Agréguelos
                          primero en <strong>Fiado vecinos</strong>.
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
                            <strong>
                              {formatClp(projectedFiadoBalanceClp)}
                            </strong>{' '}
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
                      Ingrese su PIN de operador para registrar ventas.
                    </span>
                    <button
                      type="button"
                      className="btn btn--warning btn--sm"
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

                {/* Full-Width Primary Action */}
                <div className="checkout-bar">
                  <button
                    type="submit"
                    className="btn btn--success btn--xl btn--block"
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
        </aside>
      </div>

      {/* Bottom Strip: Today's Summary & Recent Sales */}
      <section
        className="panel counter-bottom-strip"
        aria-label="Resumen y últimas ventas de hoy"
      >
        <div className="today-strip-header">
          <div className="today-strip-title">
            <h2 className="panel-heading">Últimas ventas de hoy</h2>
            {recentSales && (
              <span className="pill pill--neutral tabular-nums">
                {recentSales.businessDate}
              </span>
            )}
          </div>

          <div className="today-metrics-inline">
            <span className="today-metric-chip today-metric-chip--accent">
              <span>Total hoy:</span>
              <strong>{formatClp(recentSales?.today.totalClp ?? 0)}</strong>
            </span>
            <span className="today-metric-chip">
              <span>Efectivo:</span>
              <strong>
                {formatClp(recentSales?.today.cashTotalClp ?? 0)}
              </strong>
            </span>
            <span className="today-metric-chip">
              <span>Fiado:</span>
              <strong>
                {formatClp(recentSales?.today.fiadoTotalClp ?? 0)}
              </strong>
            </span>
            <span className="today-metric-chip">
              <span>Ventas:</span>
              <strong>{recentSales?.today.salesCount ?? 0}</strong>
            </span>
          </div>
        </div>

        {!recentSales || recentSales.sales.length === 0 ? (
          <p className="empty-inline">
            Todavía no hay ventas registradas hoy.
          </p>
        ) : (
          <div className="table-scroll">
            <table className="recent-sales-table">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Producto</th>
                  <th>Cantidad</th>
                  <th>Pago</th>
                  <th>Operador</th>
                  <th className="col-num">Total</th>
                </tr>
              </thead>
              <tbody>
                {recentSales.sales.map((sale) => (
                  <tr key={sale.id}>
                    <td className="ledger-date-cell">
                      {formatChileTime(sale.soldAt)}
                    </td>
                    <td>
                      <strong>{sale.productName}</strong>
                    </td>
                    <td className="tabular-nums">
                      {formatSaleQuantity(
                        sale.pricingMode,
                        sale.quantity,
                        sale.grams
                      )}
                    </td>
                    <td>
                      {sale.paymentMethod === 'fiado' ? (
                        <span className="pill pill--warning">
                          {sale.fiadoCustomerName
                            ? `Fiado · ${sale.fiadoCustomerName}`
                            : PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      ) : (
                        <span className="pill pill--success">
                          {PAYMENT_METHOD_LABELS[sale.paymentMethod]}
                        </span>
                      )}
                    </td>
                    <td>{sale.operatorName ?? '—'}</td>
                    <td className="col-num price-strong">
                      {formatClp(sale.totalClp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
