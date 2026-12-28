import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createFiadoCustomer,
  createFiadoEntry,
  deleteFiadoCustomer,
  fetchFiadoCustomerLedger,
  patchFiadoCustomerStatus,
  updateFiadoCustomer,
} from '../api/fiado';
import type {
  CreateFiadoEntryPayload,
  FiadoCustomer,
  FiadoCustomerPayload,
  FiadoLedgerEntry,
  Operator,
} from '../types/domain';
import {
  FIADO_ENTRY_TYPE_LABELS,
  formatChileShortDateTime,
  formatClp,
  formatDaysAgoLabel,
  formatFiadoBalanceLabel,
  formatSaleQuantity,
  formatSignedClp,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { FiadoCustomerModal } from './FiadoCustomerModal';
import { FiadoEntryModal } from './FiadoEntryModal';
import { BookUserIcon, PlusIcon, ReceiptIcon } from './Icons';
import { useToast } from './ToastContext';

interface FiadoViewProps {
  customers: FiadoCustomer[];
  isLoading: boolean;
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onCustomersChanged: () => Promise<void>;
}

type BalanceFilter = 'all' | 'owing' | 'settled';

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function FiadoView({
  customers,
  isLoading,
  activeOperator,
  onRequestOperatorPin,
  onCustomersChanged,
}: FiadoViewProps) {
  const { toastSuccess } = useToast();
  const [searchTerm, setSearchTerm] = useState('');
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>('all');
  const [showInactive, setShowInactive] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(
    null
  );
  const [ledgerEntries, setLedgerEntries] = useState<FiadoLedgerEntry[]>([]);
  const [ledgerCustomer, setLedgerCustomer] = useState<FiadoCustomer | null>(
    null
  );
  const [isLoadingLedger, setIsLoadingLedger] = useState(false);
  const [ledgerError, setLedgerError] = useState<string | null>(null);

  const [customerModalOpen, setCustomerModalOpen] = useState(false);
  const [editingCustomer, setEditingCustomer] = useState<FiadoCustomer | null>(
    null
  );

  const [entryModalMode, setEntryModalMode] = useState<
    'payment' | 'adjustment' | null
  >(null);

  const [confirmAction, setConfirmAction] = useState<{
    type: 'deactivate' | 'delete';
    customer: FiadoCustomer;
  } | null>(null);
  const [isConfirmBusy, setIsConfirmBusy] = useState(false);
  const [reactivatingId, setReactivatingId] = useState<number | null>(null);
  const reactivatingRef = useRef(false);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeOperator) {
      setEntryModalMode(null);
    }
  }, [activeOperator?.id, activeOperator]);

  const resetFilters = () => {
    setSearchTerm('');
    setBalanceFilter('all');
    setShowInactive(false);
  };

  const ledgerControllerRef = useRef<AbortController | null>(null);
  const ledgerReqIdRef = useRef(0);

  const summary = useMemo(() => {
    let totalReceivableClp = 0;
    let customersOwingCount = 0;
    let overLimitCount = 0;

    for (const customer of customers) {
      if (customer.currentBalanceClp > 0) {
        totalReceivableClp += customer.currentBalanceClp;
        customersOwingCount += 1;
      }
      if (customer.overCreditLimit) {
        overLimitCount += 1;
      }
    }

    return {
      totalReceivableClp,
      customersOwingCount,
      overLimitCount,
    };
  }, [customers]);

  const visibleCustomers = useMemo(() => {
    const normalizedQuery = normalizeText(searchTerm);

    return customers.filter((customer) => {
      if (!showInactive && !customer.active) {
        return false;
      }
      if (balanceFilter === 'owing' && customer.currentBalanceClp <= 0) {
        return false;
      }
      if (balanceFilter === 'settled' && customer.currentBalanceClp > 0) {
        return false;
      }
      if (normalizedQuery !== '') {
        const nameMatch = normalizeText(customer.name).includes(
          normalizedQuery
        );
        const noteMatch =
          customer.nicknameOrNote !== null &&
          normalizeText(customer.nicknameOrNote).includes(normalizedQuery);
        const phoneMatch =
          customer.phone !== null &&
          customer.phone.toLowerCase().includes(normalizedQuery);
        return nameMatch || noteMatch || phoneMatch;
      }
      return true;
    });
  }, [customers, searchTerm, balanceFilter, showInactive]);

  const selectedCustomer = useMemo(() => {
    if (selectedCustomerId === null) {
      return null;
    }
    return (
      customers.find((customer) => customer.id === selectedCustomerId) ??
      (ledgerCustomer?.id === selectedCustomerId ? ledgerCustomer : null)
    );
  }, [customers, selectedCustomerId, ledgerCustomer]);

  const loadCustomerLedger = useCallback(async (customerId: number) => {
    ledgerControllerRef.current?.abort();
    const controller = new AbortController();
    ledgerControllerRef.current = controller;

    const reqId = ledgerReqIdRef.current + 1;
    ledgerReqIdRef.current = reqId;

    setIsLoadingLedger(true);
    setLedgerError(null);

    try {
      const response = await fetchFiadoCustomerLedger(
        customerId,
        controller.signal
      );
      if (ledgerReqIdRef.current !== reqId) {
        return;
      }
      setLedgerCustomer(response.customer);
      setLedgerEntries(response.entries);
    } catch (error) {
      if (controller.signal.aborted || ledgerReqIdRef.current !== reqId) {
        return;
      }
      setLedgerError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar la libreta del vecino.'
      );
    } finally {
      if (ledgerReqIdRef.current === reqId) {
        setIsLoadingLedger(false);
      }
    }
  }, []);

  useEffect(() => {
    if (selectedCustomerId === null) {
      ledgerControllerRef.current?.abort();
      setLedgerCustomer(null);
      setLedgerEntries([]);
      setLedgerError(null);
      setIsLoadingLedger(false);
      return;
    }

    void loadCustomerLedger(selectedCustomerId);

    return () => {
      ledgerControllerRef.current?.abort();
    };
  }, [selectedCustomerId, loadCustomerLedger]);

  // Auto-select first visible neighbor if none selected yet and list has entries
  useEffect(() => {
    if (selectedCustomerId === null && visibleCustomers.length > 0) {
      setSelectedCustomerId(visibleCustomers[0].id);
    }
  }, [selectedCustomerId, visibleCustomers]);

  const handleSaveCustomer = async (
    payload: FiadoCustomerPayload,
    editingId: number | null
  ) => {
    setFeedbackError(null);

    if (editingId === null) {
      const created = await createFiadoCustomer(payload);
      await onCustomersChanged();
      setSelectedCustomerId(created.id);
      toastSuccess(
        'Vecino agregado',
        `"${created.name}" ya está disponible en Fiado vecinos.`
      );
    } else {
      const updated = await updateFiadoCustomer(editingId, payload);
      await onCustomersChanged();
      if (selectedCustomerId === updated.id) {
        await loadCustomerLedger(updated.id);
      }
      toastSuccess('Ficha actualizada', `Cambios guardados para "${updated.name}".`);
    }
  };

  const handleReactivateCustomer = async (customer: FiadoCustomer) => {
    if (reactivatingRef.current) {
      return;
    }
    reactivatingRef.current = true;
    setReactivatingId(customer.id);
    setFeedbackError(null);
    try {
      await patchFiadoCustomerStatus(customer.id, true);
      toastSuccess('Vecino reactivado', `"${customer.name}" habilitado para fiado.`);
      try {
        await onCustomersChanged();
        if (selectedCustomerId === customer.id) {
          await loadCustomerLedger(customer.id);
        }
      } catch (refreshError) {
        console.error('Error al refrescar vecinos tras reactivar:', refreshError);
        setFeedbackError(
          'El vecino fue reactivado, pero no se pudo refrescar la pantalla. Recargue para verlo.'
        );
      }
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo reactivar al vecino.'
      );
    } finally {
      reactivatingRef.current = false;
      setReactivatingId(null);
    }
  };

  const handleConfirmCustomerAction = async () => {
    if (!confirmAction || isConfirmBusy) {
      return;
    }

    setIsConfirmBusy(true);
    setFeedbackError(null);

    try {
      if (confirmAction.type === 'deactivate') {
        await patchFiadoCustomerStatus(confirmAction.customer.id, false);
        toastSuccess(
          'Vecino desactivado',
          `"${confirmAction.customer.name}" conserva su historial completo.`
        );
      } else {
        await deleteFiadoCustomer(confirmAction.customer.id);
        if (selectedCustomerId === confirmAction.customer.id) {
          setSelectedCustomerId(null);
        }
        toastSuccess(
          'Vecino eliminado',
          `"${confirmAction.customer.name}" fue eliminado de la libreta.`
        );
      }
      const targetId = confirmAction.customer.id;
      const wasDeactivate = confirmAction.type === 'deactivate';
      setConfirmAction(null);
      try {
        await onCustomersChanged();
        if (wasDeactivate && selectedCustomerId === targetId) {
          await loadCustomerLedger(targetId);
        }
      } catch (refreshError) {
        console.error('Error al refrescar libreta tras actualizar vecino:', refreshError);
        setFeedbackError(
          'El cambio se guardó correctamente, pero no se pudo refrescar la pantalla. Recargue para verlo.'
        );
      }
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo completar la acción.'
      );
      setConfirmAction(null);
    } finally {
      setIsConfirmBusy(false);
    }
  };

  const handleCreateLedgerEntry = async (payload: CreateFiadoEntryPayload) => {
    setFeedbackError(null);

    const response = await createFiadoEntry(payload);

    const actionWord =
      payload.entryType === 'payment' ? 'Abono guardado' : 'Ajuste guardado';
    toastSuccess(
      `${actionWord}: ${formatSignedClp(response.entry.amountClp)}`,
      `${response.customer.name} · Nuevo saldo: ${formatFiadoBalanceLabel(
        response.customer.currentBalanceClp
      )}`
    );

    // Refresh list and ledger without rejecting the already-committed modal submit.
    try {
      await Promise.all([
        onCustomersChanged(),
        loadCustomerLedger(payload.customerId),
      ]);
    } catch (refreshError) {
      console.error('Error al refrescar la libreta tras registrar movimiento:', refreshError);
      setFeedbackError(
        'El movimiento quedó guardado en la libreta, pero no se pudo refrescar la pantalla. Recargue para verlo.'
      );
    }
  };

  const openEntryModal = (mode: 'payment' | 'adjustment') => {
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar abonos o ajustes en la libreta.'
      );
      return;
    }
    setEntryModalMode(mode);
  };

  return (
    <div className="fiado-page">
      {/* Top KPI Summary */}
      <section className="fiado-kpi-strip" aria-label="Resumen de fiado">
        <div className="kpi-card kpi-card--brand">
          <span className="kpi-label">Total fiado por cobrar</span>
          <strong className="kpi-value">
            {formatClp(summary.totalReceivableClp)}
          </strong>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Vecinos con saldo pendiente</span>
          <strong className="kpi-value">{summary.customersOwingCount}</strong>
        </div>
        <div
          className={`kpi-card ${
            summary.overLimitCount > 0 ? 'kpi-card--warning' : ''
          }`}
        >
          <span className="kpi-label">Sobre tope referencial</span>
          <strong className="kpi-value">{summary.overLimitCount}</strong>
        </div>
      </section>

      {feedbackError && (
        <div className="alert alert--error alert--no-top" role="alert">
          {feedbackError}
        </div>
      )}

      <div className="fiado-layout">
        {/* Left: Curated Neighbor Directory */}
        <section
          className="panel fiado-list-panel"
          aria-label="Lista de vecinos con libreta"
        >
          <div className="catalog-toolbar">
            <div>
              <h2 className="panel-heading">Fiado vecinos</h2>
              <p className="panel-subtitle">
                Directorio de vecinos de confianza y saldos vigentes.
              </p>
            </div>
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
            >
              <PlusIcon size={15} />
              <span>Nuevo vecino</span>
            </button>
          </div>

          <div className="fiado-filters">
            <input
              type="text"
              className="input"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Buscar vecino por nombre, apodo o teléfono…"
              aria-label="Buscar vecino"
            />

            <div className="filter-pills" role="group" aria-label="Filtrar por saldo">
              <button
                type="button"
                className={`chip-btn ${
                  balanceFilter === 'all' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('all')}
              >
                Todos
              </button>
              <button
                type="button"
                className={`chip-btn ${
                  balanceFilter === 'owing' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('owing')}
              >
                Con deuda
              </button>
              <button
                type="button"
                className={`chip-btn ${
                  balanceFilter === 'settled' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('settled')}
              >
                Al día
              </button>
            </div>

            <label className="checkbox-row checkbox-row--inline">
              <input
                type="checkbox"
                checked={showInactive}
                onChange={(event) => setShowInactive(event.target.checked)}
              />
              <span>Mostrar inactivos</span>
            </label>
          </div>

          {isLoading ? (
            <p className="empty-inline">Cargando vecinos…</p>
          ) : customers.length === 0 ? (
            <EmptyState
              icon={<BookUserIcon size={22} />}
              title="Aún no hay vecinos registrados"
              description="Agrega a tus vecinos de confianza para llevar su libreta digital con saldos y abonos."
              actionLabel="Agregar primer vecino"
              onAction={() => {
                setEditingCustomer(null);
                setCustomerModalOpen(true);
              }}
              compact
            />
          ) : visibleCustomers.length === 0 ? (
            <EmptyState
              icon={<BookUserIcon size={20} />}
              title="Sin coincidencias en el filtro"
              description="Prueba con otro nombre o limpia los filtros para ver a todos tus vecinos."
              actionLabel="Limpiar filtros"
              actionTone="secondary"
              onAction={resetFilters}
              compact
            />
          ) : (
            <ul className="neighbor-list">
              {visibleCustomers.map((customer) => {
                const isSelected = selectedCustomer?.id === customer.id;
                return (
                  <li key={customer.id}>
                    <button
                      type="button"
                      className={`neighbor-card ${
                        isSelected ? 'neighbor-card--selected' : ''
                      } ${!customer.active ? 'neighbor-card--inactive' : ''}`}
                      onClick={() => setSelectedCustomerId(customer.id)}
                    >
                      <div className="neighbor-card-top">
                        <div className="neighbor-card-identity">
                          <strong className="neighbor-name">
                            {customer.name}
                          </strong>
                          {customer.nicknameOrNote && (
                            <span className="neighbor-note">
                              {customer.nicknameOrNote}
                            </span>
                          )}
                        </div>
                        <div className="neighbor-balance-col">
                          <strong
                            className={`neighbor-balance ${
                              customer.currentBalanceClp > 0
                                ? 'neighbor-balance--owing'
                                : customer.currentBalanceClp < 0
                                  ? 'neighbor-balance--credit'
                                  : 'neighbor-balance--clear'
                            }`}
                          >
                            {customer.currentBalanceClp > 0
                              ? formatClp(customer.currentBalanceClp)
                              : customer.currentBalanceClp < 0
                                ? `A favor ${formatClp(
                                    Math.abs(customer.currentBalanceClp)
                                  )}`
                                : 'Al día'}
                          </strong>
                          {customer.creditLimitClp !== null && (
                            <span className="neighbor-limit-hint">
                              Tope: {formatClp(customer.creditLimitClp)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="neighbor-card-meta">
                        {!customer.active && (
                          <span className="pill pill--muted">Inactivo</span>
                        )}
                        {customer.overCreditLimit && (
                          <span className="pill pill--warning">Sobre tope</span>
                        )}
                        {customer.currentBalanceClp > 0 &&
                          customer.oldestUnpaidAt !== null && (
                            <span className="neighbor-aging">
                              Saldo desde {formatDaysAgoLabel(customer.daysUnpaid)}
                            </span>
                          )}
                        {customer.daysSinceLastPayment !== null ? (
                          <span className="neighbor-aging">
                            Últ. abono:{' '}
                            {formatDaysAgoLabel(customer.daysSinceLastPayment)}
                          </span>
                        ) : customer.entryCount > 0 ? (
                          <span className="neighbor-aging">Sin abonos aún</span>
                        ) : (
                          <span className="neighbor-aging">Sin movimientos</span>
                        )}
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right: Neighbor Detail & Immutable Ledger */}
        <section
          className="panel"
          aria-label="Detalle y libreta del vecino"
        >
          {!selectedCustomer ? (
            <EmptyState
              icon={<BookUserIcon size={24} />}
              title={
                customers.length === 0
                  ? 'Tu libreta de fiado está lista'
                  : 'Seleccione un vecino de la lista'
              }
              description={
                customers.length === 0
                  ? 'Al agregar un vecino verás aquí su saldo vigente, historial inmutable, abonos y ajustes con respaldo del operador.'
                  : 'Aquí podrás ver su libreta inmutable, registrar abonos y aplicar ajustes compensatorios con respaldo del operador.'
              }
              actionLabel={
                customers.length === 0 ? 'Agregar primer vecino' : undefined
              }
              onAction={
                customers.length === 0
                  ? () => {
                      setEditingCustomer(null);
                      setCustomerModalOpen(true);
                    }
                  : undefined
              }
            />
          ) : (
            <div className="fiado-detail-content">
              <div className="fiado-detail-header">
                <div>
                  <div className="selected-badges">
                    {!selectedCustomer.active && (
                      <span className="pill pill--muted">Vecino inactivo</span>
                    )}
                    {selectedCustomer.overCreditLimit && (
                      <span className="pill pill--warning">
                        Supera tope referencial
                      </span>
                    )}
                  </div>
                  <h2 className="selected-name">{selectedCustomer.name}</h2>
                  {selectedCustomer.nicknameOrNote && (
                    <p className="panel-subtitle">
                      {selectedCustomer.nicknameOrNote}
                    </p>
                  )}
                  {selectedCustomer.phone && (
                    <p className="fiado-phone">Tel: {selectedCustomer.phone}</p>
                  )}
                </div>

                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      setEditingCustomer(selectedCustomer);
                      setCustomerModalOpen(true);
                    }}
                  >
                    Editar
                  </button>
                  <span className="row-actions-divider" aria-hidden="true" />
                  {selectedCustomer.active ? (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() =>
                        setConfirmAction({
                          type: 'deactivate',
                          customer: selectedCustomer,
                        })
                      }
                    >
                      Desactivar
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() =>
                        void handleReactivateCustomer(selectedCustomer)
                      }
                      disabled={reactivatingId !== null}
                    >
                      {reactivatingId === selectedCustomer.id
                        ? 'Reactivando…'
                        : 'Reactivar'}
                    </button>
                  )}
                  {selectedCustomer.entryCount === 0 && (
                    <button
                      type="button"
                      className="btn btn--danger-outline btn--sm"
                      onClick={() =>
                        setConfirmAction({
                          type: 'delete',
                          customer: selectedCustomer,
                        })
                      }
                    >
                      Eliminar
                    </button>
                  )}
                </div>
              </div>

              {/* Balance & Aging Grid */}
              <div className="fiado-metrics-grid">
                <div
                  className={`fiado-metric-box fiado-metric-box--hero ${
                    selectedCustomer.currentBalanceClp > 0
                      ? 'fiado-metric-box--hero-owing'
                      : 'fiado-metric-box--hero-clear'
                  }`}
                >
                  <span className="fiado-metric-label">Saldo actual</span>
                  <strong
                    className={`fiado-metric-value ${
                      selectedCustomer.currentBalanceClp > 0
                        ? 'text-danger-strong'
                        : selectedCustomer.currentBalanceClp < 0
                          ? 'text-success-strong'
                          : ''
                    }`}
                  >
                    {formatFiadoBalanceLabel(
                      selectedCustomer.currentBalanceClp
                    )}
                  </strong>
                </div>

                <div className="fiado-metric-box">
                  <span className="fiado-metric-label">Tope referencial</span>
                  <strong className="fiado-metric-value">
                    {selectedCustomer.creditLimitClp !== null
                      ? formatClp(selectedCustomer.creditLimitClp)
                      : 'Sin tope'}
                  </strong>
                </div>

                <div className="fiado-metric-box">
                  <span className="fiado-metric-label">
                    Antigüedad saldo impago
                  </span>
                  <strong className="fiado-metric-value">
                    {selectedCustomer.currentBalanceClp > 0 &&
                    selectedCustomer.oldestUnpaidAt !== null
                      ? formatDaysAgoLabel(selectedCustomer.daysUnpaid)
                      : 'Al día'}
                  </strong>
                </div>

                <div className="fiado-metric-box">
                  <span className="fiado-metric-label">Último abono</span>
                  <strong className="fiado-metric-value">
                    {selectedCustomer.daysSinceLastPayment !== null
                      ? formatDaysAgoLabel(
                          selectedCustomer.daysSinceLastPayment
                        )
                      : 'Sin abonos'}
                  </strong>
                </div>
              </div>

              {!activeOperator && (
                <div className="operator-gate-banner" role="alert">
                  <span>
                    Ingrese su PIN de operador para registrar abonos o ajustes en
                    la libreta.
                  </span>
                  <button
                    type="button"
                    className="btn btn--warning btn--sm"
                    onClick={() =>
                      onRequestOperatorPin(
                        'Active su PIN de operador para registrar movimientos en la libreta.'
                      )
                    }
                  >
                    Ingresar PIN
                  </button>
                </div>
              )}

              {/* Primary Ledger Actions */}
              <div className="fiado-action-bar">
                <button
                  type="button"
                  className="btn btn--success"
                  onClick={() => openEntryModal('payment')}
                  disabled={!activeOperator}
                >
                  Registrar abono
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => openEntryModal('adjustment')}
                  disabled={!activeOperator}
                >
                  Registrar ajuste
                </button>
              </div>

              {/* Immutability Notice */}
              <div className="immutable-notice" role="note">
                <strong>Libreta inmutable (solo registro):</strong> los
                movimientos históricos no se pueden editar ni eliminar. Si hubo
                un error de cobro o abono, utilice{' '}
                <strong>Registrar ajuste</strong> para agregar un movimiento
                compensatorio con motivo y operador.
              </div>

              {ledgerError && (
                <div className="alert alert--error" role="alert">
                  {ledgerError}
                </div>
              )}

              <h3 className="section-label">
                Historial de movimientos ({ledgerEntries.length})
              </h3>

              {isLoadingLedger ? (
                <p className="empty-inline">Cargando movimientos…</p>
              ) : ledgerEntries.length === 0 ? (
                <EmptyState
                  icon={<ReceiptIcon size={20} />}
                  title="Sin movimientos registrados todavía"
                  description="Las ventas fiadas del mostrador y los abonos que registres para este vecino aparecerán aquí ordenados cronológicamente."
                  compact
                />
              ) : (
                <div className="table-scroll">
                  <table className="catalog-table ledger-table">
                    <thead>
                      <tr>
                        <th>Fecha y hora</th>
                        <th>Tipo</th>
                        <th>Detalle / nota</th>
                        <th>Operador</th>
                        <th className="col-num">Monto</th>
                        <th className="col-num">Saldo</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ledgerEntries.map((entry) => {
                        const detailText =
                          entry.note ??
                          (entry.saleSummary
                            ? `${entry.saleSummary.productName} (${formatSaleQuantity(
                                entry.saleSummary.pricingMode,
                                entry.saleSummary.quantity,
                                entry.saleSummary.grams
                              )})`
                            : '—');

                        const badgeClass =
                          entry.entryType === 'charge'
                            ? 'pill--warning'
                            : entry.entryType === 'payment'
                              ? 'pill--success'
                              : 'pill--info';

                        return (
                          <tr key={entry.id}>
                            <td className="ledger-date-cell">
                              {formatChileShortDateTime(entry.createdAt)}
                            </td>
                            <td>
                              <span className={`pill ${badgeClass}`}>
                                {FIADO_ENTRY_TYPE_LABELS[entry.entryType]}
                              </span>
                            </td>
                            <td>
                              <div className="ledger-detail-text">
                                {detailText}
                              </div>
                              {entry.saleId !== null && (
                                <span className="cell-subtext">
                                  Venta #{entry.saleId}
                                </span>
                              )}
                            </td>
                            <td>{entry.operatorName}</td>
                            <td className="col-num">
                              <strong
                                className={
                                  entry.amountClp > 0
                                    ? 'text-danger-strong'
                                    : 'text-success-strong'
                                }
                              >
                                {formatSignedClp(entry.amountClp)}
                              </strong>
                            </td>
                            <td className="col-num">
                              <span className="ledger-running-balance">
                                {formatClp(entry.runningBalanceClp)}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <FiadoCustomerModal
        open={customerModalOpen}
        editingCustomer={editingCustomer}
        onSave={handleSaveCustomer}
        onClose={() => setCustomerModalOpen(false)}
      />

      <FiadoEntryModal
        open={entryModalMode !== null}
        mode={entryModalMode ?? 'payment'}
        customer={selectedCustomer}
        operator={activeOperator}
        onSubmitEntry={handleCreateLedgerEntry}
        onClose={() => setEntryModalMode(null)}
      />

      <ConfirmModal
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'delete'
            ? 'Eliminar vecino'
            : 'Desactivar vecino'
        }
        message={
          confirmAction?.type === 'delete'
            ? `¿Seguro que desea eliminar a "${confirmAction.customer.name}"? Esta acción no se puede deshacer.`
            : `¿Desactivar a "${confirmAction?.customer.name ?? ''}"? No aparecerá para nuevos fiados en el mostrador${
                (confirmAction?.customer.currentBalanceClp ?? 0) > 0
                  ? ` (aún mantiene saldo pendiente de ${formatClp(
                      confirmAction?.customer.currentBalanceClp ?? 0
                    )}, pero podrá seguir recibiendo abonos activando "Mostrar inactivos").`
                  : ', pero conservará su historial completo.'
              }`
        }
        confirmLabel={
          confirmAction?.type === 'delete' ? 'Sí, eliminar' : 'Sí, desactivar'
        }
        tone={confirmAction?.type === 'delete' ? 'danger' : 'warning'}
        busy={isConfirmBusy}
        onConfirm={() => void handleConfirmCustomerAction()}
        onCancel={() => {
          if (!isConfirmBusy) {
            setConfirmAction(null);
          }
        }}
      />
    </div>
  );
}
