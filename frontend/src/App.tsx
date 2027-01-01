import {
  lazy,
  memo,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { fetchCalendarSummary } from './api/calendar';
import { ApiError, isAbortError } from './api/client';
import { fetchBootstrap, fetchStoreConfig } from './api/config';
import { fetchFiadoCustomers } from './api/fiado';
import { fetchHealth, type HealthData } from './api/health';
import { fetchOperators } from './api/operators';
import { fetchProducts } from './api/products';
import { fetchRecentSales } from './api/sales';
import { ConfirmModal } from './components/ConfirmModal';
import { CounterView } from './components/CounterView';
import { useGSAP } from '@gsap/react';
import gsap from 'gsap';
import {
  BookUserIcon,
  BoxIcon,
  BrandMarkIcon,
  CalendarIcon,
  ChartBarIcon,
  ChevronDownIcon,
  LockIcon,
  ScaleIcon,
  TagIcon,
  UserSwitchIcon,
} from './components/Icons';
import { prefersReducedMotion, useSlidingIndicator } from './utils/motion';
import { OperatorPinModal } from './components/OperatorPinModal';
import { useToast } from './components/ToastContext';
import { useAppConfig } from './context/AppConfigContext';
import type {
  CalendarAlertSummary,
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  Product,
  RecentSalesResponse,
  VoidSaleResponse,
} from './types/domain';
import { compareEsCl, getStockStatus } from './utils/format';

const loadCatalogView = () =>
  import('./components/CatalogView').then((mod) => ({
    default: mod.CatalogView,
  }));
const loadInventoryView = () =>
  import('./components/InventoryView').then((mod) => ({
    default: mod.InventoryView,
  }));
const loadFiadoView = () =>
  import('./components/FiadoView').then((mod) => ({ default: mod.FiadoView }));
const loadReportsView = () =>
  import('./components/ReportsView').then((mod) => ({
    default: mod.ReportsView,
  }));
const loadCalendarView = () =>
  import('./components/CalendarView').then((mod) => ({
    default: mod.CalendarView,
  }));

const CatalogView = lazy(loadCatalogView);
const InventoryView = lazy(loadInventoryView);
const FiadoView = lazy(loadFiadoView);
const ReportsView = lazy(loadReportsView);
const CalendarView = lazy(loadCalendarView);

export type ActiveTab =
  | 'counter'
  | 'inventory'
  | 'fiado'
  | 'catalog'
  | 'calendar'
  | 'reports';

import type { BatchInitialDraftItem } from './components/BatchPurchasePanel';

export type PendingInventoryDraft = {
  id: number;
  mode: 'batch' | 'order';
  supplierName: string | null;
  productIds: number[];
  items?: BatchInitialDraftItem[];
  sourceOrderId?: number | null;
  targetSubTab?: 'suppliers' | 'orders' | 'invoice' | 'stock' | 'returnables';
};

type VisualComfortMode = 'normal' | 'large';

type ConnectionState =
  | { status: 'loading' }
  | { status: 'connected'; data: HealthData }
  | { status: 'error'; title: string; detail: string };

const OPERATOR_STORAGE_KEY = 'almacen_don_pepe_active_operator_id';
const STORE_BG_STORAGE_KEY = 'almacen_don_pepe_store_bg_enabled';
const VISUAL_COMFORT_STORAGE_KEY = 'almacen_don_pepe_visual_comfort';
const STORE_BG_URL = '/store-bg.jpg';

function readStoredVisualComfort(): VisualComfortMode {
  try {
    return window.localStorage.getItem(VISUAL_COMFORT_STORAGE_KEY) === 'large'
      ? 'large'
      : 'normal';
  } catch {
    return 'normal';
  }
}

function writeStoredVisualComfort(mode: VisualComfortMode): void {
  try {
    window.localStorage.setItem(VISUAL_COMFORT_STORAGE_KEY, mode);
  } catch (error) {
    console.warn('No se pudo guardar la preferencia de tamaño de texto:', error);
  }
}

function prefetchTabModule(tab: ActiveTab): void {
  const loader =
    tab === 'catalog'
      ? loadCatalogView
      : tab === 'inventory'
        ? loadInventoryView
        : tab === 'fiado'
          ? loadFiadoView
          : tab === 'calendar'
            ? loadCalendarView
            : tab === 'reports'
              ? loadReportsView
              : null;
  if (loader) {
    loader().catch((error) => {
      console.warn(`No se pudo precargar la pestaña "${tab}":`, error);
    });
  }
}

function readStoredStoreBgEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(STORE_BG_STORAGE_KEY);
    if (raw === null) {
      return true;
    }
    return raw !== 'false';
  } catch (error) {
    console.warn('No se pudo leer preferencia de foto de fondo:', error);
    return true;
  }
}

function writeStoredStoreBgEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(STORE_BG_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch (error) {
    console.warn('No se pudo guardar preferencia de foto de fondo:', error);
  }
}

const OPERATOR_SHIFT_STORAGE_KEY = 'almacen_don_pepe_active_operator_v2';

function getTodayBusinessDateKey(timeZone = 'America/Santiago'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
}

function readStoredOperatorId(): number | null {
  try {
    const rawShift = window.localStorage.getItem(OPERATOR_SHIFT_STORAGE_KEY);
    if (rawShift) {
      const parsed = JSON.parse(rawShift) as {
        operatorId?: unknown;
        businessDate?: unknown;
      };
      const todayKey = getTodayBusinessDateKey();
      if (
        parsed &&
        parsed.businessDate === todayKey &&
        typeof parsed.operatorId === 'number' &&
        Number.isSafeInteger(parsed.operatorId) &&
        parsed.operatorId > 0
      ) {
        return parsed.operatorId;
      }
      window.localStorage.removeItem(OPERATOR_SHIFT_STORAGE_KEY);
    }

    const legacy = window.sessionStorage.getItem(OPERATOR_STORAGE_KEY);
    if (!legacy) {
      return null;
    }
    const parsedLegacy = Number.parseInt(legacy, 10);
    return Number.isSafeInteger(parsedLegacy) && parsedLegacy > 0
      ? parsedLegacy
      : null;
  } catch (error) {
    console.warn('No se pudo leer el operador activo guardado:', error);
    return null;
  }
}

