import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createFiadoCustomer,
  createFiadoEntry,
  deleteFiadoCustomer,
  fetchFiadoCustomerLedger,
  patchFiadoCustomerStatus,
  updateFiadoCustomer,
} from '../api/fiado';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  CreateFiadoEntryPayload,
  FiadoCustomer,
  FiadoCustomerPayload,
  FiadoEntryType,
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
  normalizeSearchText,
  renderFiadoSummaryMessage,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import {
  FiadoCustomerModal,
  type FiadoCustomerFormValues,
} from './FiadoCustomerModal';
import { FiadoEntryModal } from './FiadoEntryModal';
import {
  ArrowRightIcon,
  BookUserIcon,
  CopyIcon,
  PlusIcon,
  ReceiptIcon,
} from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface FiadoViewProps {
  customers: FiadoCustomer[];
  isLoading: boolean;
  activeOperator: Operator | null;
  onStartFiadoCounter?: (customerId: number) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onCustomersChanged: () => Promise<void>;
}

type BalanceFilter = 'all' | 'owing' | 'settled';
type LedgerEntryFilter = 'all' | FiadoEntryType;

export function FiadoView({
  customers,
  isLoading,
  activeOperator,
  onStartFiadoCounter,
  onRequestOperatorPin,
  onCustomersChanged,
}: FiadoViewProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess, toastError } = useToast();
  const [searchTerm, setSearchTerm] = useState('');
  const [balanceFilter, setBalanceFilter] = useState<BalanceFilter>('all');
  const [ledgerFilter, setLedgerFilter] = useState<LedgerEntryFilter>('all');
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
  const confirmSubmittingRef = useRef(false);
  const [reactivatingId, setReactivatingId] = useState<number | null>(null);
  const reactivatingRef = useRef(false);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeOperator) {
      setEntryModalMode(null);
      setConfirmAction(null);
    } else {
      setFeedbackError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  useEffect(() => {
    setLedgerFilter('all');
  }, [selectedCustomerId]);

  const filteredLedgerEntries = useMemo(() => {
    if (ledgerFilter === 'all') {
      return ledgerEntries;
    }
    return ledgerEntries.filter((entry) => entry.entryType === ledgerFilter);
  }, [ledgerEntries, ledgerFilter]);

  const handleCopyNeighborSummary = async (customer: FiadoCustomer) => {
    const message = renderFiadoSummaryMessage(
      storeConfig.fiado.summaryTemplate,
      {
        customerName: customer.name,
        storeName: storeConfig.store.name,
        balanceClp: customer.currentBalanceClp,
      }
    );

    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(message);
        toastSuccess(
          'Resumen copiado',
          `Listo para pegar y enviar a ${customer.name}.`
        );
      } else {
        toastError(
          'No se pudo copiar automáticamente',
          'Su navegador no permite copiar al portapapeles en este contexto.'
        );
      }
    } catch (error) {
      console.error('Error al copiar resumen de saldo:', error);
      toastError(
        'No se pudo copiar el resumen',
        'Intente nuevamente o revise los permisos del navegador.'
      );
    }
  };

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

  const indexedCustomers = useMemo(
    () =>
      customers.map((customer) => ({
        customer,
        normalizedName: normalizeSearchText(customer.name),
        normalizedNote: customer.nicknameOrNote
          ? normalizeSearchText(customer.nicknameOrNote)
          : '',
        lowerPhone: customer.phone ? customer.phone.toLowerCase() : '',
      })),
    [customers]
  );

  const visibleCustomers = useMemo(() => {
    const normalizedQuery = normalizeSearchText(searchTerm);

    const results: FiadoCustomer[] = [];
    for (const entry of indexedCustomers) {
      const { customer } = entry;
      if (!showInactive && !customer.active) {
        continue;
      }
      if (balanceFilter === 'owing' && customer.currentBalanceClp <= 0) {
        continue;
      }
      if (balanceFilter === 'settled' && customer.currentBalanceClp > 0) {
        continue;
      }
      if (normalizedQuery !== '') {
        if (
          !entry.normalizedName.includes(normalizedQuery) &&
          !entry.normalizedNote.includes(normalizedQuery) &&
          !entry.lowerPhone.includes(normalizedQuery)
        ) {
          continue;
        }
      }
      results.push(customer);
    }
    return results;
  }, [indexedCustomers, searchTerm, balanceFilter, showInactive]);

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
      if (!controller.signal.aborted && ledgerReqIdRef.current === reqId) {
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
    values: FiadoCustomerFormValues,
    editingId: number | null
  ) => {
    setFeedbackError(null);

    if (!activeOperator) {
      onRequestOperatorPin(
        'Active su PIN de operador para agregar o editar vecinos en la libreta.'
      );
      throw new Error(
        'Debe ingresar su PIN de operador para guardar cambios en la libreta.'
      );
    }

    const payload: FiadoCustomerPayload = {
      ...values,
      operatorId: activeOperator.id,
    };

    if (editingId === null) {
      const created = await createFiadoCustomer(payload);
      setSelectedCustomerId(created.id);
      toastSuccess(
        'Vecino agregado',
        `"${created.name}" ya está disponible en Fiado vecinos.`
      );
      try {
        await onCustomersChanged();
      } catch (refreshError) {
        console.error('Error al refrescar vecinos tras crear ficha:', refreshError);
        setFeedbackError(
          'El vecino quedó guardado, pero no se pudo refrescar la lista. Recargue para verlo.'
        );
      }
    } else {
      const updated = await updateFiadoCustomer(editingId, payload);
      toastSuccess('Ficha actualizada', `Cambios guardados para "${updated.name}".`);
      try {
        await onCustomersChanged();
        if (selectedCustomerId === updated.id) {
          await loadCustomerLedger(updated.id);
        }
      } catch (refreshError) {
        console.error(
          'Error al refrescar vecinos tras actualizar ficha:',
          refreshError
        );
        setFeedbackError(
          'La ficha quedó actualizada, pero no se pudo refrescar la pantalla. Recargue para ver los cambios.'
        );
      }
    }
  };

  const handleReactivateCustomer = async (customer: FiadoCustomer) => {
    if (reactivatingRef.current) {
      return;
    }
    if (!activeOperator) {
      setFeedbackError(
        'Ingrese su PIN de operador antes de reactivar un vecino.'
      );
      onRequestOperatorPin(
        `Active su PIN de operador para reactivar a "${customer.name}".`
      );
      return;
    }
    reactivatingRef.current = true;
    setReactivatingId(customer.id);
    setFeedbackError(null);
    try {
      await patchFiadoCustomerStatus(customer.id, true, activeOperator.id);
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
    if (!confirmAction || confirmSubmittingRef.current) {
      return;
    }

    if (!activeOperator) {
      setConfirmAction(null);
      onRequestOperatorPin(
        'Active su PIN de operador para modificar el directorio de fiado.'
      );
      return;
    }

    confirmSubmittingRef.current = true;
    setIsConfirmBusy(true);
    setFeedbackError(null);

    try {
      if (confirmAction.type === 'deactivate') {
        await patchFiadoCustomerStatus(
          confirmAction.customer.id,
          false,
          activeOperator.id
        );
        toastSuccess(
          'Vecino desactivado',
          `"${confirmAction.customer.name}" conserva su historial completo.`
        );
      } else {
        await deleteFiadoCustomer(confirmAction.customer.id, activeOperator.id);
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
      confirmSubmittingRef.current = false;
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

  const openCustomerModal = (customer: FiadoCustomer | null) => {
    setFeedbackError(null);
    if (!activeOperator) {
      setFeedbackError(
        'Ingrese su PIN de operador antes de agregar o editar vecinos.'
      );
      onRequestOperatorPin(
        customer
          ? `Active su PIN de operador para editar a "${customer.name}".`
          : 'Active su PIN de operador para agregar un nuevo vecino de confianza.'
      );
      return;
    }
    setEditingCustomer(customer);
    setCustomerModalOpen(true);
  };

  const requestCustomerConfirm = (
    type: 'deactivate' | 'delete',
    customer: FiadoCustomer
  ) => {
    setFeedbackError(null);
    if (!activeOperator) {
      setFeedbackError(
        type === 'delete'
          ? 'Ingrese su PIN de operador antes de eliminar un vecino.'
          : 'Ingrese su PIN de operador antes de desactivar un vecino.'
      );
      onRequestOperatorPin(
        type === 'delete'
          ? `Active su PIN de operador para eliminar a "${customer.name}".`
          : `Active su PIN de operador para desactivar a "${customer.name}".`
      );
      return;
    }
    setConfirmAction({ type, customer });
  };

  return (
    <section className="sheet" aria-label="Libreta de fiado de vecinos">
      {/* Unified Header */}
      <div className="sheet-header">
        <div>
          <h2 className="panel-heading">Fiado vecinos</h2>
          <p className="panel-subtitle">
            Directorio de vecinos de confianza, saldos vigentes y libreta
            inmutable de cargos y abonos.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => openCustomerModal(null)}
        >
          <PlusIcon size={16} />
          <span>Nuevo vecino</span>
        </button>
      </div>

      {/* Unified 3-Cell Hairline Metric Strip */}
      <div className="metric-strip metric-strip--3" aria-label="Resumen de fiado">
        <div className="metric-cell metric-cell--brand">
          <span className="kpi-label">Total fiado por cobrar</span>
          <strong className="kpi-value">
            {formatClp(summary.totalReceivableClp)}
          </strong>
        </div>
        <div className="metric-cell">
          <span className="kpi-label">Vecinos con saldo pendiente</span>
          <strong className="kpi-value">{summary.customersOwingCount}</strong>
        </div>
        <div
          className={`metric-cell ${
            summary.overLimitCount > 0 ? 'metric-cell--warning' : ''
          }`}
        >
          <span className="kpi-label">Sobre tope referencial</span>
          <strong className="kpi-value">{summary.overLimitCount}</strong>
        </div>
      </div>

      {feedbackError && (
        <div className="sheet-alert-wrap">
          <div className="alert alert--error" role="alert">
            {feedbackError}
          </div>
        </div>
      )}

      {/* Seamless Master-Detail Workbench Split */}
      <div className="fiado-master-detail">
        {/* Left Directory Rail (#F9F6F0) */}
        <aside
          className="fiado-directory-rail"
          aria-label="Lista de vecinos con libreta"
        >
          <div className="fiado-directory-controls">
            <input
              type="text"
              className="input"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder="Buscar vecino o apodo…"
              aria-label="Buscar vecino"
            />

            <div
              className="filter-pills"
              role="group"
              aria-label="Filtrar por saldo"
            >
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  balanceFilter === 'all' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('all')}
              >
                Todos
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  balanceFilter === 'owing' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('owing')}
              >
                Con deuda
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  balanceFilter === 'settled' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setBalanceFilter('settled')}
              >
                Al día
              </button>
            </div>

            <label className="checkbox-row">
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
            <div className="sheet-band">
              <EmptyState
                icon={<BookUserIcon size={22} />}
                title="Aún no hay vecinos registrados"
                description="Agrega a tus vecinos de confianza para llevar su libreta digital con saldos y abonos."
                actionLabel="Agregar primer vecino"
                onAction={() => openCustomerModal(null)}
                compact
              />
            </div>
          ) : visibleCustomers.length === 0 ? (
            <div className="sheet-band">
              <EmptyState
                icon={<BookUserIcon size={20} />}
                title="Sin coincidencias en el filtro"
                description="Prueba con otro nombre o limpia los filtros para ver a todos tus vecinos."
                actionLabel="Limpiar filtros"
                actionTone="secondary"
                onAction={resetFilters}
                compact
              />
            </div>
          ) : (
            <ul className="fiado-directory-list">
              {visibleCustomers.map((customer) => {
                const isSelected = selectedCustomer?.id === customer.id;
                return (
                  <li key={customer.id}>
                    <button
                      type="button"
                      className={`neighbor-row ${
                        isSelected ? 'neighbor-row--selected' : ''
                      } ${!customer.active ? 'neighbor-row--inactive' : ''}`}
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
                              Saldo desde{' '}
                              {formatDaysAgoLabel(customer.daysUnpaid)}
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
        </aside>

        {/* Right Detail & Immutable Ledger Pane (#FFFFFF) */}
        <div
          className="fiado-detail-pane"
          aria-label="Detalle y libreta del vecino"
        >
          {!selectedCustomer ? (
            <div className="fiado-detail-empty">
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
                    ? () => openCustomerModal(null)
                    : undefined
                }
              />
            </div>
          ) : (
            <>
              <div className="fiado-detail-section">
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
                      <p className="fiado-phone">
                        Tel: {selectedCustomer.phone}
                      </p>
                    )}
                  </div>

                  <div className="row-actions">
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => openCustomerModal(selectedCustomer)}
                    >
                      Editar
                    </button>
                    <span className="row-actions-divider" aria-hidden="true" />
                    {selectedCustomer.active ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() =>
                          requestCustomerConfirm('deactivate', selectedCustomer)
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
                    <button
                      type="button"
                      className="btn btn--danger-outline btn--sm"
                      onClick={() =>
                        requestCustomerConfirm('delete', selectedCustomer)
                      }
                    >
                      Eliminar
                    </button>
                  </div>
                </div>

                {/* Inline Hairline 4-Cell Metric Strip */}
                <div className="metric-strip metric-strip--4 metric-strip--inset">
                  <div
                    className={`metric-cell ${
                      selectedCustomer.currentBalanceClp > 0
                        ? 'metric-cell--danger'
                        : 'metric-cell--success'
                    }`}
                  >
                    <span className="fiado-metric-label">Saldo actual</span>
                    <strong className="fiado-metric-value">
                      {formatFiadoBalanceLabel(
                        selectedCustomer.currentBalanceClp
                      )}
                    </strong>
                  </div>

                  <div className="metric-cell">
                    <span className="fiado-metric-label">Tope referencial</span>
                    <strong className="fiado-metric-value">
                      {selectedCustomer.creditLimitClp !== null
                        ? formatClp(selectedCustomer.creditLimitClp)
                        : 'Sin tope'}
                    </strong>
                  </div>

                  <div className="metric-cell">
                    <span className="fiado-metric-label">Antigüedad impaga</span>
                    <strong className="fiado-metric-value">
                      {selectedCustomer.currentBalanceClp > 0 &&
                      selectedCustomer.oldestUnpaidAt !== null
                        ? formatDaysAgoLabel(selectedCustomer.daysUnpaid)
                        : 'Al día'}
                    </strong>
                  </div>

                  <div className="metric-cell">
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
                  <OperatorGateBanner
                    role="alert"
                    message="Ingrese su PIN de operador para registrar abonos o ajustes en la libreta."
                    onRequestPin={() =>
                      onRequestOperatorPin(
                        'Active su PIN de operador para registrar movimientos en la libreta.'
                      )
                    }
                  />
                )}

                {/* Primary Ledger Actions */}
                <div className="fiado-action-bar">
                  {selectedCustomer.active && onStartFiadoCounter && (
                    <button
                      type="button"
                      className="btn btn--primary"
                      onClick={() => onStartFiadoCounter(selectedCustomer.id)}
                    >
                      <span>Anotar compra fiada</span>
                      <ArrowRightIcon size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn btn--success"
                    onClick={() => openEntryModal('payment')}
                    title={
                      !activeOperator
                        ? 'Pedirá PIN de operador para registrar abono'
                        : undefined
                    }
                  >
                    Registrar abono
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary"
                    onClick={() => openEntryModal('adjustment')}
                    title={
                      !activeOperator
                        ? 'Pedirá PIN de operador para registrar ajuste'
                        : undefined
                    }
                  >
                    Registrar ajuste
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void handleCopyNeighborSummary(selectedCustomer)}
                    title="Copiar resumen de saldo al portapapeles"
                  >
                    <CopyIcon size={15} />
                    <span>Copiar saldo</span>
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
              </div>

              <div className="fiado-ledger-bar">
                <h3 className="fiado-ledger-heading">
                  Historial de movimientos ({filteredLedgerEntries.length}
                  {ledgerFilter !== 'all' ? ` de ${ledgerEntries.length}` : ''})
                </h3>
                {ledgerEntries.length > 0 && (
                  <div
                    className="filter-pills"
                    role="group"
                    aria-label="Filtrar movimientos de libreta"
                  >
                    {(
                      [
                        ['all', 'Todos'],
                        ['charge', 'Cargos'],
                        ['payment', 'Abonos'],
                        ['adjustment', 'Ajustes'],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          ledgerFilter === value ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setLedgerFilter(value)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {isLoadingLedger ? (
                <div className="sheet-band">
                  <p className="empty-inline">Cargando movimientos…</p>
                </div>
              ) : ledgerEntries.length === 0 ? (
                <div className="sheet-band">
                  <EmptyState
                    icon={<ReceiptIcon size={20} />}
                    title="Sin movimientos registrados todavía"
                    description="Las ventas fiadas del mostrador y los abonos que registres para este vecino aparecerán aquí ordenados cronológicamente."
                    compact
                  />
                </div>
              ) : filteredLedgerEntries.length === 0 ? (
                <div className="sheet-band">
                  <EmptyState
                    icon={<ReceiptIcon size={20} />}
                    title="Sin movimientos en este filtro"
                    description="No hay registros de este tipo para este vecino."
                    actionLabel="Ver todos los movimientos"
                    actionTone="secondary"
                    onAction={() => setLedgerFilter('all')}
                    compact
                  />
                </div>
              ) : (
                <div className="table-flush">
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
                      {filteredLedgerEntries.map((entry) => {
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
                              {entry.saleItems && entry.saleItems.length > 1 && (
                                <details className="ledger-items-details">
                                  <summary className="ledger-items-summary">
                                    Ver detalle completo ({entry.saleItems.length}{' '}
                                    productos)
                                  </summary>
                                  <ul className="ledger-items-list">
                                    {entry.saleItems.map((saleItem) => (
                                      <li
                                        key={saleItem.id}
                                        className="ledger-items-row"
                                      >
                                        <span>
                                          <strong>{saleItem.productName}</strong>
                                          {!saleItem.isMisc && (
                                            <span className="cell-subtext">
                                              {' · '}
                                              {formatSaleQuantity(
                                                saleItem.pricingMode,
                                                saleItem.quantity,
                                                saleItem.grams
                                              )}
                                            </span>
                                          )}
                                        </span>
                                        <span className="tabular-nums">
                                          {formatClp(saleItem.totalClp)}
                                        </span>
                                      </li>
                                    ))}
                                  </ul>
                                </details>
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
            </>
          )}
        </div>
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
            ? confirmAction.customer.entryCount === 0
              ? `¿Seguro que desea eliminar a "${confirmAction.customer.name}"? Esta acción no se puede deshacer.`
              : confirmAction.customer.currentBalanceClp !== 0
                ? `¿Seguro que desea eliminar a "${confirmAction.customer.name}" de la libreta? Atención: aún registra ${formatFiadoBalanceLabel(
                    confirmAction.customer.currentBalanceClp
                  )}. Se retirará del directorio y del mostrador, pero sus movimientos históricos se conservarán intactos en el registro.`
                : `¿Seguro que desea eliminar a "${confirmAction.customer.name}" de la libreta? Se retirará del directorio y del mostrador, conservando sus movimientos históricos intactos en el registro.`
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
    </section>
  );
}
