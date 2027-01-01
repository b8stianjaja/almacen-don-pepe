import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CloseIcon,
  InfoCircleIcon,
} from './Icons';

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

export interface ToastInput {
  tone?: ToastTone;
  title: string;
  detail?: string;
  durationMs?: number;
  replaceKey?: string;
}

interface ToastItem {
  id: number;
  tone: ToastTone;
  title: string;
  detail?: string;
  durationMs: number;
  replaceKey?: string;
}

interface ToastContextValue {
  showToast: (input: ToastInput) => void;
  toastSuccess: (title: string, detail?: string, replaceKey?: string) => void;
  toastInfo: (title: string, detail?: string) => void;
  toastWarning: (title: string, detail?: string) => void;
  toastError: (title: string, detail?: string) => void;
  dismissToast: (id: number) => void;
}

const DEFAULT_DURATION_MS = 4500;
const MAX_VISIBLE_TOASTS = 4;

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());

  const clearTimer = useCallback((id: number) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = useCallback(
    (id: number) => {
      clearTimer(id);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    },
    [clearTimer]
  );

  const scheduleAutoDismiss = useCallback(
    (id: number, durationMs: number) => {
      clearTimer(id);
      if (durationMs <= 0) {
        return;
      }
      const timerId = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, durationMs);
      timersRef.current.set(id, timerId);
    },
    [clearTimer]
  );

  const showToast = useCallback(
    ({ tone = 'success', title, detail, durationMs, replaceKey }: ToastInput) => {
      const id = nextIdRef.current++;
      const resolvedDuration = durationMs ?? DEFAULT_DURATION_MS;

      setToasts((prev) => {
        const filtered = replaceKey
          ? prev.filter((item) => item.replaceKey !== replaceKey)
          : prev;
        const next = [
          ...filtered,
          { id, tone, title, detail, durationMs: resolvedDuration, replaceKey },
        ];
        return next.length > MAX_VISIBLE_TOASTS
          ? next.slice(-MAX_VISIBLE_TOASTS)
          : next;
      });

      scheduleAutoDismiss(id, resolvedDuration);
    },
    [scheduleAutoDismiss]
  );

  // Clean up timers for any evicted toasts outside state updaters (StrictMode-pure).
  useEffect(() => {
    const liveIds = new Set(toasts.map((item) => item.id));
    for (const [id, timerId] of timersRef.current) {
      if (!liveIds.has(id)) {
        window.clearTimeout(timerId);
        timersRef.current.delete(id);
      }
    }
  }, [toasts]);

  const toastSuccess = useCallback(
    (title: string, detail?: string, replaceKey?: string) => {
      showToast({ tone: 'success', title, detail, replaceKey });
    },
    [showToast]
  );

  const toastInfo = useCallback(
    (title: string, detail?: string) => {
      showToast({ tone: 'info', title, detail, durationMs: 3600 });
    },
    [showToast]
  );

  const toastWarning = useCallback(
    (title: string, detail?: string) => {
      showToast({ tone: 'warning', title, detail, durationMs: 5500 });
    },
    [showToast]
  );

  const toastError = useCallback(
    (title: string, detail?: string) => {
      showToast({ tone: 'error', title, detail, durationMs: 6000 });
    },
    [showToast]
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      timers.clear();
    };
  }, []);

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      toastSuccess,
      toastInfo,
      toastWarning,
      toastError,
      dismissToast,
    }),
    [showToast, toastSuccess, toastInfo, toastWarning, toastError, dismissToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="toast-stack"
        aria-label="Notificaciones del sistema"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`toast toast--${toast.tone}`}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            onMouseEnter={() => clearTimer(toast.id)}
            onMouseLeave={() => scheduleAutoDismiss(toast.id, 2600)}
          >
            <span className="toast-icon" aria-hidden="true">
              {toast.tone === 'success' ? (
                <CheckCircleIcon size={20} />
              ) : toast.tone === 'info' ? (
                <InfoCircleIcon size={20} />
              ) : (
                <AlertTriangleIcon size={20} />
              )}
            </span>
            <div className="toast-body">
              <strong className="toast-title">{toast.title}</strong>
              {toast.detail && <p className="toast-detail">{toast.detail}</p>}
            </div>
            <button
              type="button"
              className="toast-close"
              onClick={() => dismissToast(toast.id)}
              aria-label="Cerrar notificación"
            >
              <CloseIcon size={15} />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast debe usarse dentro de ToastProvider.');
  }
  return ctx;
}