function writeStoredOperatorId(operatorId: number | null): void {
  try {
    window.sessionStorage.removeItem(OPERATOR_STORAGE_KEY);
    if (operatorId === null) {
      window.localStorage.removeItem(OPERATOR_SHIFT_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        OPERATOR_SHIFT_STORAGE_KEY,
        JSON.stringify({
          operatorId,
          businessDate: getTodayBusinessDateKey(),
        })
      );
    }
  } catch (error) {
    console.warn('No se pudo guardar el operador activo del turno:', error);
  }
}

const RailGreetingClock = memo(function RailGreetingClock({
  locale,
  timeZone,
}: {
  locale: string;
  timeZone: string;
}) {
  const [clockTick, setClockTick] = useState(() => Date.now());

  // Keep sidebar greeting and date accurate across long shifts and past midnight
  useEffect(() => {
    const refreshClock = () => setClockTick(Date.now());
    const timer = window.setInterval(refreshClock, 60_000);
    window.addEventListener('focus', refreshClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshClock);
    };
  }, []);

  const todayDisplayDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat(locale, {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone,
      }).format(new Date(clockTick));
    } catch {
      return '';
    }
  }, [locale, timeZone, clockTick]);

  const timeOfDayGreeting = useMemo(() => {
    try {
      const hourStr = new Intl.DateTimeFormat('en-US', {
        hour: 'numeric',
        hour12: false,
        timeZone,
      }).format(new Date(clockTick));
      const hour = Number.parseInt(hourStr, 10);
      if (hour >= 5 && hour < 12) return 'Buenos días';
      if (hour >= 12 && hour < 20) return 'Buenas tardes';
      return 'Buenas noches';
    } catch {
      return 'Bienvenido';
    }
  }, [timeZone, clockTick]);

  return (
    <div className="rail-greeting-meta">
      <span className="rail-greeting">{timeOfDayGreeting}</span>
      {todayDisplayDate && (
        <span className="rail-date">{todayDisplayDate}</span>
      )}
    </div>
  );
});

