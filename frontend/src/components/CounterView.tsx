import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveTab } from '../App';
import { lookupProductByBarcode } from '../api/products';
import { createQuickSale } from '../api/sales';
import type {
  CreateSalePayload,
  CreateSaleResponse,
  FiadoCustomer,
  Operator,
  PaymentMethod,
  Product,
  ProductCategory,
  RecentSalesResponse,
} from '../types/domain';
import {
  calculateReverseWeightGrams,
  calculateWeightedTotalClp,
  CATEGORY_LABELS,
  formatBusinessDate,
  formatChileTime,
  formatClp,
  formatFiadoBalanceLabel,
  formatGrams,
  formatPriceWithUnit,
  formatSaleQuantity,
  formatStockAmount,
  getStockStatus,
  isWeightedMode,
  parseDigitsToInt,
  PAYMENT_METHOD_LABELS,
  PRICING_MODE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  BarcodeIcon,
  BookUserIcon,
  CashIcon,
  LockIcon,
  PlusIcon,
  ReceiptIcon,
  ScaleIcon,
  SearchIcon,
  TagIcon,
} from './Icons';
import { useToast } from './ToastContext';

interface CounterViewProps {
  products: Product[];
  recentSales: RecentSalesResponse | null;
  fiadoCustomers: FiadoCustomer[];
  activeOperator: Operator | null;
  isLoadingData: boolean;
  onRequestOperatorPin: (reason?: string) => void;
  onNavigateTab: (tab: ActiveTab) => void;
  onSaleRecorded: (response: CreateSaleResponse) => Promise<void>;
}

type WeightInputMode = 'grams' | 'reverse_clp';
type QuickCategoryFilter = ProductCategory | 'all';

const GRAM_PRESETS = [250, 500, 750, 1000];
const REVERSE_CLP_PRESETS = [500, 1000, 1500, 2000, 3000];
const CHILEAN_BILL_PRESETS = [1000, 2000, 5000, 10000, 20000];
const MISC_AMOUNT_PRESETS = [200, 500, 1000, 2000, 5000];
const MISC_TAG_PRESETS = ['Dulces', 'Bebida', 'Juguete', 'Snack', 'Varios'];
const MAX_MISC_DESCRIPTION_LENGTH = 80;

const QUICK_CATEGORY_FILTERS: Array<{
  value: QuickCategoryFilter;
  label: string;
}> = [
  { value: 'all', label: 'Todos' },
  { value: 'pan', label: 'Pan' },
  { value: 'verduras', label: 'Verduras' },
  { value: 'frutas', label: 'Frutas' },
  { value: 'abarrotes', label: 'Abarrotes' },
  { value: 'otros', label: 'Otros' },
];

