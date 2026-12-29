import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ApiError, isAbortError } from './api/client';
import { fetchStoreConfig } from './api/config';
import { fetchFiadoCustomers } from './api/fiado';
import { fetchHealth, type HealthData } from './api/health';
import { fetchOperators } from './api/operators';
import { fetchProducts } from './api/products';
import { fetchRecentSales } from './api/sales';
import { CounterView } from './components/CounterView';
import {
  BookUserIcon,
  BoxIcon,
  BrandMarkIcon,
  ChartBarIcon,
  LockIcon,
  ScaleIcon,
  TagIcon,
  UserSwitchIcon,
} from './components/Icons';
import { OperatorPinModal } from './components/OperatorPinModal';
import { useToast } from './components/ToastContext';
import { useAppConfig } from './context/AppConfigContext';
import type {
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  Product,
  RecentSalesResponse,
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

const CatalogView = lazy(loadCatalogView);
const InventoryView = lazy(loadInventoryView);
const FiadoView = lazy(loadFiadoView);
const ReportsView = lazy(loadReportsView);

export type ActiveTab = 'counter' | 'inventory' | 'fiado' | 'catalog' | 'reports';

export type PendingInventoryDraft = {
  id: number;
  mode: 'batch';
  supplierName: string | null;
  productIds: number[];
};

type ConnectionState =
  | { status: 'loading' }
  | { status: 'connected'; data: HealthData }
  | { status: 'error'; title: string; detail: string };

const OPERATOR_STORAGE_KEY = 'almacen_don_pepe_active_operator_id';
const STORE_BG_STORAGE_KEY = 'almacen_don_pepe_store_bg_enabled';
const STORE_BG_URL = '/store-bg.jpg';

function prefetchTabModule(tab: ActiveTab): void {
  const loader =
    tab === 'catalog'
      ? loadCatalogView
      : tab === 'inventory'
        ? loadInventoryView
        : tab === 'fiado'
          ? loadFiadoView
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

function readStoredOperatorId(): number | null {
  try {
    const raw = window.sessionStorage.getItem(OPERATOR_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = Number.parseInt(raw, 10);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null;
  } catch (error) {
    console.warn('No se pudo leer el operador activo desde sessionStorage:', error);
    return null;
  }
}

function writeStoredOperatorId(operatorId: number | null): void {
  try {
    if (operatorId === null) {
      window.sessionStorage.removeItem(OPERATOR_STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(OPERATOR_STORAGE_KEY, String(operatorId));
    }
  } catch (error) {
    console.warn('No se pudo guardar el operador activo en sessionStorage:', error);
  }
}

export function App() {
  const { config: storeConfig, setStoreConfig } = useAppConfig();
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
  const [counterCartCount, setCounterCartCount] = useState(0);

  // Cross-tab workflow handoff intents
  const [pendingCounterFiadoCustomerId, setPendingCounterFiadoCustomerId] =
    useState<number | null>(null);
  const [pendingInventoryDraft, setPendingInventoryDraft] =
    useState<PendingInventoryDraft | null>(null);
  const handoffSeqRef = useRef(1);

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const [storeBgEnabled, setStoreBgEnabled] = useState<boolean>(() =>
    readStoredStoreBgEnabled()
  );
  const [storeBgStatus, setStoreBgStatus] = useState<
    'idle' | 'loading' | 'loaded' | 'missing'
  >('idle');

  const topbarRef = useRef<HTMLElement | null>(null);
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

      const [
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
        return prev;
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

  const handleCheckoutRecorded = useCallback(
    async (response: CheckoutResponse) => {
      const { sales, customer, updatedProductStocks } = response;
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

      const isFiadoCheckout = sales.some(
        (sale) => sale.paymentMethod === 'fiado'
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
    [refreshRecentSales, refreshProducts, refreshFiadoCustomers]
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
    toastInfo(
      'Turno bloqueado',
      'Ingrese un PIN de operador para registrar nuevas operaciones.'
    );
  }, [toastInfo]);

  const handleStartFiadoAtCounter = useCallback((customerId: number) => {
    setPendingCounterFiadoCustomerId(customerId);
    setActiveTab('counter');
  }, []);

  const handlePrepareRestockOrder = useCallback(
    (supplierName: string | null, productIds: number[]) => {
      const id = handoffSeqRef.current++;
      setPendingInventoryDraft({
        id,
        mode: 'batch',
        supplierName,
        productIds,
      });
      setActiveTab('inventory');
    },
    []
  );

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

  useEffect(() => {
    const headerEl = topbarRef.current;
    if (!headerEl) {
      return;
    }

    const syncTopbarHeight = () => {
      const height = Math.ceil(headerEl.getBoundingClientRect().height);
      if (height > 0) {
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
      return () => observer.disconnect();
    }

    window.addEventListener('resize', syncTopbarHeight);
    return () => window.removeEventListener('resize', syncTopbarHeight);
  }, []);

  const showStoreBg = storeBgEnabled && storeBgStatus === 'loaded';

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

  const activeOperatorInitial = activeOperator
    ? activeOperator.name.trim().charAt(0).toUpperCase() || 'O'
    : '';

  return (
    <div className={`app-shell ${showStoreBg ? 'app-shell--photo-bg' : ''}`}>
      {showStoreBg && (
        <div className="store-bg-layer" aria-hidden="true">
          <div
            className="store-bg-photo"
            style={{ backgroundImage: `url("${STORE_BG_URL}")` }}
          />
          <div className="store-bg-veil" />
        </div>
      )}
      <header ref={topbarRef} className="topbar">
        <div className="topbar-inner">
          <div className="topbar-top-row">
            <div className="brand">
              <span className="brand-mark" aria-hidden="true">
                <BrandMarkIcon size={40} />
              </span>
              <div className="brand-text">
                <h1 className="brand-title">{storeConfig.store.name}</h1>
                <span className="brand-subtitle">
                  {storeConfig.store.subtitle}
                </span>
              </div>
            </div>

            <div className="topbar-right">
              <span
                className={`connection-indicator connection-indicator--${connection.status}`}
                aria-live="polite"
                title={
                  connection.status === 'connected'
                    ? `Base de datos local conectada (${connection.data.database.journalMode.toUpperCase()})`
                    : connection.status === 'error'
                      ? connection.detail
                      : 'Verificando conexión local…'
                }
              >
                <span className="connection-dot" aria-hidden="true" />
                {connection.status === 'loading'
                  ? 'Conectando…'
                  : connection.status === 'connected'
                    ? 'En línea'
                    : 'Sin conexión'}
              </span>

              <div className="operator-bar" aria-live="polite">
                {activeOperator ? (
                  <>
                    <span
                      className="operator-pill"
                      title={`Operador en turno: ${activeOperator.name}`}
                    >
                      <span className="operator-avatar" aria-hidden="true">
                        {activeOperatorInitial}
                      </span>
                      <span className="operator-pill-label">Turno:</span>
                      <strong className="operator-pill-name">
                        {activeOperator.name}
                      </strong>
                    </span>
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => handleRequestOperatorPin()}
                      title="Cambiar de operador"
                    >
                      <UserSwitchIcon size={15} />
                      <span>Cambiar</span>
                    </button>
                    <span
                      className="operator-bar-divider"
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={handleLockOperator}
                      title="Cerrar turno actual"
                    >
                      <LockIcon size={15} />
                      <span>Bloquear</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="btn btn--warning btn--sm"
                    onClick={() => handleRequestOperatorPin()}
                    disabled={connection.status !== 'connected'}
                  >
                    <LockIcon size={15} />
                    <span>Sin turno · Ingresar PIN</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Navegación principal">
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'counter' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'counter' ? 'page' : undefined}
              onClick={() => setActiveTab('counter')}
            >
              <ScaleIcon size={16} />
              <span>Mostrador rápido</span>
              {counterCartCount > 0 && (
                <span
                  className="nav-tab-badge nav-tab-badge--cart"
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
              className={`nav-tab ${
                activeTab === 'catalog' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'catalog' ? 'page' : undefined}
              onMouseEnter={() => prefetchTabModule('catalog')}
              onFocus={() => prefetchTabModule('catalog')}
              onClick={() => setActiveTab('catalog')}
            >
              <TagIcon size={16} />
              <span>Catálogo</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'fiado' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'fiado' ? 'page' : undefined}
              onMouseEnter={() => prefetchTabModule('fiado')}
              onFocus={() => prefetchTabModule('fiado')}
              onClick={() => setActiveTab('fiado')}
            >
              <BookUserIcon size={16} />
              <span>Fiado vecinos</span>
              {fiadoOverLimitCount > 0 && (
                <span
                  className="nav-tab-badge nav-tab-badge--warn"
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
              className={`nav-tab ${
                activeTab === 'inventory' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'inventory' ? 'page' : undefined}
              onMouseEnter={() => prefetchTabModule('inventory')}
              onFocus={() => prefetchTabModule('inventory')}
              onClick={() => setActiveTab('inventory')}
            >
              <BoxIcon size={16} />
              <span>Inventario</span>
              {lowStockAttentionCount > 0 && (
                <span
                  className="nav-tab-badge nav-tab-badge--warn"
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
              className={`nav-tab ${
                activeTab === 'reports' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'reports' ? 'page' : undefined}
              onMouseEnter={() => prefetchTabModule('reports')}
              onFocus={() => prefetchTabModule('reports')}
              onClick={() => setActiveTab('reports')}
            >
              <ChartBarIcon size={16} />
              <span>Caja y reportes</span>
            </button>
          </nav>
        </div>
      </header>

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
            onClearPendingFiadoCustomer={() =>
              setPendingCounterFiadoCustomerId(null)
            }
            onCartCountChange={setCounterCartCount}
            onRequestOperatorPin={handleRequestOperatorPin}
            onNavigateTab={setActiveTab}
            onCheckoutRecorded={handleCheckoutRecorded}
          />
        </div>

        {activeTab !== 'counter' && (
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
            {activeTab === 'inventory' ? (
              <InventoryView
                products={products}
                isLoadingProducts={isLoadingData}
                activeOperator={activeOperator}
                pendingDraft={pendingInventoryDraft}
                onConsumePendingDraft={() => setPendingInventoryDraft(null)}
                onRequestOperatorPin={handleRequestOperatorPin}
                onProductUpdated={patchProductInState}
                onProductsBatchUpdated={patchProductsBatchInState}
                onProductsChanged={refreshProducts}
                onNavigateTab={setActiveTab}
              />
            ) : activeTab === 'fiado' ? (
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
                onProductUpdated={patchProductInState}
                onRequestOperatorPin={handleRequestOperatorPin}
                onProductsChanged={refreshProducts}
              />
            ) : (
              <ReportsView
                activeOperator={activeOperator}
                onPrepareRestockOrder={handlePrepareRestockOrder}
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
