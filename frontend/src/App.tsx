import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchHealth, type HealthData } from './api/health';
import { fetchProducts } from './api/products';
import { fetchRecentSales } from './api/sales';
import { CatalogView } from './components/CatalogView';
import { CounterView } from './components/CounterView';
import type { Product, RecentSalesResponse } from './types/domain';

type ActiveTab = 'counter' | 'catalog';

type ConnectionState =
  | { status: 'loading' }
  | { status: 'connected'; data: HealthData }
  | { status: 'error'; title: string; detail: string };

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('counter');
  const [connection, setConnection] = useState<ConnectionState>({
    status: 'loading',
  });
  const [products, setProducts] = useState<Product[]>([]);
  const [recentSales, setRecentSales] = useState<RecentSalesResponse | null>(
    null
  );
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

      const [loadedProducts, loadedRecentSales] = await Promise.all([
        fetchProducts({ includeInactive: true, signal: controller.signal }),
        fetchRecentSales(12, controller.signal),
      ]);

      if (loadIdRef.current !== currentLoadId) {
        return;
      }

      setProducts(loadedProducts);
      setRecentSales(loadedRecentSales);
    } catch (error) {
      if (controller.signal.aborted || loadIdRef.current !== currentLoadId) {
        return;
      }
      console.error('Error al cargar los datos del almacén:', error);
      setDataError(
        error instanceof Error
          ? error.message
          : 'No se pudieron cargar los productos ni las ventas.'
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
            <h1 className="brand-title">Almacén Don Pepe</h1>
            <span className="brand-subtitle">Mostrador y catálogo local</span>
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
              Catálogo y precios
            </button>
          </nav>

          <div className="topbar-status" aria-live="polite">
            <span
              className={`connection-pill connection-pill--${connection.status}`}
            >
              <span className="connection-dot" aria-hidden="true" />
              {connection.status === 'loading'
                ? 'Verificando…'
                : connection.status === 'connected'
                  ? `Conectado (${connection.data.database.journalMode.toUpperCase()})`
                  : 'Sin conexión'}
            </span>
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
            isLoadingData={isLoadingData}
            onSaleRecorded={async () => {
              await refreshRecentSales();
            }}
          />
        ) : (
          <CatalogView
            products={products}
            isLoading={isLoadingData}
            onProductsChanged={refreshProducts}
          />
        )}
      </main>
    </div>
  );
}
