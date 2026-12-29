import { lazy, Suspense, useState } from 'react';
import type { Operator } from '../types/domain';
import { CashClosePanel } from './CashClosePanel';

type ReportsSubTab = 'cash_close' | 'analytics' | 'backups' | 'settings';

const loadAnalyticsPanel = () =>
  import('./AnalyticsPanel').then((mod) => ({ default: mod.AnalyticsPanel }));
const loadBackupsPanel = () =>
  import('./BackupsPanel').then((mod) => ({ default: mod.BackupsPanel }));
const loadSettingsPanel = () =>
  import('./SettingsPanel').then((mod) => ({ default: mod.SettingsPanel }));

const AnalyticsPanel = lazy(loadAnalyticsPanel);
const BackupsPanel = lazy(loadBackupsPanel);
const SettingsPanel = lazy(loadSettingsPanel);

function prefetchPanel(
  loader: () => Promise<unknown>,
  panelName: string
): void {
  loader().catch((error) => {
    console.warn(`No se pudo precargar el panel "${panelName}":`, error);
  });
}

interface ReportsViewProps {
  activeOperator: Operator | null;
  onPrepareRestockOrder?: (
    supplierName: string | null,
    productIds: number[]
  ) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onOperatorsChanged: () => Promise<void>;
  storeBgEnabled: boolean;
  storeBgAvailable: boolean;
  onToggleStoreBg: (enabled: boolean) => void;
}

export function ReportsView({
  activeOperator,
  onPrepareRestockOrder,
  onRequestOperatorPin,
  onOperatorsChanged,
  storeBgEnabled,
  storeBgAvailable,
  onToggleStoreBg,
}: ReportsViewProps) {
  const [subTab, setSubTab] = useState<ReportsSubTab>('cash_close');

  return (
    <section className="sheet" aria-label="Caja y reportes">
      <div className="sheet-header">
        <div>
          <h2 className="panel-heading">Caja y reportes</h2>
          <p className="panel-subtitle">
            Arqueo diario de efectivo, analítica del almacén, respaldos locales
            y configuración de operadores.
          </p>
        </div>

        <div
          className="inventory-subtabs"
          role="tablist"
          aria-label="Secciones de caja y reportes"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'cash_close'}
            className={`subtab-btn ${
              subTab === 'cash_close' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSubTab('cash_close')}
          >
            Arqueo de caja
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'analytics'}
            className={`subtab-btn ${
              subTab === 'analytics' ? 'subtab-btn--active' : ''
            }`}
            onMouseEnter={() => prefetchPanel(loadAnalyticsPanel, 'analytics')}
            onFocus={() => prefetchPanel(loadAnalyticsPanel, 'analytics')}
            onClick={() => setSubTab('analytics')}
          >
            Analítica
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'backups'}
            className={`subtab-btn ${
              subTab === 'backups' ? 'subtab-btn--active' : ''
            }`}
            onMouseEnter={() => prefetchPanel(loadBackupsPanel, 'backups')}
            onFocus={() => prefetchPanel(loadBackupsPanel, 'backups')}
            onClick={() => setSubTab('backups')}
          >
            Respaldos
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'settings'}
            className={`subtab-btn ${
              subTab === 'settings' ? 'subtab-btn--active' : ''
            }`}
            onMouseEnter={() => prefetchPanel(loadSettingsPanel, 'settings')}
            onFocus={() => prefetchPanel(loadSettingsPanel, 'settings')}
            onClick={() => setSubTab('settings')}
          >
            Configuración
          </button>
        </div>
      </div>

      {subTab === 'cash_close' ? (
        <CashClosePanel
          activeOperator={activeOperator}
          onOpenBackups={() => setSubTab('backups')}
          onRequestOperatorPin={onRequestOperatorPin}
        />
      ) : (
        <Suspense
          fallback={
            <div className="sheet-band tab-loading-fallback" aria-busy="true">
              Cargando panel…
            </div>
          }
        >
          {subTab === 'analytics' ? (
            <AnalyticsPanel onPrepareRestockOrder={onPrepareRestockOrder} />
          ) : subTab === 'backups' ? (
            <BackupsPanel
              activeOperator={activeOperator}
              onRequestOperatorPin={onRequestOperatorPin}
            />
          ) : (
            <SettingsPanel
              activeOperator={activeOperator}
              onRequestOperatorPin={onRequestOperatorPin}
              onOperatorsChanged={onOperatorsChanged}
              storeBgEnabled={storeBgEnabled}
              storeBgAvailable={storeBgAvailable}
              onToggleStoreBg={onToggleStoreBg}
            />
          )}
        </Suspense>
      )}
    </section>
  );
}
