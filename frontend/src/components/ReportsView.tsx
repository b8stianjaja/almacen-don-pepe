import { useState } from 'react';
import type { Operator } from '../types/domain';
import { AnalyticsPanel } from './AnalyticsPanel';
import { BackupsPanel } from './BackupsPanel';
import { CashClosePanel } from './CashClosePanel';

interface ReportsViewProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
}

type ReportsSubTab = 'cash_close' | 'analytics' | 'backups';

export function ReportsView({
  activeOperator,
  onRequestOperatorPin,
}: ReportsViewProps) {
  const [subTab, setSubTab] = useState<ReportsSubTab>('cash_close');

  return (
    <div className="inventory-page">
      <section className="panel">
        <div className="inventory-header">
          <div>
            <h2 className="panel-heading">Caja y reportes</h2>
            <p className="panel-subtitle">
              Arqueo diario de efectivo, analítica del almacén y respaldos
              locales.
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
              onClick={() => setSubTab('backups')}
            >
              Respaldos
            </button>
          </div>
        </div>
      </section>

      {subTab === 'cash_close' ? (
        <CashClosePanel
          activeOperator={activeOperator}
          onRequestOperatorPin={onRequestOperatorPin}
        />
      ) : subTab === 'analytics' ? (
        <AnalyticsPanel />
      ) : (
        <BackupsPanel
          activeOperator={activeOperator}
          onRequestOperatorPin={onRequestOperatorPin}
        />
      )}
    </div>
  );
}
