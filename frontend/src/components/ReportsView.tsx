import { lazy, Suspense, useRef, useState } from 'react';
import type { ActiveTab } from '../App';
import type { Operator, Product } from '../types/domain';
import { useSlidingIndicator } from '../utils/motion';
import { CashClosePanel } from './CashClosePanel';
import { TodayPulsePanel } from './TodayPulsePanel';

type ReportsSubTab = 'pulse' | 'cash_close' | 'analytics' | 'backups' | 'settings';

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
  products: Product[];
  operators?: Operator[];
  activeOperator: Operator | null;
  onNavigateTab?: (tab: ActiveTab) => void;
  onPrepareRestockOrder?: (
    supplierName: string | null,
    productIds: number[]
  ) => void;
  onAdjustProductPrice?: (productName: string) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onOperatorsChanged: () => Promise<void>;
  storeBgEnabled: boolean;
  storeBgAvailable: boolean;
  onToggleStoreBg: (enabled: boolean) => void;
}

export function ReportsView({
  products,
  operators = [],
  activeOperator,
  onNavigateTab,
  onPrepareRestockOrder,
  onAdjustProductPrice,
  onRequestOperatorPin,
  onOperatorsChanged,
  storeBgEnabled,
  storeBgAvailable,
  onToggleStoreBg,
}: ReportsViewProps) {
  const [subTab, setSubTab] = useState<ReportsSubTab>('pulse');
  const subtabsRef = useRef<HTMLDivElement | null>(null);

  useSlidingIndicator(subtabsRef, '.subtab-btn--active', [subTab], {
    axis: 'x',
  });

  return (
    <section className="sheet" aria-label="Caja y ajustes">
      <div className="sheet-header">
        <div>
          <h2 className="panel-heading">Caja y Negocio</h2>
          <p className="panel-subtitle">
            Entienda cómo va su almacén hoy, registre caja chica o relevos de
            turno, cierre su caja y guarde respaldos.
          </p>
        </div>

        <div
          ref={subtabsRef}
          className="inventory-subtabs"
          role="tablist"
          aria-label="Secciones de caja y ajustes"
        >
          <span className="sliding-indicator" aria-hidden="true" />
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'pulse'}
            className={`subtab-btn ${
              subTab === 'pulse' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSubTab('pulse')}
          >
            Pulso de hoy
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subTab === 'cash_close'}
            className={`subtab-btn ${
              subTab === 'cash_close' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSubTab('cash_close')}
          >
            Caja y cierre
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
            Resumen del negocio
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
            Copias de seguridad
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

      {subTab === 'pulse' ? (
        <TodayPulsePanel
          onOpenCashClose={() => setSubTab('cash_close')}
          onOpenCalendar={() => onNavigateTab?.('calendar')}
          onPrepareRestockOrder={onPrepareRestockOrder}
          onAdjustProductPrice={onAdjustProductPrice}
        />
      ) : subTab === 'cash_close' ? (
        <CashClosePanel
          operators={operators}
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
            <AnalyticsPanel
              onPrepareRestockOrder={onPrepareRestockOrder}
              onAdjustProductPrice={onAdjustProductPrice}
            />
          ) : subTab === 'backups' ? (
            <BackupsPanel
              activeOperator={activeOperator}
              onRequestOperatorPin={onRequestOperatorPin}
            />
          ) : (
            <SettingsPanel
              products={products}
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