export function App() {
  const {
    config: storeConfig,
    setStoreConfig,
    setReturnableTypes,
  } = useAppConfig();
  const { toastSuccess, toastInfo } = useToast();
  const [activeTab, setActiveTab] = useState<ActiveTab>('counter');
  const [connection, setConnection] = useState<ConnectionState>({
    status: 'loading',
  });
  const [products, setProducts] = useState<Product[]>([]);
  const [recentSales, setRecentSales] = useState<RecentSalesResponse | null>(
    null
  );
  const [operators, setOperators] = useState<Operator[]>([]);
  const [activeOperator, setActiveOperator] = useState<Operator | null>(null);
  const [fiadoCustomers, setFiadoCustomers] = useState<FiadoCustomer[]>([]);

  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinModalReason, setPinModalReason] = useState<string | null>(null);
  const [operatorMenuOpen, setOperatorMenuOpen] = useState(false);
  const [confirmLogoutOpen, setConfirmLogoutOpen] = useState(false);
  const [counterCartCount, setCounterCartCount] = useState(0);
  const [inventoryDraftCount, setInventoryDraftCount] = useState(0);
  const [calendarAlertCount, setCalendarAlertCount] = useState(0);
  const [keepInventoryMounted, setKeepInventoryMounted] = useState(false);
  const [visualComfort, setVisualComfort] = useState<VisualComfortMode>(() =>
    readStoredVisualComfort()
  );
  const operatorMenuRef = useRef<HTMLDivElement | null>(null);

  // Cross-tab workflow handoff intents
  const [pendingCounterFiadoCustomerId, setPendingCounterFiadoCustomerId] =
    useState<number | null>(null);
  const [pendingInventoryDraft, setPendingInventoryDraft] =
    useState<PendingInventoryDraft | null>(null);
  const [pendingCatalogDraft, setPendingCatalogDraft] = useState<{
    id: number;
    barcode?: string;
    name?: string;
    supplierName?: string;
    returnTo?: 'counter' | 'inventory';
  } | null>(null);
  const [catalogReturnTab, setCatalogReturnTab] = useState<
    'counter' | 'inventory' | null
  >(null);
  const [pendingCatalogFocusQuery, setPendingCatalogFocusQuery] = useState<{
    id: number;
    query: string;
  } | null>(null);
  const handoffSeqRef = useRef(1);

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const [storeBgEnabled, setStoreBgEnabled] = useState<boolean>(() =>
    readStoredStoreBgEnabled()
  );
  const [storeBgStatus, setStoreBgStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'missing'
  >('idle');
  const [logoImgFailed, setLogoImgFailed] = useState(false);

  const topbarRef = useRef<HTMLElement | null>(null);
  const railNavRef = useRef<HTMLElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const lastTopbarHeightRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const productsControllerRef = useRef<AbortController | null>(null);
  const salesControllerRef = useRef<AbortController | null>(null);
  const customersControllerRef = useRef<AbortController | null>(null);
  const operatorsControllerRef = useRef<AbortController | null>(null);
  const healthControllerRef = useRef<AbortController | null>(null);

  const loadIdRef = useRef(0);
  const productsSeqRef = useRef(0);
  const salesSeqRef = useRef(0);
  const customersSeqRef = useRef(0);
  const operatorsSeqRef = useRef(0);
  const lastHealthPingRef = useRef(0);
  const connectionStatusRef = useRef<ConnectionState['status']>('loading');
  const activeOperatorRef = useRef<Operator | null>(null);

  useEffect(() => {
    connectionStatusRef.current = connection.status;
  }, [connection.status]);

  useEffect(() => {
    activeOperatorRef.current = activeOperator;
  }, [activeOperator]);

  const loadWorkspaceData = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const currentLoadId = loadIdRef.current + 1;
    loadIdRef.current = currentLoadId;

    setIsLoadingData(true);
    setDataError(null);

    try {
      let bootstrapPayload: Awaited<ReturnType<typeof fetchBootstrap>> | null =
        null;
      try {
        bootstrapPayload = await fetchBootstrap(controller.signal);
      } catch (bootstrapError) {
        if (
          controller.signal.aborted ||
          loadIdRef.current !== currentLoadId
        ) {
          return;
        }
        if (
          bootstrapError instanceof ApiError &&
          (bootstrapError.status === 404 || bootstrapError.status === 405)
        ) {
          // Older backend without /api/bootstrap: fall back gracefully.
          bootstrapPayload = null;
        } else if (bootstrapError instanceof ApiError) {
          setConnection({
            status: 'error',
            title: 'No se pudo conectar con la base de datos local',
            detail: bootstrapError.message,
          });
          setIsLoadingData(false);
          return;
        } else {
          throw bootstrapError;
        }
      }

      if (loadIdRef.current !== currentLoadId) {
        return;
      }

      let loadedConfig: typeof storeConfig | null = null;
      let loadedProducts: Product[];
      let loadedRecentSales: RecentSalesResponse;
      let loadedOperators: Operator[];
      let loadedCustomers: FiadoCustomer[];

      if (bootstrapPayload) {
        setConnection({
          status: 'connected',
          data: {
            status: 'ok',
            timestamp: bootstrapPayload.timestamp,
            database: bootstrapPayload.database,
          },
        });
        loadedConfig = bootstrapPayload.config;
        loadedProducts = bootstrapPayload.products;
        loadedRecentSales = bootstrapPayload.recentSales;
        loadedOperators = bootstrapPayload.operators;
        loadedCustomers = bootstrapPayload.fiadoCustomers;
        setCalendarAlertCount(
          bootstrapPayload.calendarAlert?.totalAttentionCount ?? 0
        );
      } else {
        const healthResult = await fetchHealth(controller.signal);
        if (loadIdRef.current !== currentLoadId) {
          return;
        }

        if (!healthResult.ok) {
          setConnection({
            status: 'error',
            title: healthResult.title,
            detail: healthResult.detail,
          });
          setIsLoadingData(false);
          return;
        }

        setConnection({ status: 'connected', data: healthResult.data });

        [
          loadedConfig,
          loadedProducts,
          loadedRecentSales,
          loadedOperators,
          loadedCustomers,
        ] = await Promise.all([
          fetchStoreConfig(controller.signal).catch((configError) => {
            if (configError instanceof ApiError && configError.status === 404) {
              console.warn(
                'El servidor local aún no expone /api/config; usando configuración base hasta reiniciar el servicio.'
              );
              return null;
            }
            throw configError;
          }),
          fetchProducts({ includeInactive: true, signal: controller.signal }),
          fetchRecentSales(20, controller.signal),
          fetchOperators(controller.signal),
          fetchFiadoCustomers({
            includeInactive: true,
            signal: controller.signal,
          }),
        ]);
        fetchCalendarSummary(controller.signal)
          .then((summary) => {
            if (!controller.signal.aborted && loadIdRef.current === currentLoadId) {
              setCalendarAlertCount(summary.totalAttentionCount);
            }
          })
          .catch((summaryError) => {
            if (isAbortError(summaryError)) {
              return;
            }
            console.warn(
              'No se pudo obtener resumen de calendario:',
              summaryError
            );
          });
      }

      if (loadIdRef.current !== currentLoadId) {
        return;
      }

      if (loadedConfig) {
        setStoreConfig(loadedConfig);
      }
      setProducts(loadedProducts);
      setRecentSales(loadedRecentSales);
      setOperators(loadedOperators);
      setFiadoCustomers(loadedCustomers);

      const candidateId =
        activeOperatorRef.current?.id ?? readStoredOperatorId();
      const matched =
        candidateId !== null
          ? loadedOperators.find((op) => op.id === candidateId) ?? null
          : null;
      activeOperatorRef.current = matched;
      setActiveOperator(matched);
      writeStoredOperatorId(matched ? matched.id : null);
    } catch (error) {
      if (controller.signal.aborted || loadIdRef.current !== currentLoadId) {
        return;
      }
      console.error('Error al cargar los datos del almacén:', error);
      setDataError(
        error instanceof Error
          ? error.message
          : 'No se pudieron cargar los datos del almacén.'
      );
    } finally {
      if (!controller.signal.aborted && loadIdRef.current === currentLoadId) {
        setIsLoadingData(false);
      }
    }
  }, [setStoreConfig]);

  const refreshProducts = useCallback(async () => {
    productsControllerRef.current?.abort();
    const controller = new AbortController();
    productsControllerRef.current = controller;

    const seq = productsSeqRef.current + 1;
    productsSeqRef.current = seq;
    try {
      const loadedProducts = await fetchProducts({
        includeInactive: true,
        signal: controller.signal,
      });
      if (productsSeqRef.current === seq) {
        setProducts(loadedProducts);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      throw error;
    }
  }, []);

  const refreshRecentSales = useCallback(async () => {
    salesControllerRef.current?.abort();
    const controller = new AbortController();
    salesControllerRef.current = controller;

    const seq = salesSeqRef.current + 1;
    salesSeqRef.current = seq;
    try {
      const loadedRecentSales = await fetchRecentSales(20, controller.signal);
      if (salesSeqRef.current === seq) {
        setRecentSales(loadedRecentSales);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      throw error;
    }
  }, []);

  const refreshFiadoCustomers = useCallback(async () => {
    customersControllerRef.current?.abort();
    const controller = new AbortController();
    customersControllerRef.current = controller;

    const seq = customersSeqRef.current + 1;
    customersSeqRef.current = seq;
    try {
      const loadedCustomers = await fetchFiadoCustomers({
        includeInactive: true,
        signal: controller.signal,
      });
      if (customersSeqRef.current === seq) {
        setFiadoCustomers(loadedCustomers);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      throw error;
    }
  }, []);

  const refreshOperators = useCallback(async () => {
    operatorsControllerRef.current?.abort();
    const controller = new AbortController();
    operatorsControllerRef.current = controller;

    const seq = operatorsSeqRef.current + 1;
    operatorsSeqRef.current = seq;
    try {
      const loadedOperators = await fetchOperators(controller.signal);
      if (operatorsSeqRef.current !== seq) {
        return;
      }
      setOperators(loadedOperators);

      const current = activeOperatorRef.current;
      if (current) {
        const matched =
          loadedOperators.find((op) => op.id === current.id) ?? null;
        activeOperatorRef.current = matched;
        setActiveOperator(matched);
        writeStoredOperatorId(matched ? matched.id : null);
      }
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      throw error;
    }
  }, []);

  const patchProductInState = useCallback((updatedProduct: Product) => {
    setProducts((prev) => {
      const exists = prev.some((item) => item.id === updatedProduct.id);
      if (!exists) {
        return [...prev, updatedProduct].sort((a, b) =>
          compareEsCl(a.name, b.name)
        );
      }
      return prev.map((item) =>
        item.id === updatedProduct.id ? updatedProduct : item
      );
    });
  }, []);

  const patchProductsBatchInState = useCallback(
    (updatedProducts: Product[]) => {
      if (updatedProducts.length === 0) {
        return;
      }
      const byId = new Map<number, Product>();
      for (const product of updatedProducts) {
        byId.set(product.id, product);
      }
      setProducts((prev) =>
        prev.map((item) => byId.get(item.id) ?? item)
      );
    },
    []
  );

  const handleToggleStoreBg = useCallback((enabled: boolean) => {
    setStoreBgEnabled(enabled);
    writeStoredStoreBgEnabled(enabled);
  }, []);

  const handleSaleVoided = useCallback(
    async (response?: VoidSaleResponse) => {
      if (response?.returnableTypes) {
        setReturnableTypes(response.returnableTypes);
      }
      await Promise.all([
        refreshRecentSales(),
        refreshProducts(),
        refreshFiadoCustomers(),
      ]);
    },
    [
      refreshRecentSales,
      refreshProducts,
      refreshFiadoCustomers,
      setReturnableTypes,
    ]
  );

  const handleCheckoutRecorded = useCallback(
    async (response: CheckoutResponse) => {
      const { sales, customer, updatedProductStocks, returnableTypes } =
        response;
      if (returnableTypes) {
        setReturnableTypes(returnableTypes);
      }
      const tasks: Array<Promise<void>> = [refreshRecentSales()];

      const hasCatalogSales = sales.some((sale) => sale.productId !== null);
      if (hasCatalogSales) {
        if (updatedProductStocks.length > 0) {
          const stockByProductId = new Map<number, number>();
          for (const entry of updatedProductStocks) {
            stockByProductId.set(entry.productId, entry.stockAmount);
          }
          setProducts((prev) =>
            prev.map((item) => {
              const updatedStock = stockByProductId.get(item.id);
              return updatedStock !== undefined
                ? { ...item, stockAmount: updatedStock }
                : item;
            })
          );
        } else {
          tasks.push(refreshProducts());
        }
      }

      const isFiadoCheckout =
        Boolean(customer) ||
        sales.some(
          (sale) =>
            sale.paymentMethod === 'fiado' || (sale.fiadoAmountClp ?? 0) > 0
        );
      if (isFiadoCheckout) {
        if (customer) {
          setFiadoCustomers((prev) => {
            const exists = prev.some((item) => item.id === customer.id);
            const next = exists
              ? prev.map((item) => (item.id === customer.id ? customer : item))
              : [...prev, customer];
            return [...next].sort((a, b) => {
              if (a.active !== b.active) {
                return a.active ? -1 : 1;
              }
              if (a.currentBalanceClp !== b.currentBalanceClp) {
                return b.currentBalanceClp - a.currentBalanceClp;
              }
              return compareEsCl(a.name, b.name);
            });
          });
        } else {
          tasks.push(refreshFiadoCustomers());
        }
      }

      await Promise.all(tasks);
    },
    [
      refreshRecentSales,
      refreshProducts,
      refreshFiadoCustomers,
      setReturnableTypes,
    ]
  );

  const handleRequestOperatorPin = useCallback((reason?: string) => {
    setPinModalReason(reason ?? null);
    setPinModalOpen(true);
  }, []);

  const handleClosePinModal = useCallback(() => {
    setPinModalOpen(false);
    setPinModalReason(null);
  }, []);

  const handleOperatorAuthenticated = useCallback(
    (operator: Operator) => {
      activeOperatorRef.current = operator;
      setActiveOperator(operator);
      writeStoredOperatorId(operator.id);
      setPinModalReason(null);
      toastSuccess(`Turno activado: ${operator.name}`);
    },
    [toastSuccess]
  );

  const handleLockOperator = useCallback(() => {
    activeOperatorRef.current = null;
    setActiveOperator(null);
    writeStoredOperatorId(null);
    setOperatorMenuOpen(false);
    setConfirmLogoutOpen(false);
    toastInfo(
      'Turno bloqueado',
      'Ingrese un PIN de operador para registrar nuevas operaciones.'
    );
  }, [toastInfo]);

  const handleRequestLogout = useCallback(() => {
    setOperatorMenuOpen(false);
    if (counterCartCount > 0 || inventoryDraftCount > 0) {
      setConfirmLogoutOpen(true);
    } else {
      handleLockOperator();
    }
  }, [counterCartCount, inventoryDraftCount, handleLockOperator]);

  const handleToggleVisualComfort = useCallback(() => {
    setVisualComfort((prev) => {
      const next: VisualComfortMode = prev === 'large' ? 'normal' : 'large';
      writeStoredVisualComfort(next);
      return next;
    });
  }, []);

  useEffect(() => {
    if (visualComfort === 'large') {
      document.documentElement.dataset.visualComfort = 'large';
    } else {
      delete document.documentElement.dataset.visualComfort;
    }
  }, [visualComfort]);

  // Close operator popover on outside click or Escape
  useEffect(() => {
    if (!operatorMenuOpen) {
      return;
    }
    const handlePointerDown = (event: MouseEvent) => {
      if (
        operatorMenuRef.current &&
        !operatorMenuRef.current.contains(event.target as Node)
      ) {
        setOperatorMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOperatorMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [operatorMenuOpen]);

  // Sync login/logout cleanly across multiple open browser tabs
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === VISUAL_COMFORT_STORAGE_KEY) {
        setVisualComfort(event.newValue === 'large' ? 'large' : 'normal');
        return;
      }
      if (event.key !== OPERATOR_SHIFT_STORAGE_KEY) {
        return;
      }
      const nextId = readStoredOperatorId();
      if (nextId === null) {
        activeOperatorRef.current = null;
        setActiveOperator(null);
        setOperatorMenuOpen(false);
        return;
      }
      const matched = operators.find((op) => op.id === nextId) ?? null;
      activeOperatorRef.current = matched;
      setActiveOperator(matched);
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [operators]);

  const handleClearPendingFiadoCustomer = useCallback(() => {
    setPendingCounterFiadoCustomerId(null);
  }, []);

  const handleCreateProductFromCounter = useCallback(
    (draft: { barcode?: string; name?: string }) => {
      const id = handoffSeqRef.current++;
      setPendingCatalogDraft({ id, ...draft, returnTo: 'counter' });
      setCatalogReturnTab('counter');
      setActiveTab('catalog');
    },
    []
  );

  const handleCreateProductFromInventory = useCallback(
    (draft: { barcode?: string; name?: string; supplierName?: string }) => {
      const id = handoffSeqRef.current++;
      setKeepInventoryMounted(true);
      setPendingCatalogDraft({ id, ...draft, returnTo: 'inventory' });
      setCatalogReturnTab('inventory');
      setActiveTab('catalog');
    },
    []
  );

  const handleReturnFromCatalog = useCallback(() => {
    setCatalogReturnTab((current) => {
      if (current) {
        setActiveTab(current);
      }
      return null;
    });
  }, []);

  const handleConsumePendingCatalogDraft = useCallback(() => {
    setPendingCatalogDraft(null);
  }, []);

  const handleStartFiadoAtCounter = useCallback((customerId: number) => {
    setPendingCounterFiadoCustomerId(customerId);
    setActiveTab('counter');
  }, []);

  const handlePrepareRestockOrder = useCallback(
    (supplierName: string | null, productIds: number[]) => {
      const id = handoffSeqRef.current++;
      setPendingInventoryDraft({
        id,
        mode: 'order',
        supplierName,
        productIds,
        targetSubTab: 'orders',
      });
      setActiveTab('inventory');
    },
    []
  );

  const handleAdjustProductPriceFromAnalytics = useCallback(
    (productName: string) => {
      const id = handoffSeqRef.current++;
      setPendingCatalogFocusQuery({ id, query: productName });
      setActiveTab('catalog');
    },
    []
  );

  const handleConsumePendingCatalogFocusQuery = useCallback(() => {
    setPendingCatalogFocusQuery(null);
  }, []);

  const handleCalendarAlertChange = useCallback(
    (summary: CalendarAlertSummary) => {
      setCalendarAlertCount(summary.totalAttentionCount);
    },
    []
  );

  const handleOrderProductFromCatalog = useCallback((product: Product) => {
    const id = handoffSeqRef.current++;
    setPendingInventoryDraft({
      id,
      mode: 'batch',
      supplierName: product.supplierName,
      productIds: [product.id],
      targetSubTab: 'invoice',
    });
    setActiveTab('inventory');
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
    return () => {
      controllerRef.current?.abort();
      productsControllerRef.current?.abort();
      salesControllerRef.current?.abort();
      customersControllerRef.current?.abort();
      operatorsControllerRef.current?.abort();
      healthControllerRef.current?.abort();
    };
  }, [loadWorkspaceData]);

  // Only probe/load store-bg.jpg when enabled or when Settings needs availability status.
  useEffect(() => {
    const shouldCheckBg = storeBgEnabled || activeTab === 'reports';
    if (!shouldCheckBg || storeBgStatus !== 'idle') {
      return;
    }

    let active = true;
    setStoreBgStatus('loading');
    const probe = new Image();
    probe.onload = () => {
      if (active) {
        setStoreBgStatus('loaded');
      }
    };
    probe.onerror = () => {
      if (active) {
        setStoreBgStatus('missing');
      }
    };
    probe.src = STORE_BG_URL;
    return () => {
      active = false;
    };
  }, [storeBgEnabled, activeTab, storeBgStatus]);

  useEffect(() => {
    let mounted = true;
    const checkHealthOnFocus = () => {
      const now = Date.now();
      if (now - lastHealthPingRef.current < 5000) {
        return;
      }
      lastHealthPingRef.current = now;

      healthControllerRef.current?.abort();
      const controller = new AbortController();
      healthControllerRef.current = controller;

      fetchHealth(controller.signal)
        .then((result) => {
          if (!mounted || controller.signal.aborted) {
            return;
          }
          if (!result.ok) {
            setConnection({
              status: 'error',
              title: result.title,
              detail: result.detail,
            });
            return;
          }
          const wasOffline = connectionStatusRef.current === 'error';
          setConnection({ status: 'connected', data: result.data });
          if (wasOffline) {
            void loadWorkspaceData();
          }
        })
        .catch((error) => {
          if (controller.signal.aborted || isAbortError(error)) {
            return;
          }
          console.error('Error al verificar conexión al enfocar ventana:', error);
        });
    };

    window.addEventListener('focus', checkHealthOnFocus);
    window.addEventListener('online', checkHealthOnFocus);
    return () => {
      mounted = false;
      healthControllerRef.current?.abort();
      window.removeEventListener('focus', checkHealthOnFocus);
      window.removeEventListener('online', checkHealthOnFocus);
    };
  }, [loadWorkspaceData]);

  // Keep InventoryView mounted once visited while an invoice draft has unsaved lines
  // or while the operator stepped into Catálogo to register a missing product from Recibir factura.
  useEffect(() => {
    if (
      (activeTab === 'inventory' && inventoryDraftCount > 0) ||
      (activeTab === 'catalog' && catalogReturnTab === 'inventory')
    ) {
      setKeepInventoryMounted(true);
    } else if (activeTab !== 'inventory' && inventoryDraftCount === 0) {
      setKeepInventoryMounted(false);
    }
  }, [activeTab, inventoryDraftCount, catalogReturnTab]);

  useEffect(() => {
    if (activeTab !== 'catalog' && catalogReturnTab !== null) {
      setCatalogReturnTab(null);
    }
  }, [activeTab, catalogReturnTab]);

  // Warn before closing/reloading browser tab if there is an active sale or invoice draft
  useEffect(() => {
    if (counterCartCount === 0 && inventoryDraftCount === 0) {
      return;
    }
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [counterCartCount, inventoryDraftCount]);

  useEffect(() => {
    const headerEl = topbarRef.current;
    if (!headerEl) {
      return;
    }

    const syncTopbarHeight = () => {
      const isDesktopSidebar = window.innerWidth >= 1024;
      const height = isDesktopSidebar
        ? 0
        : Math.ceil(headerEl.getBoundingClientRect().height);
      if (height !== lastTopbarHeightRef.current) {
        lastTopbarHeightRef.current = height;
        document.documentElement.style.setProperty(
          '--topbar-height',
          `${height}px`
        );
      }
    };

    syncTopbarHeight();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(syncTopbarHeight);
      observer.observe(headerEl);
      window.addEventListener('resize', syncTopbarHeight);
      return () => {
        observer.disconnect();
        window.removeEventListener('resize', syncTopbarHeight);
      };
    }

    window.addEventListener('resize', syncTopbarHeight);
    return () => window.removeEventListener('resize', syncTopbarHeight);
  }, []);

  const showStoreBg = storeBgEnabled && storeBgStatus === 'loaded';
  const storeLogoUrl = storeConfig.store.logoUrl;

  useEffect(() => {
    setLogoImgFailed(false);
  }, [storeLogoUrl]);

  const showCustomLogo = Boolean(storeLogoUrl) && !logoImgFailed;
  const showBrandText = !showCustomLogo || storeConfig.store.logoShowTitle;

  useGSAP(
    () => {
      if (prefersReducedMotion()) {
        return;
      }
      gsap.from('.rail-brand, .rail-nav-btn', {
        opacity: 0,
        x: -10,
        duration: 0.32,
        stagger: 0.035,
        ease: 'power3.out',
        clearProps: 'transform,opacity',
      });
    },
    { scope: shellRef }
  );

  const lowStockAttentionCount = useMemo(() => {
    let count = 0;
    for (const product of products) {
      if (!product.active) {
        continue;
      }
      if (
        getStockStatus(
          product.stockAmount,
          product.pricingMode,
          product.minStockAmount
        ) !== 'ok'
      ) {
        count += 1;
      }
    }
    return count;
  }, [products, storeConfig.thresholds.lowStockUnit, storeConfig.thresholds.lowStockGrams]);

  const fiadoOverLimitCount = useMemo(() => {
    let count = 0;
    for (const customer of fiadoCustomers) {
      if (customer.active && customer.overCreditLimit) {
        count += 1;
      }
    }
    return count;
  }, [fiadoCustomers]);

  useSlidingIndicator(
    railNavRef,
    '.rail-nav-btn--active',
    [activeTab]
  );

  const activeOperatorInitial = activeOperator
    ? activeOperator.name.trim().charAt(0).toUpperCase() || 'O'
    : '';

  return (
    <div
      ref={shellRef}
      className={`app-shell ${showStoreBg ? 'app-shell--photo-bg' : ''}`}
    >
      {showStoreBg && (
        <div className="store-bg-layer" aria-hidden="true">
          <div
            className="store-bg-photo"
            style={{ backgroundImage: `url("${STORE_BG_URL}")` }}
          />
          <div className="store-bg-veil" />
        </div>
      )}

      <aside ref={topbarRef} className="nav-rail" aria-label="Menú principal">
        <button
          type="button"
          className="rail-brand"
          onClick={() => setActiveTab('counter')}
          aria-label="Almacén Don Pepe — Ir al Mostrador"
          title="Ir al Mostrador"
        >
          <span className="rail-logo-halo">
            {showCustomLogo && storeLogoUrl ? (
              <img
                src={storeLogoUrl}
                alt={storeConfig.store.name}
                className={`rail-logo-img rail-logo-img--${storeConfig.store.logoSize}`}
                decoding="async"
                onError={() => setLogoImgFailed(true)}
              />
            ) : (
              <BrandMarkIcon size={54} />
            )}
          </span>
          {showBrandText && (
            <h1 className="rail-brand-title">{storeConfig.store.name}</h1>
          )}
          <RailGreetingClock
            locale={storeConfig.store.locale || 'es-CL'}
            timeZone={storeConfig.store.timeZone || 'America/Santiago'}
          />
        </button>

        <nav ref={railNavRef} className="rail-nav" aria-label="Navegación principal">
          <span className="sliding-indicator" aria-hidden="true" />

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'counter' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'counter' ? 'page' : undefined}
            onClick={() => setActiveTab('counter')}
          >
            <ScaleIcon size={19} />
            <span className="rail-nav-label">Mostrador</span>
            {counterCartCount > 0 && (
              <span
                className="rail-nav-badge rail-nav-badge--cart"
                title={`${counterCartCount} ${
                  counterCartCount === 1
                    ? 'ítem pendiente en la cuenta'
                    : 'ítems pendientes en la cuenta'
                }`}
              >
                {counterCartCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'fiado' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'fiado' ? 'page' : undefined}
            onMouseEnter={() => prefetchTabModule('fiado')}
            onFocus={() => prefetchTabModule('fiado')}
            onClick={() => setActiveTab('fiado')}
          >
            <BookUserIcon size={19} />
            <span className="rail-nav-label">Libreta Fiado</span>
            {fiadoOverLimitCount > 0 && (
              <span
                className="rail-nav-badge rail-nav-badge--warn"
                title={`${fiadoOverLimitCount} ${
                  fiadoOverLimitCount === 1
                    ? 'vecino sobre tope referencial'
                    : 'vecinos sobre tope referencial'
                }`}
              >
                {fiadoOverLimitCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'catalog' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'catalog' ? 'page' : undefined}
            onMouseEnter={() => prefetchTabModule('catalog')}
            onFocus={() => prefetchTabModule('catalog')}
            onClick={() => setActiveTab('catalog')}
          >
            <TagIcon size={19} />
            <span className="rail-nav-label">Catálogo</span>
          </button>

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'inventory' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'inventory' ? 'page' : undefined}
            onMouseEnter={() => prefetchTabModule('inventory')}
            onFocus={() => prefetchTabModule('inventory')}
            onClick={() => setActiveTab('inventory')}
          >
            <BoxIcon size={19} />
            <span className="rail-nav-label">Bodega y Prov.</span>
            {lowStockAttentionCount > 0 && (
              <span
                className="rail-nav-badge rail-nav-badge--warn"
                title={`${lowStockAttentionCount} ${
                  lowStockAttentionCount === 1
                    ? 'producto requiere reposición'
                    : 'productos requieren reposición'
                }`}
              >
                {lowStockAttentionCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'calendar' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'calendar' ? 'page' : undefined}
            onMouseEnter={() => prefetchTabModule('calendar')}
            onFocus={() => prefetchTabModule('calendar')}
            onClick={() => setActiveTab('calendar')}
          >
            <CalendarIcon size={19} />
            <span className="rail-nav-label">Calendario</span>
            {calendarAlertCount > 0 && (
              <span
                className="rail-nav-badge rail-nav-badge--warn"
                title={`${calendarAlertCount} ${
                  calendarAlertCount === 1
                    ? 'evento pendiente hoy o atrasado'
                    : 'eventos pendientes hoy o atrasados'
                }`}
              >
                {calendarAlertCount}
              </span>
            )}
          </button>

          <button
            type="button"
            className={`rail-nav-btn ${
              activeTab === 'reports' ? 'rail-nav-btn--active' : ''
            }`}
            aria-current={activeTab === 'reports' ? 'page' : undefined}
            onMouseEnter={() => prefetchTabModule('reports')}
            onFocus={() => prefetchTabModule('reports')}
            onClick={() => setActiveTab('reports')}
          >
            <ChartBarIcon size={19} />
            <span className="rail-nav-label">Caja y Negocio</span>
          </button>
        </nav>

        <div className="rail-footer">
          <span
            className={`rail-status-pill connection-indicator--${connection.status}`}
            aria-live="polite"
            title={
              connection.status === 'connected'
                ? `Base de datos local conectada (${connection.data.database.journalMode.toUpperCase()})`
                : connection.status === 'error'
                  ? connection.detail
                  : 'Verificando conexión local…'
            }
          >
            <span className="rail-status-dot" aria-hidden="true" />
            {connection.status === 'error'
              ? 'Sin conexión local'
              : connection.status === 'loading'
                ? 'Conectando…'
                : 'Base local lista'}
          </span>

          <div className="rail-operator-wrap" ref={operatorMenuRef}>
            {activeOperator ? (
              <>
                <button
                  type="button"
                  className="rail-operator-trigger"
                  aria-expanded={operatorMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setOperatorMenuOpen((prev) => !prev)}
                  title={`Turno activo: ${activeOperator.name}`}
                >
                  <span className="rail-operator-avatar" aria-hidden="true">
                    {activeOperatorInitial}
                  </span>
                  <span className="rail-operator-info">
                    <span className="rail-operator-name">
                      {activeOperator.name}
                    </span>
                    <span className="rail-operator-role">Turno activo</span>
                  </span>
                  <ChevronDownIcon size={15} />
                </button>

                {operatorMenuOpen && (
                  <div
                    className="rail-operator-popover"
                    role="menu"
                    aria-label="Opciones de turno y pantalla"
                  >
                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={visualComfort === 'large'}
                      className={`action-menu-item operator-menu-item ${
                        visualComfort === 'large'
                          ? 'operator-menu-item--active'
                          : ''
                      }`}
                      onClick={handleToggleVisualComfort}
                    >
                      <span>Letra grande</span>
                      <span className="pill pill--gold">
                        {visualComfort === 'large' ? 'Activa' : 'Normal'}
                      </span>
                    </button>

                    {operators.length > 1 && (
                      <button
                        type="button"
                        role="menuitem"
                        className="action-menu-item"
                        onClick={() => {
                          setOperatorMenuOpen(false);
                          handleRequestOperatorPin();
                        }}
                      >
                        <UserSwitchIcon size={15} />
                        <span>Cambiar persona</span>
                      </button>
                    )}

                    <button
                      type="button"
                      role="menuitem"
                      className="action-menu-item action-menu-item--danger"
                      onClick={handleRequestLogout}
                    >
                      <LockIcon size={15} />
                      <span>Cerrar turno</span>
                    </button>
                  </div>
                )}
              </>
            ) : (
              <div className="rail-lock-row">
                <button
                  type="button"
                  className={`rail-aa-btn ${
                    visualComfort === 'large' ? 'rail-aa-btn--active' : ''
                  }`}
                  aria-pressed={visualComfort === 'large'}
                  onClick={handleToggleVisualComfort}
                  title="Agrandar texto y botones para leer más fácil"
                >
                  Aa
                </button>
                <button
                  type="button"
                  className="btn btn--warning rail-login-btn"
                  onClick={() => handleRequestOperatorPin()}
                  disabled={connection.status !== 'connected'}
                >
                  <LockIcon size={14} />
                  <span>Iniciar turno</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </aside>

      <div className="app-stage">
      <main className="main-content">
        {connection.status === 'error' && (
          <section className="offline-banner" role="alert">
            <div>
              <h2 className="offline-title">{connection.title}</h2>
              <p className="offline-detail">{connection.detail}</p>
            </div>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void loadWorkspaceData()}
            >
              Reintentar conexión
            </button>
          </section>
        )}

        {dataError && (
          <div className="alert alert--error alert--action" role="alert">
            <span>{dataError}</span>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadWorkspaceData()}
            >
              Reintentar
            </button>
          </div>
        )}

        {/* Keep CounterView mounted so switching tabs never loses an in-progress customer basket */}
        <div
          className={activeTab === 'counter' ? undefined : 'tab-pane--hidden'}
          aria-hidden={activeTab !== 'counter' || undefined}
        >
          <CounterView
            products={products}
            recentSales={recentSales}
            fiadoCustomers={fiadoCustomers}
            activeOperator={activeOperator}
            isLoadingData={isLoadingData}
            isActiveTab={activeTab === 'counter'}
            pendingFiadoCustomerId={pendingCounterFiadoCustomerId}
            onClearPendingFiadoCustomer={handleClearPendingFiadoCustomer}
            onCartCountChange={setCounterCartCount}
            onRequestOperatorPin={handleRequestOperatorPin}
            onNavigateTab={setActiveTab}
            onCreateProductFromCounter={handleCreateProductFromCounter}
            onProductUpdated={patchProductInState}
            onProductsBatchUpdated={patchProductsBatchInState}
            onProductsChanged={refreshProducts}
            onSaleVoided={handleSaleVoided}
            onCheckoutRecorded={handleCheckoutRecorded}
          />
        </div>

        {(activeTab === 'inventory' || keepInventoryMounted) && (
          <div
            className={activeTab === 'inventory' ? undefined : 'tab-pane--hidden'}
            aria-hidden={activeTab !== 'inventory' || undefined}
          >
            <Suspense
              fallback={
                <section
                  className="sheet tab-loading-fallback"
                  aria-busy="true"
                >
                  Cargando sección…
                </section>
              }
            >
              <InventoryView
                products={products}
                isLoadingProducts={isLoadingData}
                activeOperator={activeOperator}
                isActiveTab={activeTab === 'inventory'}
                pendingDraft={pendingInventoryDraft}
                onConsumePendingDraft={() => setPendingInventoryDraft(null)}
                onDraftCountChange={setInventoryDraftCount}
                onRequestOperatorPin={handleRequestOperatorPin}
                onProductUpdated={patchProductInState}
                onProductsBatchUpdated={patchProductsBatchInState}
                onProductsChanged={refreshProducts}
                onCreateProductFromInventory={handleCreateProductFromInventory}
                onNavigateTab={setActiveTab}
              />
            </Suspense>
          </div>
        )}

        {activeTab !== 'counter' && activeTab !== 'inventory' && (
          <Suspense
            fallback={
              <section
                className="sheet tab-loading-fallback"
                aria-busy="true"
              >
                Cargando sección…
              </section>
            }
          >
            {activeTab === 'fiado' ? (
              <FiadoView
                customers={fiadoCustomers}
                isLoading={isLoadingData}
                activeOperator={activeOperator}
                onStartFiadoCounter={handleStartFiadoAtCounter}
                onRequestOperatorPin={handleRequestOperatorPin}
                onCustomersChanged={refreshFiadoCustomers}
              />
            ) : activeTab === 'catalog' ? (
              <CatalogView
                products={products}
                isLoading={isLoadingData}
                activeOperator={activeOperator}
                pendingNewProductDraft={pendingCatalogDraft}
                onConsumePendingNewProductDraft={handleConsumePendingCatalogDraft}
                returnToTab={catalogReturnTab}
                onReturnToOriginTab={handleReturnFromCatalog}
                pendingFocusProductQuery={pendingCatalogFocusQuery}
                onConsumePendingFocusProductQuery={
                  handleConsumePendingCatalogFocusQuery
                }
                onOrderProduct={handleOrderProductFromCatalog}
                onProductUpdated={patchProductInState}
                onProductsBatchUpdated={patchProductsBatchInState}
                onRequestOperatorPin={handleRequestOperatorPin}
                onProductsChanged={refreshProducts}
              />
            ) : activeTab === 'calendar' ? (
              <CalendarView
                products={products}
                fiadoCustomers={fiadoCustomers}
                activeOperator={activeOperator}
                onRequestOperatorPin={handleRequestOperatorPin}
                onNavigateTab={setActiveTab}
                onAlertSummaryChange={handleCalendarAlertChange}
              />
            ) : (
              <ReportsView
                products={products}
                operators={operators}
                activeOperator={activeOperator}
                onNavigateTab={setActiveTab}
                onPrepareRestockOrder={handlePrepareRestockOrder}
                onAdjustProductPrice={handleAdjustProductPriceFromAnalytics}
                onRequestOperatorPin={handleRequestOperatorPin}
                onOperatorsChanged={refreshOperators}
                storeBgEnabled={storeBgEnabled}
                storeBgAvailable={storeBgStatus === 'loaded'}
                onToggleStoreBg={handleToggleStoreBg}
              />
            )}
          </Suspense>
        )}
      </main>
      </div>

      <ConfirmModal
        open={confirmLogoutOpen}
        title="¿Cerrar turno ahora?"
        message={`Tiene ${
          counterCartCount > 0 && inventoryDraftCount > 0
            ? `${counterCartCount} ${counterCartCount === 1 ? 'producto' : 'productos'} en el mostrador y ${inventoryDraftCount} en borrador de factura`
            : counterCartCount > 0
              ? `${counterCartCount} ${counterCartCount === 1 ? 'producto pendiente' : 'productos pendientes'} en la cuenta del mostrador`
              : `${inventoryDraftCount} ${inventoryDraftCount === 1 ? 'línea' : 'líneas'} sin guardar en Nueva factura`
        }. Su borrador no se perderá, pero tendrá que ingresar su PIN para guardar o cobrar.`}
        confirmLabel="Sí, cerrar turno"
        tone="warning"
        onConfirm={handleLockOperator}
        onCancel={() => setConfirmLogoutOpen(false)}
      />

      <OperatorPinModal
        open={pinModalOpen}
        operators={operators}
        currentOperator={activeOperator}
        reason={pinModalReason}
        onAuthenticated={handleOperatorAuthenticated}
        onClose={handleClosePinModal}
      />
    </div>
  );
}
