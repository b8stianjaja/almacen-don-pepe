import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ActiveTab } from '../App';
import { ApiError } from '../api/client';
import { lookupProductByBarcode } from '../api/products';
import { createCartCheckout } from '../api/sales';
import type {
  CheckoutItemPayload,
  CheckoutPayload,
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  OverCreditLimitDetails,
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
  CloseIcon,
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
  onCheckoutRecorded: (response: CheckoutResponse) => Promise<void>;
}

type WeightInputMode = 'grams' | 'reverse_clp';
type QuickCategoryFilter = ProductCategory | 'all';

interface CatalogUnitCartItem {
  lineId: number;
  kind: 'catalog_unit';
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: 'unit' | 'bundle';
  unitSalePriceClp: number;
  quantity: number;
}

interface CatalogWeightedCartItem {
  lineId: number;
  kind: 'catalog_weighted';
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: 'weight_g' | 'pan';
  unitSalePriceClp: number;
  inputMode: WeightInputMode;
  grams: number;
  requestedClp: number | null;
}

interface MiscCartItem {
  lineId: number;
  kind: 'misc';
  description: string;
  amountClp: number;
}

type CartItem = CatalogUnitCartItem | CatalogWeightedCartItem | MiscCartItem;

interface ResolvedCartLine {
  item: CartItem;
  displayName: string;
  detailLabel: string;
  unitPriceLabel: string | null;
  subtotalClp: number;
  isInactive: boolean;
}

interface PendingOverLimitState {
  payload: CheckoutPayload;
  details: OverCreditLimitDetails;
}

const GRAM_PRESETS = [250, 500, 750, 1000];
const REVERSE_CLP_PRESETS = [500, 1000, 1500, 2000, 3000];
const CHILEAN_BILL_PRESETS = [1000, 2000, 5000, 10000, 20000];
const MISC_AMOUNT_PRESETS = [200, 500, 1000, 2000, 5000];
const MISC_TAG_PRESETS = ['Dulces', 'Bebida', 'Juguete', 'Snack', 'Varios'];
const MAX_MISC_DESCRIPTION_LENGTH = 80;
const MAX_CART_ITEMS = 100;
const MAX_LINE_QUANTITY = 10_000;
const SCANNER_JITTER_GUARD_MS = 300;
const HIGHLIGHT_DURATION_MS = 1100;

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

function parseOverLimitDetails(
  raw: Record<string, unknown> | null
): OverCreditLimitDetails | null {
  if (!raw) {
    return null;
  }
  const customerId = Number(raw.customerId);
  const currentBalanceClp = Number(raw.currentBalanceClp);
  const creditLimitClp = Number(raw.creditLimitClp);
  const cartTotalClp = Number(raw.cartTotalClp);
  const projectedBalanceClp = Number(raw.projectedBalanceClp);
  const customerName =
    typeof raw.customerName === 'string' ? raw.customerName : '';

  if (
    !Number.isFinite(customerId) ||
    !Number.isFinite(currentBalanceClp) ||
    !Number.isFinite(creditLimitClp) ||
    !Number.isFinite(cartTotalClp) ||
    !Number.isFinite(projectedBalanceClp) ||
    customerName === ''
  ) {
    return null;
  }

  return {
    customerId,
    customerName,
    currentBalanceClp,
    creditLimitClp,
    cartTotalClp,
    projectedBalanceClp,
  };
}