function formatGramPresetLabel(grams: number): string {
  return grams === 1000 ? '1 kg' : formatGrams(grams);
}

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
  onNavigateTab,
  onSaleRecorded,
}: CounterViewProps) {
  const { toastSuccess } = useToast();
  const [searchTerm, setSearchTerm] = useState('');
  const [quickCategoryFilter, setQuickCategoryFilter] =
    useState<QuickCategoryFilter>('all');
  const [selectedProductId, setSelectedProductId] = useState<number | null>(
    null
  );
  const [scannedOverrideProduct, setScannedOverrideProduct] =
    useState<Product | null>(null);
  const [isMiscMode, setIsMiscMode] = useState(false);
  const [miscAmountInput, setMiscAmountInput] = useState('');
  const [miscDescriptionInput, setMiscDescriptionInput] = useState('');

  const [quantityInput, setQuantityInput] = useState('1');
  const [weightMode, setWeightMode] = useState<WeightInputMode>('grams');
  const [gramsInput, setGramsInput] = useState('500');
  const [reverseClpInput, setReverseClpInput] = useState('1000');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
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

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const submittingSaleRef = useRef(false);
  const barcodeLookupRef = useRef(false);
  const barcodeControllerRef = useRef<AbortController | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const lastProductSelectAtRef = useRef(0);

  const scheduleFocus = useCallback(
    (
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
    },
    []
  );

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products]
  );

  const quickAccessProducts = useMemo(
    () => activeProducts.filter((product) => product.quickAccess),
    [activeProducts]
  );

  const quickAccessCountsByCategory = useMemo(() => {
    const counts: Record<QuickCategoryFilter, number> = {
      all: quickAccessProducts.length,
      pan: 0,
      verduras: 0,
      frutas: 0,
      abarrotes: 0,
      otros: 0,
    };
    for (const product of quickAccessProducts) {
      counts[product.category] += 1;
    }
    return counts;
  }, [quickAccessProducts]);

  const visibleQuickAccessProducts = useMemo(() => {
    if (quickCategoryFilter === 'all') {
      return quickAccessProducts;
    }
    return quickAccessProducts.filter(
      (product) => product.category === quickCategoryFilter
    );
  }, [quickAccessProducts, quickCategoryFilter]);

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
    // Clear any pending over-limit confirmation if the active operator changes or locks,
    // and dismiss stale PIN-required errors once an operator signs in.
    setPendingOverLimitPayload(null);
    if (activeOperator) {
      setSaleError((prev) =>
        prev && prev.includes('PIN') ? null : prev
      );
    }
  }, [activeOperator?.id, activeOperator]);

  const clearActiveSelection = useCallback(
    (focusSearch = true) => {
      setSelectedProductId(null);
      setScannedOverrideProduct(null);
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      setQuantityInput('1');
      setPaymentMethod('cash');
      setCashReceivedInput('');
      setSelectedCustomerId(null);
      setNeighborFilter('');
      setPendingOverLimitPayload(null);
      setSaleError(null);
      if (focusSearch) {
        scheduleFocus(() => searchInputRef.current, {
          select: true,
          delayMs: 20,
        });
      }
    },
    [scheduleFocus]
  );

  const openMiscMode = useCallback(() => {
    if (submittingSaleRef.current) {
      return;
    }
    lastProductSelectAtRef.current = Date.now();
    setSelectedProductId(null);
    setScannedOverrideProduct(null);
    setIsMiscMode(true);
    setMiscAmountInput('');
    setMiscDescriptionInput('');
    setPaymentMethod('cash');
    setCashReceivedInput('');
    setSelectedCustomerId(null);
    setNeighborFilter('');
    setPendingOverLimitPayload(null);
    setLookupFeedback(null);
    setSaleError(null);
    scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
  }, [scheduleFocus]);

  useEffect(() => {
    // Unobtrusive counter keyboard shortcuts (never fire while any modal is open).
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (document.querySelector('[aria-modal="true"]') !== null) {
        return;
      }

      if (event.key === 'F2') {
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === 'F4') {
        if ((selectedProduct !== null || isMiscMode) && !submittingSaleRef.current) {
          event.preventDefault();
          setPaymentMethod((prev) => {
            const next = prev === 'cash' ? 'fiado' : 'cash';
            if (next === 'fiado') {
              setCashReceivedInput('');
            }
            return next;
          });
          setSaleError(null);
        }
        return;
      }

      if (event.key === 'Escape') {
        if (
          document.activeElement === searchInputRef.current &&
          searchTerm !== ''
        ) {
          event.preventDefault();
          setSearchTerm('');
          setLookupFeedback(null);
          return;
        }
        if (selectedProduct !== null || isMiscMode) {
          event.preventDefault();
          clearActiveSelection(true);
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [selectedProduct, isMiscMode, searchTerm, clearActiveSelection]);

  const selectProduct = (product: Product, focusValueInput = true) => {
    if (submittingSaleRef.current) {
      return;
    }
    if (!product.active) {
      setLookupFeedback(
        `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
      );
      scheduleFocus(() => searchInputRef.current, { select: true });
      return;
    }

    lastProductSelectAtRef.current = Date.now();
    setIsMiscMode(false);
    setMiscAmountInput('');
    setMiscDescriptionInput('');
    setSelectedProductId(product.id);
    setScannedOverrideProduct(product);
    setQuantityInput('1');
    setWeightMode('grams');
    setGramsInput('500');
    setReverseClpInput('1000');
    setPaymentMethod('cash');
    setCashReceivedInput('');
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
    if (isMiscMode) {
      const amount = parseDigitsToInt(miscAmountInput);
      if (amount === null || amount <= 0) {
        return {
          valid: false,
          totalClp: 0,
          computedGrams: null as number | null,
          errorHint:
            miscAmountInput.trim() === ''
              ? null
              : 'Ingrese un monto en CLP mayor a $0.',
        };
      }
      return {
        valid: true,
        totalClp: amount,
        computedGrams: null as number | null,
        errorHint: null as string | null,
      };
    }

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
    isMiscMode,
    miscAmountInput,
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

  const cashReceivedClp = useMemo(
    () => parseDigitsToInt(cashReceivedInput),
    [cashReceivedInput]
  );

  const cashChangeDeltaClp =
    paymentMethod === 'cash' &&
    calculation.valid &&
    cashReceivedClp !== null &&
    cashReceivedClp > 0
      ? cashReceivedClp - calculation.totalClp
      : null;

  const selectedProductStockStatus = selectedProduct
    ? getStockStatus(
        selectedProduct.stockAmount,
        selectedProduct.pricingMode,
        selectedProduct.minStockAmount
      )
    : null;

  const commitSale = async (payload: CreateSalePayload) => {
    if (submittingSaleRef.current) {
      return;
    }

    submittingSaleRef.current = true;
    setIsSubmittingSale(true);
    setSaleError(null);
    const changeToReturnClp =
      payload.paymentMethod === 'cash' &&
      cashChangeDeltaClp !== null &&
      cashChangeDeltaClp > 0
        ? cashChangeDeltaClp
        : null;

    try {
      const response = await createQuickSale(payload);
      const savedSale = response.sale;
      const isSavedMisc = savedSale.isMisc || savedSale.productId === null;
      const quantityText = formatSaleQuantity(
        savedSale.pricingMode,
        savedSale.quantity,
        savedSale.grams
      );
      const itemLabel = isSavedMisc
        ? savedSale.productName
        : `${savedSale.productName} (${quantityText})`;

      if (savedSale.paymentMethod === 'fiado' && response.customer) {
        toastSuccess(
          `Fiado anotado: ${formatClp(savedSale.totalClp)}`,
          `${itemLabel} · ${response.customer.name} (${formatFiadoBalanceLabel(
            response.customer.currentBalanceClp
          )})`
        );
      } else {
        const changeSuffix =
          changeToReturnClp !== null
            ? ` · Vuelto: ${formatClp(changeToReturnClp)}`
            : '';
        toastSuccess(
          `Venta registrada: ${formatClp(savedSale.totalClp)}`,
          `${itemLabel} · ${PAYMENT_METHOD_LABELS[savedSale.paymentMethod]}${changeSuffix}`
        );
      }

      // Zero-mouse loop: immediately clear the calculator and return focus to search/scanner.
      clearActiveSelection(true);

      try {
        await onSaleRecorded(response);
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

    if (
      submittingSaleRef.current ||
      (!selectedProduct && !isMiscMode) ||
      !calculation.valid
    ) {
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

    let payload: CreateSalePayload;

    if (isMiscMode) {
      const amountClp = parseDigitsToInt(miscAmountInput);
      if (amountClp === null || amountClp <= 0) {
        setSaleError('Ingrese un monto en CLP mayor a $0.');
        return;
      }
      const trimmedDesc = miscDescriptionInput.trim();
      payload = {
        isMisc: true,
        operatorId: activeOperator.id,
        amountClp,
        miscDescription: trimmedDesc === '' ? null : trimmedDesc,
        paymentMethod,
        ...(paymentMethod === 'fiado' && selectedNeighbor
          ? { customerId: selectedNeighbor.id }
          : {}),
      };
    } else if (selectedProduct) {
      const catalogPayload: CreateSalePayload = {
        operatorId: activeOperator.id,
        productId: selectedProduct.id,
        paymentMethod,
      };

      if (paymentMethod === 'fiado' && selectedNeighbor) {
        catalogPayload.customerId = selectedNeighbor.id;
      }

      if (isWeightedMode(selectedProduct.pricingMode)) {
        if (weightMode === 'grams') {
          const grams = parseDigitsToInt(gramsInput);
          if (grams === null || grams <= 0) {
            setSaleError('Ingrese los gramos antes de registrar la venta.');
            return;
          }
          catalogPayload.grams = grams;
        } else {
          const requestedClp = parseDigitsToInt(reverseClpInput);
          if (requestedClp === null || requestedClp <= 0) {
            setSaleError('Ingrese el monto en CLP antes de registrar la venta.');
            return;
          }
          catalogPayload.requestedClp = requestedClp;
        }
      } else {
        const quantity = parseDigitsToInt(quantityInput);
        if (quantity === null || quantity <= 0) {
          setSaleError('Ingrese la cantidad antes de registrar la venta.');
          return;
        }
        catalogPayload.quantity = quantity;
      }

      payload = catalogPayload;
    } else {
      return;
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
      {/* Actionable Sale Error Banner */}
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
              <div className="search-header-row">
                <label
                  htmlFor="counter-search"
                  className="panel-heading calculator-panel-title-left"
                >
                  <BarcodeIcon size={19} />
                  <span>Escanear código o buscar producto</span>
                </label>

                <button
                  type="button"
                  className={`btn btn--sm ${
                    isMiscMode ? 'btn--primary' : 'btn--secondary'
                  }`}
                  onClick={openMiscMode}
                  disabled={isSubmittingSale}
                >
                  <PlusIcon size={15} />
                  <span>Producto vario</span>
                </button>
              </div>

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
                  <SearchIcon size={18} />
                  <span>{isLookingUpBarcode ? 'Buscando…' : 'Buscar'}</span>
                </button>
              </div>

              <div className="shortcut-bar" aria-label="Atajos de teclado">
                <span className="shortcut-item">
                  <kbd className="kbd">F2</kbd> Buscar
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">F4</kbd> Efectivo / Fiado
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">Esc</kbd> Limpiar
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">Enter</kbd> Cobrar
                </span>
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
                          disabled={isSubmittingSale}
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
                  {visibleQuickAccessProducts.length} de{' '}
                  {quickAccessProducts.length}
                </span>
              )}
            </div>

            {quickAccessProducts.length > 0 && (
              <div
                className="quick-category-bar"
                role="group"
                aria-label="Filtrar accesos rápidos por categoría"
              >
                {QUICK_CATEGORY_FILTERS.map((filter) => {
                  const count = quickAccessCountsByCategory[filter.value];
                  const isActive = quickCategoryFilter === filter.value;
                  return (
                    <button
                      key={filter.value}
                      type="button"
                      className={`chip-btn chip-btn--sm ${
                        isActive ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setQuickCategoryFilter(filter.value)}
                    >
                      <span>{filter.label}</span>
                      {count > 0 && (
                        <span className="chip-count">{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {isLoadingData ? (
              <p className="empty-inline">Cargando accesos rápidos…</p>
            ) : activeProducts.length === 0 ? (
              <EmptyState
                icon={<TagIcon size={22} />}
                title="Tu almacén aún no tiene productos"
                description="Agrega pan, verduras, frutas o abarrotes en el catálogo, o cobra directo con «+ Producto vario»."
                actionLabel="Ir al Catálogo"
                onAction={() => onNavigateTab('catalog')}
                secondaryActionLabel="+ Producto vario"
                onSecondaryAction={openMiscMode}
                compact
              />
            ) : quickAccessProducts.length === 0 ? (
              <EmptyState
                icon={<TagIcon size={22} />}
                title="Sin accesos rápidos configurados"
                description="Marca tus productos más vendidos (como pan, huevos o limones) como acceso rápido para cobrar con un toque."
                actionLabel="Configurar en Catálogo"
                onAction={() => onNavigateTab('catalog')}
                compact
              />
            ) : visibleQuickAccessProducts.length === 0 ? (
              <EmptyState
                icon={<TagIcon size={20} />}
                title="Sin accesos rápidos en esta categoría"
                description="No hay productos de esta categoría marcados como acceso rápido."
                actionLabel="Ver todos"
                actionTone="secondary"
                onAction={() => setQuickCategoryFilter('all')}
                compact
              />
            ) : (
              <div className="quick-grid">
                {visibleQuickAccessProducts.map((product) => {
                  const isSelected =
                    !isMiscMode && selectedProduct?.id === product.id;
                  return (
                    <button
                      key={product.id}
                      type="button"
                      className={`quick-tile quick-tile--cat-${product.category} ${
                        isSelected ? 'quick-tile--selected' : ''
                      }`}
                      onClick={() => selectProduct(product, true)}
                      disabled={isSubmittingSale}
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
          <section
            className={`panel calculator-panel ${
              selectedProduct || isMiscMode
                ? paymentMethod === 'fiado'
                  ? 'calculator-panel--fiado'
                  : 'calculator-panel--cash'
                : ''
            }`}
          >
            <div className="calculator-panel-title">
              <div className="calculator-panel-title-left">
                <ScaleIcon size={20} />
                <h2 className="panel-heading">
                  {isMiscMode ? 'Venta rápida' : 'Balanza / Calculadora'}
                </h2>
              </div>
              {isMiscMode ? (
                <div className="calculator-title-actions">
                  <span className="pill pill--info">Producto vario</span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => clearActiveSelection(true)}
                    disabled={isSubmittingSale}
                  >
                    Limpiar
                  </button>
                </div>
              ) : selectedProduct ? (
                <div className="calculator-title-actions">
                  <span className="pill pill--neutral">
                    {PRICING_MODE_LABELS[selectedProduct.pricingMode]}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => clearActiveSelection(true)}
                    disabled={isSubmittingSale}
                  >
                    Limpiar
                  </button>
                </div>
              ) : null}
            </div>

            {!selectedProduct && !isMiscMode ? (
              <EmptyState
                icon={<ScaleIcon size={22} />}
                title={
                  isLoadingData
                    ? 'Cargando productos del almacén…'
                    : 'Listo para el siguiente cliente'
                }
                description="Escanea un código, toca un acceso rápido o usa «+ Producto vario» para cobrar un artículo suelto en 2 segundos."
                actionLabel="+ Producto vario"
                actionTone="secondary"
                onAction={openMiscMode}
                compact
              />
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
                {isMiscMode ? (
                  <div className="selected-header">
                    <div>
                      <div className="selected-badges">
                        <span className="pill pill--info">Sin catálogo</span>
                        <span className="pill pill--muted">
                          No descuenta stock
                        </span>
                      </div>
                      <h3 className="selected-name">
                        {miscDescriptionInput.trim() !== ''
                          ? miscDescriptionInput.trim()
                          : 'Producto vario'}
                      </h3>
                    </div>
                  </div>
                ) : selectedProduct ? (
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
                        {selectedProductStockStatus && (
                          <span
                            className={`pill ${
                              selectedProductStockStatus === 'negative'
                                ? 'pill--danger'
                                : selectedProductStockStatus === 'empty' ||
                                    selectedProductStockStatus === 'low'
                                  ? 'pill--warning'
                                  : 'pill--muted'
                            }`}
                          >
                            Stock:{' '}
                            {formatStockAmount(
                              selectedProduct.stockAmount,
                              selectedProduct.pricingMode
                            )}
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
                ) : null}

                {/* High-Contrast Digital Scale Instrument Readout */}
                <div
                  className={`scale-display ${
                    paymentMethod === 'fiado'
                      ? 'scale-display--fiado'
                      : 'scale-display--cash'
                  } ${
                    isMiscMode ||
                    !selectedProduct ||
                    !isWeightedMode(selectedProduct.pricingMode)
                      ? 'scale-display--single'
                      : ''
                  }`}
                  aria-live="polite"
                >
                  <div className="scale-display-status">
                    <span
                      className={`scale-mode-badge ${
                        paymentMethod === 'fiado'
                          ? 'scale-mode-badge--fiado'
                          : 'scale-mode-badge--cash'
                      }`}
                    >
                      {paymentMethod === 'fiado' ? 'FIADO EN LIBRETA' : 'EFECTIVO'}
                    </span>
                    <span className="scale-status-hint">
                      {paymentMethod === 'fiado'
                        ? selectedNeighbor
                          ? selectedNeighbor.name
                          : 'Elija vecino abajo'
                        : !isMiscMode &&
                            selectedProduct &&
                            isWeightedMode(selectedProduct.pricingMode)
                          ? `Balanza · ${formatPriceWithUnit(
                              selectedProduct.salePriceClp,
                              selectedProduct.pricingMode
                            )}`
                          : isMiscMode
                            ? 'Venta rápida libre'
                            : 'Cobro directo'}
                    </span>
                  </div>

                  <div className="scale-display-readout">
                    <div className="scale-display-cell">
                      <span className="scale-display-label">Total a cobrar</span>
                      <strong className="scale-display-total">
                        {calculation.valid
                          ? formatClp(calculation.totalClp)
                          : '—'}
                      </strong>
                    </div>

                    {!isMiscMode &&
                      selectedProduct &&
                      isWeightedMode(selectedProduct.pricingMode) && (
                        <div className="scale-display-cell scale-display-cell--right">
                          <span className="scale-display-label">
                            {weightMode === 'reverse_clp'
                              ? 'Pesar en balanza'
                              : 'Peso en balanza'}
                          </span>
                          <strong className="scale-display-weight">
                            {calculation.valid &&
                            calculation.computedGrams !== null
                              ? formatGrams(calculation.computedGrams)
                              : '—'}
                          </strong>
                        </div>
                      )}
                  </div>
                </div>

                {isMiscMode ? (
                  <div className="calc-input-block">
                    <label htmlFor="misc-amount-input" className="field-label">
                      Monto a cobrar (CLP)
                    </label>
                    <input
                      ref={valueInputRef}
                      id="misc-amount-input"
                      type="text"
                      inputMode="numeric"
                      maxLength={8}
                      className="input input--xl input--numeric"
                      value={miscAmountInput}
                      onChange={(event) => {
                        setMiscAmountInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                        );
                        setSaleError(null);
                      }}
                      placeholder="Ej: 1000"
                      disabled={isSubmittingSale}
                    />
                    <div className="preset-row">
                      {MISC_AMOUNT_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`chip-btn ${
                            miscAmountInput === String(preset)
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            setMiscAmountInput(String(preset));
                            setSaleError(null);
                            scheduleFocus(() => valueInputRef.current, {
                              select: true,
                              delayMs: 10,
                            });
                          }}
                          disabled={isSubmittingSale}
                        >
                          {formatClp(preset)}
                        </button>
                      ))}
                    </div>

                    <div className="field misc-description-field">
                      <label
                        htmlFor="misc-description-input"
                        className="field-label"
                      >
                        Descripción corta (opcional)
                      </label>
                      <input
                        id="misc-description-input"
                        type="text"
                        className="input"
                        maxLength={MAX_MISC_DESCRIPTION_LENGTH}
                        value={miscDescriptionInput}
                        onChange={(event) =>
                          setMiscDescriptionInput(event.target.value)
                        }
                        placeholder="Ej: Dulces, juguete, helado… (vacío = Producto vario)"
                        disabled={isSubmittingSale}
                      />
                      <div className="preset-row">
                        {MISC_TAG_PRESETS.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            className={`chip-btn chip-btn--sm ${
                              miscDescriptionInput.trim().toLowerCase() ===
                              tag.toLowerCase()
                                ? 'chip-btn--active'
                                : ''
                            }`}
                            onClick={() => setMiscDescriptionInput(tag)}
                            disabled={isSubmittingSale}
                          >
                            {tag}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : selectedProduct &&
                  isWeightedMode(selectedProduct.pricingMode) ? (
                  <div>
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
                          Peso de la balanza (gramos)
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
                              onClick={() => {
                                setGramsInput(String(preset));
                                scheduleFocus(() => valueInputRef.current, {
                                  select: true,
                                  delayMs: 10,
                                });
                              }}
                              disabled={isSubmittingSale}
                            >
                              {formatGramPresetLabel(preset)}
                            </button>
                          ))}
                        </div>
                        <p className="field-hint">
                          Redondeo chileno al $10 · Presione Enter para cobrar.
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
                              onClick={() => {
                                setReverseClpInput(String(preset));
                                scheduleFocus(() => valueInputRef.current, {
                                  select: true,
                                  delayMs: 10,
                                });
                              }}
                              disabled={isSubmittingSale}
                            >
                              {formatClp(preset)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                ) : selectedProduct ? (
                  <div className="calc-input-block">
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
                ) : null}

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
                        paymentMethod === 'cash'
                          ? 'payment-btn--cash-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'cash'}
                      onClick={() => {
                        setPaymentMethod('cash');
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <CashIcon size={18} />
                      <span>Efectivo</span>
                    </button>
                    <button
                      type="button"
                      className={`payment-btn ${
                        paymentMethod === 'fiado'
                          ? 'payment-btn--fiado-active'
                          : ''
                      }`}
                      aria-pressed={paymentMethod === 'fiado'}
                      onClick={() => {
                        setPaymentMethod('fiado');
                        setCashReceivedInput('');
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <BookUserIcon size={18} />
                      <span>Fiado</span>
                    </button>
                  </div>

                  {/* Optional Vuelto (Change) Helper — 100% frontend only */}
                  {paymentMethod === 'cash' && calculation.valid && (
                    <div className="vuelto-box" aria-label="Calculadora de vuelto">
                      <div className="vuelto-header">
                        <label
                          htmlFor="counter-cash-received"
                          className="vuelto-title"
                        >
                          Calcular vuelto (opcional)
                        </label>
                        {cashReceivedInput !== '' && (
                          <button
                            type="button"
                            className="vuelto-clear-btn"
                            onClick={() => setCashReceivedInput('')}
                            disabled={isSubmittingSale}
                          >
                            Limpiar
                          </button>
                        )}
                      </div>

                      <div className="preset-row">
                        <button
                          type="button"
                          className={`chip-btn ${
                            cashReceivedClp === calculation.totalClp
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() =>
                            setCashReceivedInput(String(calculation.totalClp))
                          }
                          disabled={isSubmittingSale}
                        >
                          Exacto
                        </button>
                        {CHILEAN_BILL_PRESETS.map((bill) => (
                          <button
                            key={bill}
                            type="button"
                            className={`chip-btn ${
                              cashReceivedClp === bill ? 'chip-btn--active' : ''
                            }`}
                            onClick={() => setCashReceivedInput(String(bill))}
                            disabled={isSubmittingSale}
                          >
                            {formatClp(bill)}
                          </button>
                        ))}
                      </div>

                      <div className="vuelto-input-row">
                        <input
                          id="counter-cash-received"
                          type="text"
                          inputMode="numeric"
                          maxLength={8}
                          className="input input--numeric"
                          value={cashReceivedInput}
                          onChange={(event) =>
                            setCashReceivedInput(
                              event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                            )
                          }
                          placeholder="¿Con cuánto paga el cliente? (ej: 10000)"
                          disabled={isSubmittingSale}
                        />
                      </div>

                      {cashChangeDeltaClp !== null && (
                        <div
                          className={`vuelto-result ${
                            cashChangeDeltaClp > 0
                              ? 'vuelto-result--change'
                              : cashChangeDeltaClp === 0
                                ? 'vuelto-result--exact'
                                : 'vuelto-result--short'
                          }`}
                          aria-live="polite"
                        >
                          <span className="vuelto-result-label">
                            {cashChangeDeltaClp > 0
                              ? 'Vuelto a entregar'
                              : cashChangeDeltaClp === 0
                                ? 'Pago exacto'
                                : 'Falta por recibir'}
                          </span>
                          <strong className="vuelto-result-amount">
                            {cashChangeDeltaClp > 0
                              ? formatClp(cashChangeDeltaClp)
                              : cashChangeDeltaClp === 0
                                ? 'Sin vuelto ($0)'
                                : formatClp(Math.abs(cashChangeDeltaClp))}
                          </strong>
                        </div>
                      )}
                    </div>
                  )}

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
                          <span className="pill pill--warning">
                            {selectedNeighbor.name}
                          </span>
                        )}
                      </div>

                      {activeNeighbors.length === 0 ? (
                        <EmptyState
                          icon={<BookUserIcon size={20} />}
                          title="Sin vecinos en libreta"
                          description="Agregue vecinos de confianza para anotar compras fiadas."
                          actionLabel="Ir a Fiado vecinos"
                          onAction={() => onNavigateTab('fiado')}
                          compact
                        />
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
                    className={`btn ${
                      paymentMethod === 'fiado'
                        ? 'btn--warning'
                        : 'btn--success'
                    } btn--xl btn--block`}
                    disabled={
                      isSubmittingSale ||
                      !calculation.valid ||
                      !activeOperator ||
                      (paymentMethod === 'fiado' && !selectedNeighbor)
                    }
                  >
                    {!activeOperator && <LockIcon size={18} />}
                    <span>
                      {isSubmittingSale
                        ? 'Registrando venta…'
                        : !activeOperator
                          ? 'Ingrese PIN para vender'
                          : calculation.valid
                            ? paymentMethod === 'fiado'
                              ? `Anotar fiado (${formatClp(calculation.totalClp)})`
                              : `Cobrar efectivo (${formatClp(calculation.totalClp)})`
                            : 'Registrar venta'}
                    </span>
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
                {formatBusinessDate(recentSales.businessDate)}
              </span>
            )}
            {recentSales &&
              recentSales.today.salesCount > recentSales.sales.length && (
                <span className="quick-access-count">
                  Mostrando últimas {recentSales.sales.length} de{' '}
                  {recentSales.today.salesCount}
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
          <EmptyState
            icon={<ReceiptIcon size={20} />}
            title="Aún no hay ventas registradas hoy"
            description="Cada venta que registres en el mostrador aparecerá aquí con la hora exacta, medio de pago y operador."
            compact
          />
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
                {recentSales.sales.map((sale) => {
                  const isSaleMisc = sale.isMisc || sale.productId === null;
                  return (
                    <tr key={sale.id}>
                      <td className="ledger-date-cell">
                        {formatChileTime(sale.soldAt)}
                      </td>
                      <td>
                        <div className="sale-name-cell">
                          <strong>{sale.productName}</strong>
                          {isSaleMisc && (
                            <span className="pill pill--info">Vario</span>
                          )}
                        </div>
                      </td>
                      <td className="tabular-nums">
                        {isSaleMisc
                          ? '—'
                          : formatSaleQuantity(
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
                  );
                })}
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
        onCancel={() => {
          if (!isSubmittingSale) {
            setPendingOverLimitPayload(null);
          }
        }}
      />
    </div>
  );
}
