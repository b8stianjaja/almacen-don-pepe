import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFiadoCustomers } from './api/fiado';
import { fetchHealth, type HealthData } from './api/health';
import { fetchOperators } from './api/operators';
import { fetchProducts } from './api/products';
import { fetchRecentSales } from './api/sales';
import { CatalogView } from './components/CatalogView';
import { CounterView } from './components/CounterView';
import { FiadoView } from './components/FiadoView';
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
import { InventoryView } from './components/InventoryView';
import { OperatorPinModal } from './components/OperatorPinModal';
import { ReportsView } from './components/ReportsView';
import { useToast } from './components/ToastContext';
import type {
  CheckoutResponse,
  FiadoCustomer,
  Operator,
  Product,
  RecentSalesResponse,
} from './types/domain';

export type ActiveTab = 'counter' | 'inventory' | 'fiado' | 'catalog' | 'reports';

type ConnectionState =
  | { status: 'loading' }
  | { status: 'connected'; data: HealthData }
  | { status: 'error'; title: string; detail: string };

const OPERATOR_STORAGE_KEY = 'almacen_don_pepe_active_operator_id';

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

  const [isLoadingData, setIsLoadingData] = useState(true);
  const [dataError, setDataError] = useState<string | null>(null);

  const controllerRef = useRef<AbortController | null>(null);
  const loadIdRef = useRef(0);
  const productsSeqRef = useRef(0);
  const salesSeqRef = useRef(0);
  const customersSeqRef = useRef(0);
  const operatorsSeqRef = useRef(0);
  const lastHealthPingRef = useRef(0);
  const connectionStatusRef = useRef<ConnectionState['status']>('loading');

  useEffect(() => {
    connectionStatusRef.current = connection.status;
  }, [connection.status]);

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
        loadedProducts,
        loadedRecentSales,
        loadedOperators,
        loadedCustomers,
      ] = await Promise.all([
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

      setProducts(loadedProducts);
      setRecentSales(loadedRecentSales);
      setOperators(loadedOperators);
      setFiadoCustomers(loadedCustomers);

      setActiveOperator((prev) => {
        const candidateId = prev?.id ?? readStoredOperatorId();
        if (candidateId === null) {
          return null;
        }
        const matched =
          loadedOperators.find((op) => op.id === candidateId) ?? null;
        writeStoredOperatorId(matched ? matched.id : null);
        return matched;
      });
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
      if (loadIdRef.current === currentLoadId) {
        setIsLoadingData(false);
      }
    }
  }, []);

  const refreshProducts = useCallback(async () => {
    const seq = productsSeqRef.current + 1;
    productsSeqRef.current = seq;
    const loadedProducts = await fetchProducts({ includeInactive: true });
    if (productsSeqRef.current === seq) {
      setProducts(loadedProducts);
    }
  }, []);

  const refreshRecentSales = useCallback(async () => {
    const seq = salesSeqRef.current + 1;
    salesSeqRef.current = seq;
    const loadedRecentSales = await fetchRecentSales(20);
    if (salesSeqRef.current === seq) {
      setRecentSales(loadedRecentSales);
    }
  }, []);

  const refreshFiadoCustomers = useCallback(async () => {
    const seq = customersSeqRef.current + 1;
    customersSeqRef.current = seq;
    const loadedCustomers = await fetchFiadoCustomers({
      includeInactive: true,
    });
    if (customersSeqRef.current === seq) {
      setFiadoCustomers(loadedCustomers);
    }
  }, []);

  const refreshOperators = useCallback(async () => {
    const seq = operatorsSeqRef.current + 1;
    operatorsSeqRef.current = seq;
    const loadedOperators = await fetchOperators();
    if (operatorsSeqRef.current !== seq) {
      return;
    }
    setOperators(loadedOperators);
    setActiveOperator((prev) => {
      if (!prev) {
        return null;
      }
      const matched = loadedOperators.find((op) => op.id === prev.id) ?? null;
      writeStoredOperatorId(matched ? matched.id : null);
      return matched;
    });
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
              return a.name.localeCompare(b.name, 'es-CL', {
                sensitivity: 'base',
              });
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

  const handleOperatorAuthenticated = useCallback(
    (operator: Operator) => {
      setActiveOperator(operator);
      writeStoredOperatorId(operator.id);
      setPinModalReason(null);
      toastSuccess(`Turno activado: ${operator.name}`);
    },
    [toastSuccess]
  );

  const handleLockOperator = useCallback(() => {
    setActiveOperator(null);
    writeStoredOperatorId(null);
    toastInfo(
      'Turno bloqueado',
      'Ingrese un PIN de operador para registrar nuevas operaciones.'
    );
  }, [toastInfo]);

  useEffect(() => {
    void loadWorkspaceData();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadWorkspaceData]);

  useEffect(() => {
    let mounted = true;
    const checkHealthOnFocus = () => {
      const now = Date.now();
      if (now - lastHealthPingRef.current < 5000) {
        return;
      }
      lastHealthPingRef.current = now;

      fetchHealth()
        .then((result) => {
          if (!mounted) {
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
          console.error('Error al verificar conexión al enfocar ventana:', error);
        });
    };

    window.addEventListener('focus', checkHealthOnFocus);
    window.addEventListener('online', checkHealthOnFocus);
    return () => {
      mounted = false;
      window.removeEventListener('focus', checkHealthOnFocus);
      window.removeEventListener('online', checkHealthOnFocus);
    };
  }, [loadWorkspaceData]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              <BrandMarkIcon size={40} />
            </span>
            <div className="brand-text">
              <h1 className="brand-title">Almacén Don Pepe</h1>
              <span className="brand-subtitle">Almacén de barrio</span>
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
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'catalog' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'catalog' ? 'page' : undefined}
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
              onClick={() => setActiveTab('fiado')}
            >
              <BookUserIcon size={16} />
              <span>Fiado vecinos</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'inventory' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'inventory' ? 'page' : undefined}
              onClick={() => setActiveTab('inventory')}
            >
              <BoxIcon size={16} />
              <span>Inventario</span>
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'reports' ? 'nav-tab--active' : ''
              }`}
              aria-current={activeTab === 'reports' ? 'page' : undefined}
              onClick={() => setActiveTab('reports')}
            >
              <ChartBarIcon size={16} />
              <span>Caja y reportes</span>
            </button>
          </nav>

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
                  <span className="operator-pill">
                    <span>Operador:</span>
                    <strong>{activeOperator.name}</strong>
                  </span>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => handleRequestOperatorPin()}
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
                  <span>Ingresar PIN</span>
                </button>
              )}
            </div>
          </div>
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

        {activeTab === 'counter' ? (
          <CounterView
            products={products}
            recentSales={recentSales}
            fiadoCustomers={fiadoCustomers}
            activeOperator={activeOperator}
            isLoadingData={isLoadingData}
            onRequestOperatorPin={handleRequestOperatorPin}
            onNavigateTab={setActiveTab}
            onCheckoutRecorded={handleCheckoutRecorded}
          />
        ) : activeTab === 'inventory' ? (
          <InventoryView
            products={products}
            isLoadingProducts={isLoadingData}
            activeOperator={activeOperator}
            onRequestOperatorPin={handleRequestOperatorPin}
            onProductUpdated={patchProductInState}
            onProductsChanged={refreshProducts}
            onNavigateTab={setActiveTab}
          />
        ) : activeTab === 'fiado' ? (
          <FiadoView
            customers={fiadoCustomers}
            isLoading={isLoadingData}
            activeOperator={activeOperator}
            onRequestOperatorPin={handleRequestOperatorPin}
            onCustomersChanged={refreshFiadoCustomers}
          />
        ) : activeTab === 'catalog' ? (
          <CatalogView
            products={products}
            isLoading={isLoadingData}
            activeOperator={activeOperator}
            onRequestOperatorPin={handleRequestOperatorPin}
            onProductsChanged={refreshProducts}
          />
        ) : (
          <ReportsView
            activeOperator={activeOperator}
            onRequestOperatorPin={handleRequestOperatorPin}
            onOperatorsChanged={refreshOperators}
          />
        )}
      </main>

      <OperatorPinModal
        open={pinModalOpen}
        operators={operators}
        currentOperator={activeOperator}
        reason={pinModalReason}
        onAuthenticated={handleOperatorAuthenticated}
        onClose={() => {
          setPinModalOpen(false);
          setPinModalReason(null);
        }}
      />
    </div>
  );
}
