import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertTriangleIcon } from './Icons';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Top-level error boundary so an unexpected UI render error never leaves the store counter
 * on a blank white screen. Logs full details to the console and offers a one-click reload.
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: null,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error.message?.trim() || 'Ocurrió un error inesperado en la interfaz.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary] Unhandled React render error:', error, info);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetBoundary = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="error-boundary-shell" role="alert">
        <section className="error-boundary-card">
          <div className="modal-title-row">
            <span
              className="modal-tone-icon modal-tone-icon--danger"
              aria-hidden="true"
            >
              <AlertTriangleIcon size={22} />
            </span>
            <div>
              <h1 className="modal-title">
                Se detuvo la pantalla por un error inesperado
              </h1>
              <p className="panel-subtitle">
                Sus datos guardados en la base local están seguros y no se han
                perdido.
              </p>
            </div>
          </div>

          {this.state.errorMessage && (
            <div className="alert alert--error alert--compact">
              Detalle técnico: {this.state.errorMessage}
            </div>
          )}

          <div className="error-boundary-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={this.handleReload}
            >
              Recargar aplicación
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={this.handleResetBoundary}
            >
              Intentar continuar
            </button>
          </div>
        </section>
      </div>
    );
  }
}
