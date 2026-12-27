import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchFiadoCustomers } from './api/fiado';
import { fetchHealth, type HealthData } from './api/health';
import { fetchOperators } from './api/operators';
import { fetchProducts } from './api/products';
import { fetchRecentSales } from './api/sales';
import { CatalogView } from './components/CatalogView';
import { CounterView } from './components/CounterView';
import { FiadoView } from './components/FiadoView';
import { InventoryView } from './components/InventoryView';
import { OperatorPinModal } from './components/OperatorPinModal';
import { ReportsView } from './components/ReportsView';
import type {
  FiadoCustomer,
  Operator,
  Product,
  RecentSalesResponse,
} from './types/domain';

type ActiveTab = 'counter' | 'inventory' | 'fiado' | 'catalog' | 'reports';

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
        fetchRecentSales(12, controller.signal),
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
    const loadedProducts = await fetchProducts({ includeInactive: true });
    setProducts(loadedProducts);
  }, []);

  const refreshRecentSales = useCallback(async () => {
    const loadedRecentSales = await fetchRecentSales(12);
    setRecentSales(loadedRecentSales);
  }, []);

  const refreshFiadoCustomers = useCallback(async () => {
    const loadedCustomers = await fetchFiadoCustomers({
      includeInactive: true,
    });
    setFiadoCustomers(loadedCustomers);
  }, []);

  const refreshOperators = useCallback(async () => {
    const loadedOperators = await fetchOperators();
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

  const handleRequestOperatorPin = useCallback((reason?: string) => {
    setPinModalReason(reason ?? null);
    setPinModalOpen(true);
  }, []);

  const handleOperatorAuthenticated = useCallback((operator: Operator) => {
    setActiveOperator(operator);
    writeStoredOperatorId(operator.id);
    setPinModalReason(null);
  }, []);

  const handleLockOperator = useCallback(() => {
    setActiveOperator(null);
    writeStoredOperatorId(null);
  }, []);

  useEffect(() => {
    void loadWorkspaceData();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadWorkspaceData]);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <span className="brand-mark" aria-hidden="true">
              DP
            </span>
            <div className="brand-text">
              <h1 className="brand-title">Almacén Don Pepe</h1>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Navegación principal">
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'counter' ? 'nav-tab--active' : ''
              }`}
              onClick={() => setActiveTab('counter')}
            >
              Mostrador rápido
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'catalog' ? 'nav-tab--active' : ''
              }`}
              onClick={() => setActiveTab('catalog')}
            >
              Catálogo
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'fiado' ? 'nav-tab--active' : ''
              }`}
              onClick={() => setActiveTab('fiado')}
            >
              Fiado vecinos
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'inventory' ? 'nav-tab--active' : ''
              }`}
              onClick={() => setActiveTab('inventory')}
            >
              Inventario
            </button>
            <button
              type="button"
              className={`nav-tab ${
                activeTab === 'reports' ? 'nav-tab--active' : ''
              }`}
              onClick={() => setActiveTab('reports')}
            >
              Caja y reportes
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
                    Cambiar
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={handleLockOperator}
                    title="Cerrar turno actual"
                  >
                    Bloquear
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--warning btn--sm"
                  onClick={() => handleRequestOperatorPin()}
                  disabled={connection.status !== 'connected'}
                >
                  Ingresar PIN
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
          <div className="alert alert--error" role="alert">
            {dataError}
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
            onSaleRecorded={async (sale) => {
              if (sale.paymentMethod === 'fiado') {
                await Promise.all([
                  refreshRecentSales(),
                  refreshFiadoCustomers(),
                  refreshProducts(),
                ]);
              } else {
                await Promise.all([refreshRecentSales(), refreshProducts()]);
              }
            }}
          />
        ) : activeTab === 'inventory' ? (
          <InventoryView
            products={products}
            isLoadingProducts={isLoadingData}
            activeOperator={activeOperator}
            onRequestOperatorPin={handleRequestOperatorPin}
            onProductsChanged={refreshProducts}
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
