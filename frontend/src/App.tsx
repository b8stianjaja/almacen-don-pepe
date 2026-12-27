import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchHealth, type HealthData } from './api/health';

type ConnectionState =
  | {
      status: 'loading';
      checkedAt: Date | null;
    }
  | {
      status: 'connected';
      data: HealthData;
      checkedAt: Date;
    }
  | {
      status: 'error';
      title: string;
      detail: string;
      httpStatus: number | null;
      databaseConnected: boolean;
      journalMode: string | null;
      checkedAt: Date;
    };

const chileanTimeFormatter = new Intl.DateTimeFormat('es-CL', {
  dateStyle: 'short',
  timeStyle: 'medium',
});

function formatCheckedAt(date: Date | null): string {
  if (date === null) {
    return 'Aún sin verificar';
  }
  return chileanTimeFormatter.format(date);
}

export function App() {
  const [state, setState] = useState<ConnectionState>({
    status: 'loading',
    checkedAt: null,
  });

  const activeControllerRef = useRef<AbortController | null>(null);
  const requestIdRef = useRef(0);

  const runHealthCheck = useCallback(async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;

    const currentRequestId = requestIdRef.current + 1;
    requestIdRef.current = currentRequestId;

    setState((previous) => ({
      status: 'loading',
      checkedAt: previous.checkedAt,
    }));

    try {
      const result = await fetchHealth(controller.signal);

      if (requestIdRef.current !== currentRequestId) {
        return;
      }

      const checkedAt = new Date();
      if (result.ok) {
        setState({
          status: 'connected',
          data: result.data,
          checkedAt,
        });
      } else {
        setState({
          status: 'error',
          title: result.title,
          detail: result.detail,
          httpStatus: result.httpStatus,
          databaseConnected: result.databaseConnected,
          journalMode: result.journalMode,
          checkedAt,
        });
      }
    } catch (error) {
      if (controller.signal.aborted || requestIdRef.current !== currentRequestId) {
        return;
      }

      console.error('Error inesperado al verificar el estado del servidor:', error);
      setState({
        status: 'error',
        title: 'Sin conexión con el servidor',
        detail: 'Ocurrió un error inesperado al consultar el estado del sistema.',
        httpStatus: null,
        databaseConnected: false,
        journalMode: null,
        checkedAt: new Date(),
      });
    }
  }, []);

  useEffect(() => {
    void runHealthCheck();

    return () => {
      activeControllerRef.current?.abort();
    };
  }, [runHealthCheck]);

  const isLoading = state.status === 'loading';
  const isConnected = state.status === 'connected';
  const isError = state.status === 'error';

  const statusBadgeText = isLoading
    ? 'Verificando conexión…'
    : isConnected
      ? 'Conectado'
      : state.title;

  const statusDescription = isLoading
    ? 'Comprobando la conexión con el servidor local y la base de datos.'
    : isConnected
      ? 'El servidor local y la base de datos SQLite están funcionando con normalidad.'
      : state.detail;

  const serverStatusText = isLoading
    ? 'Verificando…'
    : isConnected
      ? 'Activo'
      : state.httpStatus !== null
        ? `Error HTTP ${state.httpStatus}`
        : 'Sin respuesta';

  const databaseStatusText = isLoading
    ? 'Verificando…'
    : isConnected
      ? 'Conectada'
      : state.databaseConnected
        ? 'Conectada (con advertencia)'
        : 'Sin conexión';

  const journalModeText = isLoading
    ? 'Verificando…'
    : isConnected
      ? state.data.database.journalMode.toUpperCase()
      : state.journalMode
        ? state.journalMode.toUpperCase()
        : 'No disponible';

  return (
    <main className="page">
      <div className="container">
        <header className="header">
          <p className="eyebrow">Sistema local del negocio</p>
          <h1 className="title">Almacén Don Pepe</h1>
        </header>

        <section
          className={`status-card status-card--${state.status}`}
          aria-live="polite"
          aria-busy={isLoading}
        >
          <div className="status-header">
            <span className={`status-badge status-badge--${state.status}`}>
              <span className="status-indicator" aria-hidden="true" />
              {statusBadgeText}
            </span>
          </div>

          <p className="status-description">{statusDescription}</p>

          <dl className="metrics-grid">
            <div className="metric-item">
              <dt className="metric-label">Servidor local</dt>
              <dd className="metric-value">{serverStatusText}</dd>
            </div>

            <div className="metric-item">
              <dt className="metric-label">Base de datos SQLite</dt>
              <dd className="metric-value">{databaseStatusText}</dd>
            </div>

            <div className="metric-item">
              <dt className="metric-label">Modo de registro</dt>
              <dd className="metric-value">{journalModeText}</dd>
            </div>

            <div className="metric-item">
              <dt className="metric-label">Última verificación</dt>
              <dd className="metric-value">{formatCheckedAt(state.checkedAt)}</dd>
            </div>
          </dl>

          <div className="actions">
            <button
              type="button"
              className="primary-button"
              onClick={() => void runHealthCheck()}
              disabled={isLoading}
            >
              {isLoading
                ? 'Verificando conexión…'
                : isError
                  ? 'Reintentar conexión'
                  : 'Actualizar estado'}
            </button>
          </div>
        </section>
      </div>
    </main>
  );
}