export function CounterView({
  products,
  recentSales,
  fiadoCustomers,
  activeOperator,
  isLoadingData,
  onRequestOperatorPin,
  onNavigateTab,
  onCheckoutRecorded,
}: CounterViewProps) {
  const { toastSuccess } = useToast();

  // Search & quick access state
  const [searchTerm, setSearchTerm] = useState('');
  const [quickCategoryFilter, setQuickCategoryFilter] =
    useState<QuickCategoryFilter>('all');
  const [isLookingUpBarcode, setIsLookingUpBarcode] = useState(false);
  const [lookupFeedback, setLookupFeedback] = useState<string | null>(null);

  // Inline item composer state (only for weighted products or Producto vario)
  const [composerProductId, setComposerProductId] = useState<number | null>(
    null
  );
  const [composerOverrideProduct, setComposerOverrideProduct] =
    useState<Product | null>(null);
  const [isMiscMode, setIsMiscMode] = useState(false);
  const [miscAmountInput, setMiscAmountInput] = useState('');
  const [miscDescriptionInput, setMiscDescriptionInput] = useState('');
  const [weightMode, setWeightMode] = useState<WeightInputMode>('grams');
  const [gramsInput, setGramsInput] = useState('500');
  const [reverseClpInput, setReverseClpInput] = useState('1000');

  // Multi-item cart ("Cuenta actual") & checkout state
  const [cart, setCart] = useState<CartItem[]>([]);
  const [highlightedLineId, setHighlightedLineId] = useState<number | null>(
    null
  );
  const [clearCartConfirmOpen, setClearCartConfirmOpen] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashReceivedInput, setCashReceivedInput] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    null
  );
  const [neighborFilter, setNeighborFilter] = useState('');
  const [pendingOverLimitPayload, setPendingOverLimitPayload] =
    useState<PendingOverLimitState | null>(null);

  const [isSubmittingSale, setIsSubmittingSale] = useState(false);
  const [saleError, setSaleError] = useState<string | null>(null);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const valueInputRef = useRef<HTMLInputElement | null>(null);
  const submittingRef = useRef(false);
  const barcodeLookupRef = useRef(false);
  const barcodeControllerRef = useRef<AbortController | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const lastComposerOpenAtRef = useRef(0);
  const nextLineIdRef = useRef(1);
  const cartRef = useRef<CartItem[]>([]);

  const commitCartState = useCallback((nextCart: CartItem[]) => {
    cartRef.current = nextCart;
    setCart(nextCart);
  }, []);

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

  const flashCartLine = useCallback((lineId: number) => {
    setHighlightedLineId(lineId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      highlightTimerRef.current = null;
      setHighlightedLineId(null);
    }, HIGHLIGHT_DURATION_MS);
  }, []);

  const activeProducts = useMemo(
    () => products.filter((product) => product.active),
    [products]
  );

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of products) {
      map.set(product.id, product);
    }
    return map;
  }, [products]);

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

  const composerProduct = useMemo(() => {
    if (composerProductId === null) {
      return null;
    }
    const fromCatalog = activeProducts.find(
      (product) => product.id === composerProductId
    );
    if (fromCatalog) {
      return fromCatalog;
    }
    if (
      composerOverrideProduct &&
      composerOverrideProduct.id === composerProductId &&
      composerOverrideProduct.active
    ) {
      return composerOverrideProduct;
    }
    return null;
  }, [activeProducts, composerProductId, composerOverrideProduct]);

  const isComposerOpen = isMiscMode || composerProduct !== null;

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

  // Quantities of unit/bundle products currently in cart (for quick-tile count badges)
  const unitQuantityInCartByProductId = useMemo(() => {
    const map = new Map<number, number>();
    for (const item of cart) {
      if (item.kind === 'catalog_unit') {
        map.set(item.productId, item.quantity);
      }
    }
    return map;
  }, [cart]);

  // Resolve cart line totals using latest catalog prices so display matches backend
  const cartSummary = useMemo(() => {
    const lines: ResolvedCartLine[] = cart.map((item) => {
      if (item.kind === 'misc') {
        return {
          item,
          displayName: item.description,
          detailLabel: 'Producto vario',
          unitPriceLabel: null,
          subtotalClp: item.amountClp,
          isInactive: false,
        };
      }

      const liveProduct = productMap.get(item.productId);
      const liveName = liveProduct?.name ?? item.productName;
      const livePrice = liveProduct?.salePriceClp ?? item.unitSalePriceClp;
      const isInactive = liveProduct !== undefined && !liveProduct.active;

      if (item.kind === 'catalog_unit') {
        return {
          item,
          displayName: liveName,
          detailLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          subtotalClp: livePrice * item.quantity,
          isInactive,
        };
      }

      // Weighted line
      if (item.inputMode === 'reverse_clp' && item.requestedClp !== null) {
        const liveGrams =
          calculateReverseWeightGrams(item.requestedClp, livePrice) ||
          item.grams;
        return {
          item,
          displayName: liveName,
          detailLabel: `${formatGrams(liveGrams)} · Por monto`,
          unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
          subtotalClp: item.requestedClp,
          isInactive,
        };
      }

      return {
        item,
        displayName: liveName,
        detailLabel: `${formatGrams(item.grams)} · ${formatPriceWithUnit(
          livePrice,
          item.pricingMode
        )}`,
        unitPriceLabel: formatPriceWithUnit(livePrice, item.pricingMode),
        subtotalClp: calculateWeightedTotalClp(item.grams, livePrice),
        isInactive,
      };
    });

    const totalClp = lines.reduce((sum, line) => sum + line.subtotalClp, 0);
    const totalPieces = cart.reduce(
      (sum, item) => sum + (item.kind === 'catalog_unit' ? item.quantity : 1),
      0
    );
    const hasInactiveItems = lines.some((line) => line.isInactive);

    return {
      lines,
      totalClp,
      lineCount: cart.length,
      totalPieces,
      hasInactiveItems,
    };
  }, [cart, productMap]);

  useEffect(() => {
    searchInputRef.current?.focus();
    return () => {
      barcodeControllerRef.current?.abort();
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
      }
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    // Clear any stale over-limit confirmation if the active operator changes or locks,
    // and dismiss stale PIN-required errors once an operator signs in.
    // Keep the customer's cart intact so switching operators never loses scanned items.
    setPendingOverLimitPayload(null);
    if (activeOperator) {
      setSaleError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const closeComposer = useCallback(
    (focusSearch = true) => {
      setComposerProductId(null);
      setComposerOverrideProduct(null);
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      setWeightMode('grams');
      setGramsInput('500');
      setReverseClpInput('1000');
      if (focusSearch) {
        scheduleFocus(() => searchInputRef.current, {
          select: true,
          delayMs: 20,
        });
      }
    },
    [scheduleFocus]
  );

  const resetCartAndCheckout = useCallback(
    (focusSearch = true) => {
      commitCartState([]);
      setHighlightedLineId(null);
      setClearCartConfirmOpen(false);
      setPaymentMethod('cash');
      setCashReceivedInput('');
      setSelectedCustomerId(null);
      setNeighborFilter('');
      setPendingOverLimitPayload(null);
      setSaleError(null);
      closeComposer(focusSearch);
    },
    [closeComposer, commitCartState]
  );

  const openMiscComposer = useCallback(() => {
    if (submittingRef.current) {
      return;
    }
    lastComposerOpenAtRef.current = Date.now();
    setComposerProductId(null);
    setComposerOverrideProduct(null);
    setIsMiscMode(true);
    setMiscAmountInput('');
    setMiscDescriptionInput('');
    setLookupFeedback(null);
    setSaleError(null);
    scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
  }, [scheduleFocus]);

  const openWeightedComposer = useCallback(
    (product: Product) => {
      if (submittingRef.current) {
        return;
      }
      if (!product.active) {
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      lastComposerOpenAtRef.current = Date.now();
      setIsMiscMode(false);
      setMiscAmountInput('');
      setMiscDescriptionInput('');
      setComposerProductId(product.id);
      setComposerOverrideProduct(product);
      setWeightMode('grams');
      setGramsInput('500');
      setReverseClpInput('1000');
      setLookupFeedback(null);
      setSaleError(null);
      scheduleFocus(() => valueInputRef.current, { select: true, delayMs: 20 });
    },
    [scheduleFocus]
  );

  const addUnitProductToCart = useCallback(
    (product: Product) => {
      if (submittingRef.current) {
        return;
      }
      if (!product.active) {
        setLookupFeedback(
          `"${product.name}" está inactivo. Reactívelo en el catálogo para venderlo.`
        );
        scheduleFocus(() => searchInputRef.current, { select: true });
        return;
      }
      if (product.pricingMode !== 'unit' && product.pricingMode !== 'bundle') {
        openWeightedComposer(product);
        return;
      }

      setLookupFeedback(null);
      setSaleError(null);
      setPendingOverLimitPayload(null);

      const currentCart = cartRef.current;
      const existingIndex = currentCart.findIndex(
        (item) =>
          item.kind === 'catalog_unit' && item.productId === product.id
      );

      if (existingIndex !== -1) {
        const existing = currentCart[existingIndex] as CatalogUnitCartItem;
        if (existing.quantity >= MAX_LINE_QUANTITY) {
          setSaleError(
            `No se pueden superar las ${MAX_LINE_QUANTITY.toLocaleString(
              'es-CL'
            )} unidades de "${product.name}" en una cuenta.`
          );
          scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
          return;
        }

        const nextCart = [...currentCart];
        nextCart[existingIndex] = {
          ...existing,
          productName: product.name,
          unitSalePriceClp: product.salePriceClp,
          quantity: existing.quantity + 1,
        };
        commitCartState(nextCart);
        flashCartLine(existing.lineId);
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      if (currentCart.length >= MAX_CART_ITEMS) {
        setSaleError(
          `La cuenta ya alcanzó el máximo de ${MAX_CART_ITEMS} productos.`
        );
        scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
        return;
      }

      const newLineId = nextLineIdRef.current;
      nextLineIdRef.current += 1;

      commitCartState([
        ...currentCart,
        {
          lineId: newLineId,
          kind: 'catalog_unit',
          productId: product.id,
          productName: product.name,
          category: product.category,
          pricingMode: product.pricingMode as 'unit' | 'bundle',
          unitSalePriceClp: product.salePriceClp,
          quantity: 1,
        },
      ]);
      flashCartLine(newLineId);
      scheduleFocus(() => searchInputRef.current, { delayMs: 10 });
    },
    [commitCartState, flashCartLine, openWeightedComposer, scheduleFocus]
  );

  const handleProductChosen = useCallback(
    (product: Product) => {
      if (isWeightedMode(product.pricingMode)) {
        openWeightedComposer(product);
      } else {
        addUnitProductToCart(product);
      }
    },
    [addUnitProductToCart, openWeightedComposer]
  );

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
        if (cart.length > 0 && !submittingRef.current) {
          event.preventDefault();
          setPaymentMethod((prev) => {
            const next = prev === 'cash' ? 'fiado' : 'cash';
            if (next === 'fiado') {
              setCashReceivedInput('');
            }
            return next;
          });
          setPendingOverLimitPayload(null);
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
        if (isComposerOpen) {
          event.preventDefault();
          closeComposer(true);
          return;
        }
        if (searchTerm !== '') {
          event.preventDefault();
          setSearchTerm('');
          setLookupFeedback(null);
          searchInputRef.current?.focus();
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [cart.length, isComposerOpen, searchTerm, closeComposer]);

  const handleSearchSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (barcodeLookupRef.current || submittingRef.current) {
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
      setSearchTerm('');
      handleProductChosen(localBarcodeMatch);
      return;
    }

    // 2. If it looks like a scanned barcode (no spaces, 4+ digits), verify directly against backend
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
        setSearchTerm('');
        handleProductChosen(found);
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

    // 3. Otherwise choose top text match
    if (filteredProducts.length > 0) {
      setSearchTerm('');
      handleProductChosen(filteredProducts[0]);
      return;
    }

    setLookupFeedback(`No se encontraron productos para "${trimmed}".`);
    scheduleFocus(() => searchInputRef.current, { select: true });
  };

  // Live preview calculation for the active inline composer (weighted item or Producto vario)
  const composerCalculation = useMemo(() => {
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

    if (!composerProduct) {
      return {
        valid: false,
        totalClp: 0,
        computedGrams: null as number | null,
        errorHint: null as string | null,
      };
    }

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
        totalClp: calculateWeightedTotalClp(grams, composerProduct.salePriceClp),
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
      composerProduct.salePriceClp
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
  }, [
    isMiscMode,
    miscAmountInput,
    composerProduct,
    weightMode,
    gramsInput,
    reverseClpInput,
  ]);

  const handleAddComposerToCart = (event: React.FormEvent) => {
    event.preventDefault();
    if (submittingRef.current || !composerCalculation.valid) {
      return;
    }

    if (cartRef.current.length >= MAX_CART_ITEMS) {
      setSaleError(
        `La cuenta ya alcanzó el máximo de ${MAX_CART_ITEMS} productos.`
      );
      return;
    }

    setSaleError(null);
    setPendingOverLimitPayload(null);

    if (isMiscMode) {
      const amountClp = parseDigitsToInt(miscAmountInput);
      if (amountClp === null || amountClp <= 0) {
        return;
      }
      const trimmedDesc = miscDescriptionInput.trim();
      const newLineId = nextLineIdRef.current;
      nextLineIdRef.current += 1;

      commitCartState([
        ...cartRef.current,
        {
          lineId: newLineId,
          kind: 'misc',
          description: trimmedDesc === '' ? 'Producto vario' : trimmedDesc,
          amountClp,
        },
      ]);
      flashCartLine(newLineId);
      closeComposer(true);
      return;
    }

    if (composerProduct && isWeightedMode(composerProduct.pricingMode)) {
      const newLineId = nextLineIdRef.current;
      nextLineIdRef.current += 1;

      if (weightMode === 'grams') {
        const grams = parseDigitsToInt(gramsInput);
        if (grams === null || grams <= 0) {
          return;
        }
        commitCartState([
          ...cartRef.current,
          {
            lineId: newLineId,
            kind: 'catalog_weighted',
            productId: composerProduct.id,
            productName: composerProduct.name,
            category: composerProduct.category,
            pricingMode: composerProduct.pricingMode as 'weight_g' | 'pan',
            unitSalePriceClp: composerProduct.salePriceClp,
            inputMode: 'grams',
            grams,
            requestedClp: null,
          },
        ]);
      } else {
        const requestedClp = parseDigitsToInt(reverseClpInput);
        const computedGrams = composerCalculation.computedGrams;
        if (
          requestedClp === null ||
          requestedClp <= 0 ||
          computedGrams === null ||
          computedGrams < 1
        ) {
          return;
        }
        commitCartState([
          ...cartRef.current,
          {
            lineId: newLineId,
            kind: 'catalog_weighted',
            productId: composerProduct.id,
            productName: composerProduct.name,
            category: composerProduct.category,
            pricingMode: composerProduct.pricingMode as 'weight_g' | 'pan',
            unitSalePriceClp: composerProduct.salePriceClp,
            inputMode: 'reverse_clp',
            grams: computedGrams,
            requestedClp,
          },
        ]);
      }

      flashCartLine(newLineId);
      closeComposer(true);
    }
  };

  const handleAdjustCartLineQuantity = (lineId: number, delta: number) => {
    if (submittingRef.current) {
      return;
    }
    setPendingOverLimitPayload(null);
    setSaleError(null);
    commitCartState(
      cartRef.current.map((item) => {
        if (item.lineId !== lineId || item.kind !== 'catalog_unit') {
          return item;
        }
        const nextQty = Math.min(
          MAX_LINE_QUANTITY,
          Math.max(1, item.quantity + delta)
        );
        return { ...item, quantity: nextQty };
      })
    );
  };

  const handleRemoveCartLine = (lineId: number) => {
    if (submittingRef.current) {
      return;
    }
    setPendingOverLimitPayload(null);
    setSaleError(null);
    const nextCart = cartRef.current.filter((item) => item.lineId !== lineId);
    commitCartState(nextCart);
    if (nextCart.length === 0) {
      setCashReceivedInput('');
    }
  };

  const handleRequestClearCart = () => {
    if (submittingRef.current || cart.length === 0) {
      return;
    }
    if (cart.length >= 2) {
      setClearCartConfirmOpen(true);
      return;
    }
    resetCartAndCheckout(true);
  };

  // Combined checkout calculations (Vuelto & Fiado soft limit)
  const projectedFiadoBalanceClp =
    paymentMethod === 'fiado' && selectedNeighbor && cartSummary.lineCount > 0
      ? selectedNeighbor.currentBalanceClp + cartSummary.totalClp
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
    cartSummary.lineCount > 0 &&
    cashReceivedClp !== null &&
    cashReceivedClp > 0
      ? cashReceivedClp - cartSummary.totalClp
      : null;

  const composerProductStockStatus = composerProduct
    ? getStockStatus(
        composerProduct.stockAmount,
        composerProduct.pricingMode,
        composerProduct.minStockAmount
      )
    : null;

  const commitCheckout = async (payload: CheckoutPayload) => {
    if (submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmittingSale(true);
    setSaleError(null);

    const changeToReturnClp =
      payload.paymentMethod === 'cash' &&
      cashChangeDeltaClp !== null &&
      cashChangeDeltaClp > 0
        ? cashChangeDeltaClp
        : null;

    try {
      const response = await createCartCheckout(payload);

      let summaryLabel: string;
      if (response.itemCount === 1 && response.sales[0]) {
        const onlySale = response.sales[0];
        const isOnlyMisc = onlySale.isMisc || onlySale.productId === null;
        summaryLabel = isOnlyMisc
          ? onlySale.productName
          : `${onlySale.productName} (${formatSaleQuantity(
              onlySale.pricingMode,
              onlySale.quantity,
              onlySale.grams
            )})`;
      } else {
        summaryLabel = `${response.itemCount} productos`;
      }

      if (payload.paymentMethod === 'fiado' && response.customer) {
        toastSuccess(
          `Fiado anotado: ${formatClp(response.totalClp)}`,
          `${summaryLabel} · ${response.customer.name} (${formatFiadoBalanceLabel(
            response.customer.currentBalanceClp
          )})`
        );
      } else {
        const changeSuffix =
          changeToReturnClp !== null
            ? ` · Vuelto: ${formatClp(changeToReturnClp)}`
            : '';
        toastSuccess(
          `Venta registrada: ${formatClp(response.totalClp)}`,
          `${summaryLabel} · ${PAYMENT_METHOD_LABELS[payload.paymentMethod]}${changeSuffix}`
        );
      }

      // Reset cart & checkout state immediately and return focus to search/scanner.
      resetCartAndCheckout(true);

      try {
        await onCheckoutRecorded(response);
      } catch (refreshError) {
        console.error(
          'Error al actualizar totales tras registrar la cuenta:',
          refreshError
        );
        setSaleError(
          'La venta quedó registrada, pero no se pudo actualizar el resumen en pantalla. Recargue para ver el total actualizado.'
        );
      }
    } catch (error) {
      if (
        error instanceof ApiError &&
        error.code === 'OVER_CREDIT_LIMIT' &&
        !payload.confirmOverLimit
      ) {
        const serverDetails = parseOverLimitDetails(error.details);
        if (serverDetails) {
          setPendingOverLimitPayload({
            payload: { ...payload, confirmOverLimit: true },
            details: serverDetails,
          });
          return;
        }
      }

      setPendingOverLimitPayload(null);
      setSaleError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el cobro de la cuenta.'
      );
    } finally {
      submittingRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  const handleCheckoutSubmit = async (event?: React.FormEvent) => {
    if (event) {
      event.preventDefault();
    }

    if (submittingRef.current || cart.length === 0) {
      return;
    }

    if (!activeOperator) {
      setSaleError(
        'Debe ingresar su PIN de operador antes de cobrar la cuenta.'
      );
      onRequestOperatorPin(
        'Active su PIN de operador para registrar ventas en el mostrador.'
      );
      return;
    }

    if (paymentMethod === 'fiado' && !selectedNeighbor) {
      setSaleError('Seleccione un vecino antes de anotar una cuenta fiada.');
      return;
    }

    const items: CheckoutItemPayload[] = cart.map((item) => {
      if (item.kind === 'misc') {
        return {
          isMisc: true,
          amountClp: item.amountClp,
          miscDescription: item.description,
        };
      }
      if (item.kind === 'catalog_unit') {
        return {
          productId: item.productId,
          quantity: item.quantity,
        };
      }
      if (item.inputMode === 'reverse_clp' && item.requestedClp !== null) {
        return {
          productId: item.productId,
          requestedClp: item.requestedClp,
        };
      }
      return {
        productId: item.productId,
        grams: item.grams,
      };
    });

    const payload: CheckoutPayload = {
      operatorId: activeOperator.id,
      paymentMethod,
      ...(paymentMethod === 'fiado' && selectedNeighbor
        ? { customerId: selectedNeighbor.id }
        : {}),
      confirmOverLimit: false,
      items,
    };

    if (
      exceedsSoftLimit &&
      selectedNeighbor &&
      selectedNeighbor.creditLimitClp !== null &&
      projectedFiadoBalanceClp !== null
    ) {
      setPendingOverLimitPayload({
        payload: { ...payload, confirmOverLimit: true },
        details: {
          customerId: selectedNeighbor.id,
          customerName: selectedNeighbor.name,
          currentBalanceClp: selectedNeighbor.currentBalanceClp,
          creditLimitClp: selectedNeighbor.creditLimitClp,
          cartTotalClp: cartSummary.totalClp,
          projectedBalanceClp: projectedFiadoBalanceClp,
        },
      });
      return;
    }

    await commitCheckout(payload);
  };

  return (
    <div className="counter-page">
      {saleError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {saleError}
        </div>
      )}

      {/* Main 2-Column Hero Layout */}
      <div className="counter-layout">
        {/* Left Column: Barcode/Search + Inline Weighted/Misc Composer + Quick Access */}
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
                  onClick={openMiscComposer}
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
                  disabled={isLookingUpBarcode || isSubmittingSale}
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
                    disabled={isSubmittingSale}
                  >
                    Limpiar
                  </button>
                )}
                <button
                  type="submit"
                  className="btn btn--primary btn--lg"
                  disabled={
                    isLookingUpBarcode ||
                    isSubmittingSale ||
                    searchTerm.trim() === ''
                  }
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
                  <kbd className="kbd">Esc</kbd> Cerrar / Limpiar
                </span>
                <span className="shortcut-item">
                  <kbd className="kbd">Enter</kbd> Agregar ítem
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
                    {filteredProducts.map((product) => {
                      const inCartQty = unitQuantityInCartByProductId.get(
                        product.id
                      );
                      return (
                        <li key={product.id}>
                          <button
                            type="button"
                            className={`result-item ${
                              composerProduct?.id === product.id
                                ? 'result-item--selected'
                                : ''
                            }`}
                            onClick={() => {
                              setSearchTerm('');
                              handleProductChosen(product);
                            }}
                            disabled={isSubmittingSale}
                          >
                            <div className="result-item-main">
                              <span className="result-item-name">
                                {product.name}
                                {inCartQty ? (
                                  <span className="pill pill--success result-cart-badge">
                                    En cuenta ×{inCartQty}
                                  </span>
                                ) : null}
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
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </section>

          {/* Inline Fast Ventus Scale / Misc Composer (only open when adding weighted or misc item) */}
          {isComposerOpen && (
            <section
              className={`panel panel--compact composer-panel ${
                isMiscMode ? 'composer-panel--misc' : 'composer-panel--weighted'
              }`}
              aria-label={
                isMiscMode
                  ? 'Agregar producto vario a la cuenta'
                  : 'Balanza para producto por peso'
              }
            >
              <div className="calculator-panel-title">
                <div className="calculator-panel-title-left">
                  {isMiscMode ? <PlusIcon size={20} /> : <ScaleIcon size={20} />}
                  <h2 className="panel-heading">
                    {isMiscMode
                      ? 'Agregar producto vario'
                      : 'Balanza · Pesar y agregar'}
                  </h2>
                </div>
                <div className="calculator-title-actions">
                  <span
                    className={`pill ${
                      isMiscMode ? 'pill--info' : 'pill--neutral'
                    }`}
                  >
                    {isMiscMode
                      ? 'Sin catálogo'
                      : composerProduct
                        ? PRICING_MODE_LABELS[composerProduct.pricingMode]
                        : ''}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => closeComposer(true)}
                    disabled={isSubmittingSale}
                  >
                    Cancelar (Esc)
                  </button>
                </div>
              </div>

              <form
                onSubmit={handleAddComposerToCart}
                onKeyDown={(event) => {
                  // Guard against USB barcode scanner double-Enter / CR+LF jitter right after opening.
                  if (
                    event.key === 'Enter' &&
                    Date.now() - lastComposerOpenAtRef.current <
                      SCANNER_JITTER_GUARD_MS
                  ) {
                    event.preventDefault();
                  }
                }}
                className="composer-form"
              >
                {composerProduct && !isMiscMode && (
                  <div className="selected-header">
                    <div>
                      <div className="selected-badges">
                        <span className="pill pill--neutral">
                          {CATEGORY_LABELS[composerProduct.category]}
                        </span>
                        {composerProduct.barcode && (
                          <span className="pill pill--mono">
                            {composerProduct.barcode}
                          </span>
                        )}
                        {composerProductStockStatus && (
                          <span
                            className={`pill ${
                              composerProductStockStatus === 'negative'
                                ? 'pill--danger'
                                : composerProductStockStatus === 'empty' ||
                                    composerProductStockStatus === 'low'
                                  ? 'pill--warning'
                                  : 'pill--muted'
                            }`}
                          >
                            Stock:{' '}
                            {formatStockAmount(
                              composerProduct.stockAmount,
                              composerProduct.pricingMode
                            )}
                          </span>
                        )}
                      </div>
                      <h3 className="selected-name">{composerProduct.name}</h3>
                    </div>
                    <div className="selected-unit-price">
                      <span className="selected-unit-label">Precio vigente</span>
                      <span className="selected-unit-value">
                        {formatPriceWithUnit(
                          composerProduct.salePriceClp,
                          composerProduct.pricingMode
                        )}
                      </span>
                    </div>
                  </div>
                )}

                {/* Compact Dark Instrument Readout for Item Preview */}
                <div
                  className={`scale-display scale-display--compact ${
                    isMiscMode ? 'scale-display--single' : 'scale-display--cash'
                  }`}
                  aria-live="polite"
                >
                  <div className="scale-display-readout">
                    <div className="scale-display-cell">
                      <span className="scale-display-label">
                        {isMiscMode ? 'Monto del ítem' : 'Subtotal ítem'}
                      </span>
                      <strong className="scale-display-total scale-display-total--compact">
                        {composerCalculation.valid
                          ? formatClp(composerCalculation.totalClp)
                          : '—'}
                      </strong>
                    </div>

                    {!isMiscMode && composerProduct && (
                      <div className="scale-display-cell scale-display-cell--right">
                        <span className="scale-display-label">
                          {weightMode === 'reverse_clp'
                            ? 'Pesar en balanza'
                            : 'Peso en balanza'}
                        </span>
                        <strong className="scale-display-weight">
                          {composerCalculation.valid &&
                          composerCalculation.computedGrams !== null
                            ? formatGrams(composerCalculation.computedGrams)
                            : '—'}
                        </strong>
                      </div>
                    )}
                  </div>
                </div>

                {isMiscMode ? (
                  <div className="calc-input-block">
                    <label htmlFor="misc-amount-input" className="field-label">
                      Monto del producto vario (CLP)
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
                ) : (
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
                          Redondeo chileno al $10 · Presione Enter para agregar a
                          la cuenta.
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
                )}

                {composerCalculation.errorHint && (
                  <p className="inline-error" role="alert">
                    {composerCalculation.errorHint}
                  </p>
                )}

                <div className="composer-actions">
                  <button
                    type="submit"
                    className="btn btn--primary btn--lg btn--block"
                    disabled={isSubmittingSale || !composerCalculation.valid}
                  >
                    <PlusIcon size={18} />
                    <span>
                      {composerCalculation.valid
                        ? `Agregar a la cuenta (${formatClp(
                            composerCalculation.totalClp
                          )})`
                        : 'Agregar a la cuenta'}
                    </span>
                  </button>
                </div>
              </form>
            </section>
          )}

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
                onSecondaryAction={openMiscComposer}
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
                  const isComposing =
                    !isMiscMode && composerProduct?.id === product.id;
                  const qtyInCart = unitQuantityInCartByProductId.get(
                    product.id
                  );
                  return (
                    <button
                      key={product.id}
                      type="button"
                      className={`quick-tile quick-tile--cat-${product.category} ${
                        isComposing ? 'quick-tile--selected' : ''
                      } ${qtyInCart ? 'quick-tile--in-cart' : ''}`}
                      onClick={() => handleProductChosen(product)}
                      disabled={isSubmittingSale}
                    >
                      <div className="quick-tile-top">
                        <div className="quick-tile-badge-row">
                          <span className="quick-tile-category">
                            {CATEGORY_LABELS[product.category]}
                          </span>
                          {qtyInCart ? (
                            <span
                              className="quick-tile-cart-badge"
                              aria-label={`${qtyInCart} en la cuenta`}
                            >
                              ×{qtyInCart}
                            </span>
                          ) : null}
                        </div>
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

        {/* Right Column: Sticky Cuenta Actual (Multi-Item Cart & Checkout) */}
        <aside className="counter-right" aria-label="Cuenta actual del cliente">
          <section
            className={`panel calculator-panel cart-panel ${
              cartSummary.lineCount > 0
                ? paymentMethod === 'fiado'
                  ? 'calculator-panel--fiado'
                  : 'calculator-panel--cash'
                : ''
            }`}
          >
            <div className="calculator-panel-title">
              <div className="calculator-panel-title-left">
                <ReceiptIcon size={20} />
                <h2 className="panel-heading">Cuenta actual</h2>
              </div>

              {cartSummary.lineCount > 0 && (
                <div className="calculator-title-actions">
                  <span className="pill pill--neutral tabular-nums">
                    {cartSummary.lineCount === 1
                      ? '1 ítem'
                      : `${cartSummary.lineCount} ítems`}
                  </span>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={handleRequestClearCart}
                    disabled={isSubmittingSale}
                  >
                    Vaciar
                  </button>
                </div>
              )}
            </div>

            {cartSummary.lineCount === 0 ? (
              <EmptyState
                icon={<ReceiptIcon size={22} />}
                title={
                  isLoadingData
                    ? 'Cargando productos del almacén…'
                    : 'Cuenta lista para el siguiente cliente'
                }
                description="Escanea códigos de barras, toca accesos rápidos, pesa pan/verduras o usa «+ Producto vario» para sumar todo en una sola cuenta."
                actionLabel="+ Producto vario"
                actionTone="secondary"
                onAction={openMiscComposer}
                compact
              />
            ) : (
              <form
                onSubmit={(event) => void handleCheckoutSubmit(event)}
                className="calculator-form"
              >
                {/* Scannable Cart Lines */}
                <ul className="cart-list" aria-label="Productos en la cuenta">
                  {cartSummary.lines.map((line) => {
                    const { item } = line;
                    const isHighlighted = highlightedLineId === item.lineId;

                    return (
                      <li
                        key={item.lineId}
                        className={`cart-item ${
                          isHighlighted ? 'cart-item--highlight' : ''
                        } ${line.isInactive ? 'cart-item--inactive' : ''}`}
                      >
                        <div className="cart-item-info">
                          <div className="cart-item-title-row">
                            <span className="cart-item-name">
                              {line.displayName}
                            </span>
                            {item.kind === 'misc' && (
                              <span className="pill pill--info cart-item-pill">
                                Vario
                              </span>
                            )}
                            {line.isInactive && (
                              <span className="pill pill--danger cart-item-pill">
                                Inactivo
                              </span>
                            )}
                          </div>
                          <span className="cart-item-meta">
                            {line.detailLabel}
                          </span>
                        </div>

                        <div className="cart-item-controls">
                          {item.kind === 'catalog_unit' && (
                            <div
                              className="cart-qty-stepper"
                              role="group"
                              aria-label={`Cantidad de ${line.displayName}`}
                            >
                              <button
                                type="button"
                                className="cart-qty-btn"
                                onClick={() =>
                                  handleAdjustCartLineQuantity(item.lineId, -1)
                                }
                                disabled={isSubmittingSale || item.quantity <= 1}
                                aria-label={`Disminuir cantidad de ${line.displayName}`}
                              >
                                −
                              </button>
                              <span className="cart-qty-value tabular-nums">
                                {item.quantity}
                              </span>
                              <button
                                type="button"
                                className="cart-qty-btn"
                                onClick={() =>
                                  handleAdjustCartLineQuantity(item.lineId, 1)
                                }
                                disabled={
                                  isSubmittingSale ||
                                  item.quantity >= MAX_LINE_QUANTITY
                                }
                                aria-label={`Aumentar cantidad de ${line.displayName}`}
                              >
                                +
                              </button>
                            </div>
                          )}

                          <strong className="cart-item-subtotal tabular-nums">
                            {formatClp(line.subtotalClp)}
                          </strong>

                          <button
                            type="button"
                            className="cart-remove-btn"
                            onClick={() => handleRemoveCartLine(item.lineId)}
                            disabled={isSubmittingSale}
                            aria-label={`Quitar ${line.displayName} de la cuenta`}
                            title="Quitar de la cuenta"
                          >
                            <CloseIcon size={15} />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {cartSummary.hasInactiveItems && (
                  <div className="alert alert--error alert--compact" role="alert">
                    Hay productos inactivos en la cuenta. Quítelos o reactívelos
                    en el catálogo antes de cobrar.
                  </div>
                )}

                {isComposerOpen && (
                  <div
                    className="alert alert--warning alert--compact"
                    role="status"
                  >
                    Tienes un artículo abierto a la izquierda sin agregar a la
                    cuenta. Presiona <strong>Agregar a la cuenta</strong> si
                    deseas incluirlo en este cobro.
                  </div>
                )}

                {/* Combined Total Digital Display Bezel */}
                <div
                  className={`scale-display scale-display--single ${
                    paymentMethod === 'fiado'
                      ? 'scale-display--fiado'
                      : 'scale-display--cash'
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
                      {paymentMethod === 'fiado'
                        ? 'FIADO EN LIBRETA'
                        : 'EFECTIVO'}
                    </span>
                    <span className="scale-status-hint">
                      {paymentMethod === 'fiado'
                        ? selectedNeighbor
                          ? selectedNeighbor.name
                          : 'Elija vecino abajo'
                        : cartSummary.totalPieces === 1
                          ? '1 artículo'
                          : `${cartSummary.totalPieces} artículos`}
                    </span>
                  </div>

                  <div className="scale-display-readout">
                    <div className="scale-display-cell">
                      <span className="scale-display-label">
                        Total cuenta CLP
                      </span>
                      <strong className="scale-display-total">
                        {formatClp(cartSummary.totalClp)}
                      </strong>
                    </div>
                  </div>
                </div>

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
                        setPendingOverLimitPayload(null);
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
                        setPendingOverLimitPayload(null);
                        setSaleError(null);
                      }}
                      disabled={isSubmittingSale}
                    >
                      <BookUserIcon size={18} />
                      <span>Fiado</span>
                    </button>
                  </div>

                  {/* Optional Vuelto (Change) Helper calculated on combined cart total */}
                  {paymentMethod === 'cash' && (
                    <div
                      className="vuelto-box"
                      aria-label="Calculadora de vuelto"
                    >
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
                            cashReceivedClp === cartSummary.totalClp
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() =>
                            setCashReceivedInput(String(cartSummary.totalClp))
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
                                      setPendingOverLimitPayload(null);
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
                            Atención: con esta cuenta de{' '}
                            <strong>{formatClp(cartSummary.totalClp)}</strong>,{' '}
                            <strong>{selectedNeighbor.name}</strong> quedará con
                            saldo de{' '}
                            <strong>
                              {formatClp(projectedFiadoBalanceClp)}
                            </strong>{' '}
                            (supera su tope referencial de{' '}
                            {formatClp(selectedNeighbor.creditLimitClp)}). Al
                            presionar Anotar fiado, se pedirá confirmación.
                          </div>
                        )}
                    </div>
                  )}
                </div>

                {!activeOperator && (
                  <div className="operator-gate-banner" role="alert">
                    <span>
                      Ingrese su PIN de operador para cobrar la cuenta.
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

                {/* Full-Width Primary Checkout Button */}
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
                      cartSummary.lineCount === 0 ||
                      cartSummary.hasInactiveItems ||
                      !activeOperator ||
                      (paymentMethod === 'fiado' && !selectedNeighbor)
                    }
                  >
                    {!activeOperator && <LockIcon size={18} />}
                    <span>
                      {isSubmittingSale
                        ? 'Registrando cobro…'
                        : !activeOperator
                          ? 'Ingrese PIN para cobrar'
                          : paymentMethod === 'fiado'
                            ? `Anotar fiado (${formatClp(cartSummary.totalClp)})`
                            : `Cobrar efectivo (${formatClp(cartSummary.totalClp)})`}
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

      {/* Confirm Over Credit Limit Modal */}
      <ConfirmModal
        open={pendingOverLimitPayload !== null}
        title="Confirmar fiado sobre tope referencial"
        message={
          pendingOverLimitPayload
            ? `${pendingOverLimitPayload.details.customerName} tiene un tope referencial de ${formatClp(
                pendingOverLimitPayload.details.creditLimitClp
              )}. Con esta cuenta de ${formatClp(
                pendingOverLimitPayload.details.cartTotalClp
              )}, su saldo quedará en ${formatClp(
                pendingOverLimitPayload.details.projectedBalanceClp
              )}. ¿Desea autorizar y anotar el fiado de todas formas?`
            : 'Esta cuenta supera el tope referencial del vecino. ¿Desea anotar el fiado de todas formas?'
        }
        confirmLabel="Sí, autorizar fiado"
        tone="warning"
        busy={isSubmittingSale}
        onConfirm={() => {
          if (pendingOverLimitPayload) {
            void commitCheckout(pendingOverLimitPayload.payload);
          }
        }}
        onCancel={() => {
          if (!isSubmittingSale) {
            setPendingOverLimitPayload(null);
          }
        }}
      />

      {/* Confirm Clear Cart Modal (when >= 2 items) */}
      <ConfirmModal
        open={clearCartConfirmOpen}
        title="Vaciar cuenta actual"
        message={`¿Seguro que desea quitar los ${cartSummary.lineCount} ítems de la cuenta actual (${formatClp(
          cartSummary.totalClp
        )})?`}
        confirmLabel="Sí, vaciar cuenta"
        tone="danger"
        busy={isSubmittingSale}
        onConfirm={() => resetCartAndCheckout(true)}
        onCancel={() => setClearCartConfirmOpen(false)}
      />
    </div>
  );
}
