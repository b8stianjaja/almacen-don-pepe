import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/fraunces';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastProvider } from './components/ToastContext';
import { AppConfigProvider } from './context/AppConfigContext';
import './styles/tokens.css';
import './styles/legacy-compat.css';
import './styles/base.css';
import './styles/shell.css';
import './styles/counter.css';
import './styles/views.css';
import './styles/calendar.css';

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('No se encontró el contenedor principal de la aplicación.');
}

createRoot(rootElement).render(
  <StrictMode>
    <ErrorBoundary>
      <AppConfigProvider>
        <ToastProvider>
          <App />
        </ToastProvider>
      </AppConfigProvider>
    </ErrorBoundary>
  </StrictMode>
);
