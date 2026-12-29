import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createCashClose,
  fetchCashCloseHistory,
  fetchCashClosePreview,
} from '../api/reports';
import type {
  CashClosePreviewResponse,
  CashCloseRecord,
  CreateCashClosePayload,
  Operator,
} from '../types/domain';
import {
  formatBusinessDate,
  formatChileShortDateTime,
  formatClp,
  formatSignedClp,
} from '../utils/format';
import { useAppConfig } from '../context/AppConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { LockIcon, ReceiptIcon, ShieldCheckIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface CashClosePanelProps {
  activeOperator: Operator | null;
  onOpenBackups?: () => void;
  onRequestOperatorPin: (reason?: string) => void;
}

const HISTORY_LIMIT = 30;
const CHILEAN_DENOMINATIONS = [
  20000, 10000, 5000, 2000, 1000, 500, 100, 50, 10,
] as const;

function parseNonNegativeClp(raw: string, maxClpInput: number): number | null {
  const cleaned = raw.replace(/[^\d]/g, '');
  if (cleaned === '') {
    return null;
  }
  const parsed = Number.parseInt(cleaned, 10);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > maxClpInput) {
    return null;
  }
  return parsed;
}

function getDifferenceDescriptor(diffClp: number): {
  label: string;
  tone: 'ok' | 'warning' | 'danger';
} {
  if (diffClp === 0) {
    return { label: 'Cuadrado', tone: 'ok' };
  }
  if (diffClp > 0) {
    return { label: 'Sobrante', tone: 'warning' };
  }
  return { label: 'Faltante', tone: 'danger' };
}

export function CashClosePanel({
  activeOperator,
  onOpenBackups,
  onRequestOperatorPin,
}: CashClosePanelProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();
  const maxClpInput = storeConfig.limits.maxClpAmount;
  const [preview, setPreview] = useState<CashClosePreviewResponse | null>(null);
  const [history, setHistory] = useState<CashCloseRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [openingCashInput, setOpeningCashInput] = useState('0');
  const [countedCashInput, setCountedCashInput] = useState('');
  const [noteInput, setNoteInput] = useState('');
  const [showDenomCounter, setShowDenomCounter] = useState(false);
  const [denomCounts, setDenomCounts] = useState<Record<number, string>>({});

  const denomTotalClp = useMemo(() => {
    let total = 0;
    for (const denom of CHILEAN_DENOMINATIONS) {
      const raw = denomCounts[denom] ?? '';
      if (raw === '') {
        continue;
      }
      const count = Number.parseInt(raw, 10);
      if (Number.isSafeInteger(count) && count > 0) {
        total += count * denom;
      }
    }
    return total;
  }, [denomCounts]);

  const hasAnyDenomCount = useMemo(
    () =>
      CHILEAN_DENOMINATIONS.some((denom) => (denomCounts[denom] ?? '') !== ''),
    [denomCounts]
  );

  const [formError, setFormError] = useState<string | null>(null);

  const [pendingClose, setPendingClose] = useState<{
    payload: CreateCashClosePayload;
    expectedCashClp: number;
    differenceClp: number;
    businessDate: string;
    operatorName: string;
  } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const submittingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const loadData = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;

    setIsLoading(true);
    setLoadError(null);

    try {
      const [loadedPreview, loadedHistory] = await Promise.all([
        fetchCashClosePreview(controller.signal),
        fetchCashCloseHistory(HISTORY_LIMIT, controller.signal),
      ]);

      if (loadSeqRef.current !== seq) {
        return;
      }

      setPreview(loadedPreview);
      setHistory(loadedHistory);
    } catch (error) {
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      console.error('Error al cargar el arqueo de caja:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el estado de caja del día.'
      );
    } finally {
      if (!controller.signal.aborted && loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadData();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadData]);

  useEffect(() => {
    // Never retain stale operatorId in pending cash close confirmation across operator switches/locks.
    setPendingClose(null);
    if (activeOperator) {
      setFormError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const parsedOpening = useMemo(
    () => parseNonNegativeClp(openingCashInput, maxClpInput),
    [openingCashInput, maxClpInput]
  );
  const parsedCounted = useMemo(
    () => parseNonNegativeClp(countedCashInput, maxClpInput),
    [countedCashInput, maxClpInput]
  );

  const liveExpectedCashClp = useMemo(() => {
    if (!preview || parsedOpening === null) {
      return null;
    }
    return parsedOpening + preview.cashSalesClp + preview.fiadoPaymentsClp;
  }, [preview, parsedOpening]);

  const liveDifferenceClp = useMemo(() => {
    if (liveExpectedCashClp === null || parsedCounted === null) {
      return null;
    }
    return parsedCounted - liveExpectedCashClp;
  }, [liveExpectedCashClp, parsedCounted]);

  const handleSubmitForm = (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);

    if (!preview) {
      setFormError('Espere a que carguen los totales del día.');
      return;
    }

    if (preview.alreadyClosedToday) {
      setFormError('Ya existe un arqueo oficial registrado para hoy.');
      return;
    }

    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar el arqueo de caja del día.'
      );
      return;
    }

    if (parsedOpening === null) {
      setFormError('Ingrese una caja inicial válida ($0 o mayor).');
      return;
    }

    if (parsedCounted === null) {
      setFormError('Ingrese el efectivo contado en caja ($0 o mayor).');
      return;
    }

    const expectedCashClp =
      parsedOpening + preview.cashSalesClp + preview.fiadoPaymentsClp;
    const differenceClp = parsedCounted - expectedCashClp;
    const trimmedNote = noteInput.trim();

    setPendingClose({
      payload: {
        operatorId: activeOperator.id,
        openingCashClp: parsedOpening,
        countedCashClp: parsedCounted,
        note: trimmedNote === '' ? null : trimmedNote,
      },
      expectedCashClp,
      differenceClp,
      businessDate: preview.businessDate,
      operatorName: activeOperator.name,
    });
  };

  const handleConfirmClose = async () => {
    if (!pendingClose || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setFormError(null);

    try {
      const result = await createCashClose(pendingClose.payload);
      const saved = result.cashClose;
      const descriptor = getDifferenceDescriptor(saved.differenceClp);

      setPendingClose(null);
      setCountedCashInput('');
      setNoteInput('');
      setDenomCounts({});
      setShowDenomCounter(false);
      toastSuccess(
        `Arqueo guardado (${formatBusinessDate(saved.businessDate)})`,
        `Contado: ${formatClp(saved.countedCashClp)} · ${descriptor.label} (${formatSignedClp(saved.differenceClp)}) · ${saved.operatorName}`
      );
      try {
        await loadData();
      } catch (refreshError) {
        console.error('Error al refrescar historial tras registrar arqueo:', refreshError);
        setFormError(
          'El arqueo quedó guardado correctamente, pero no se pudo refrescar el historial. Presione Actualizar para verlo.'
        );
      }
    } catch (error) {
      console.error('Error al registrar arqueo de caja:', error);
      setPendingClose(null);
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el arqueo de caja.'
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const diffDescriptor =
    liveDifferenceClp === null
      ? null
      : getDifferenceDescriptor(liveDifferenceClp);

  return (
    <>
      {!activeOperator && (!preview || !preview.alreadyClosedToday) && (
        <OperatorGateBanner
          flush
          message="Active su PIN de operador para registrar el arqueo oficial de caja."
          buttonLabel="Ingresar PIN ahora"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN de operador para registrar el arqueo de caja del día.'
            )
          }
        />
      )}

      <div className="sheet-band sheet-band--compact">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">
              Arqueo de caja del día
              {preview ? ` · ${formatBusinessDate(preview.businessDate)}` : ''}
            </h3>
            <p className="panel-subtitle">
              Totales calculados en vivo en horario de Chile (
              {preview?.timeZone ?? storeConfig.store.timeZone}). Al confirmar,
              el servidor recalcula todo de forma segura.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => void loadData()}
            disabled={isLoading || isSubmitting}
          >
            {isLoading ? 'Actualizando…' : 'Actualizar'}
          </button>
        </div>

        {loadError && (
          <div className="alert alert--error" role="alert">
            {loadError}
          </div>
        )}

        {formError && (
          <div className="alert alert--error" role="alert">
            {formError}
          </div>
        )}

        {isLoading && !preview ? (
          <p className="empty-inline">Cargando movimientos del día…</p>
        ) : null}
      </div>

      {preview && (
        <>
          <div
            className="metric-strip metric-strip--4"
            aria-label="Resumen de movimientos de hoy"
          >
            <div className="metric-cell metric-cell--success">
              <span className="kpi-label">Ventas en efectivo hoy</span>
              <strong className="kpi-value">
                {formatClp(preview.cashSalesClp)}
              </strong>
              <span className="reports-kpi-meta">
                {preview.cashSalesCount}{' '}
                {preview.cashSalesCount === 1 ? 'venta' : 'ventas'}
              </span>
            </div>

            <div className="metric-cell metric-cell--brand">
              <span className="kpi-label">Abonos de fiado hoy</span>
              <strong className="kpi-value">
                {formatClp(preview.fiadoPaymentsClp)}
              </strong>
              <span className="reports-kpi-meta">
                {preview.fiadoPaymentsCount}{' '}
                {preview.fiadoPaymentsCount === 1 ? 'abono' : 'abonos'} en
                efectivo
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Fiado otorgado hoy (ref.)</span>
              <strong className="kpi-value">
                {formatClp(preview.fiadoChargesClp)}
              </strong>
              <span className="reports-kpi-meta">
                {preview.fiadoChargesCount}{' '}
                {preview.fiadoChargesCount === 1 ? 'cargo' : 'cargos'} · no suma
                a caja
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Merma registrada hoy (ref.)</span>
              <strong className="kpi-value">
                {formatClp(preview.mermaLossClp)}
              </strong>
              <span className="reports-kpi-meta">
                {preview.mermaCount}{' '}
                {preview.mermaCount === 1 ? 'registro' : 'registros'} · costo
                perdido
              </span>
            </div>
          </div>

          <div className="sheet-band">
            {preview.alreadyClosedToday && preview.existingClose ? (
              <div
                className="alert alert--warning alert--no-top"
                role="status"
              >
                <strong>
                  Cierre diario ya registrado para el{' '}
                  {formatBusinessDate(preview.existingClose.businessDate)}
                </strong>
                <p className="reports-closed-detail">
                  Registrado por{' '}
                  <strong>{preview.existingClose.operatorName}</strong> a las{' '}
                  {formatChileShortDateTime(preview.existingClose.closedAt)}.
                  Caja inicial:{' '}
                  <strong>
                    {formatClp(preview.existingClose.openingCashClp)}
                  </strong>{' '}
                  · Esperado:{' '}
                  <strong>
                    {formatClp(preview.existingClose.expectedCashClp)}
                  </strong>{' '}
                  · Contado:{' '}
                  <strong>
                    {formatClp(preview.existingClose.countedCashClp)}
                  </strong>{' '}
                  · Diferencia:{' '}
                  <strong>
                    {formatSignedClp(preview.existingClose.differenceClp)} (
                    {
                      getDifferenceDescriptor(
                        preview.existingClose.differenceClp
                      ).label
                    }
                    )
                  </strong>
                  .
                </p>
                {preview.postCloseActivity?.hasPostCloseMovements && (
                  <p className="reports-postclose-note" role="status">
                    <strong>Atención — movimientos posteriores al cierre:</strong>{' '}
                    después de las{' '}
                    {formatChileShortDateTime(preview.existingClose.closedAt)} se
                    registraron{' '}
                    {[
                      preview.postCloseActivity.cashSalesCount > 0
                        ? `${preview.postCloseActivity.cashSalesCount} ${
                            preview.postCloseActivity.cashSalesCount === 1
                              ? 'venta en efectivo'
                              : 'ventas en efectivo'
                          } (${formatClp(preview.postCloseActivity.cashSalesClp)})`
                        : null,
                      preview.postCloseActivity.fiadoPaymentsCount > 0
                        ? `${preview.postCloseActivity.fiadoPaymentsCount} ${
                            preview.postCloseActivity.fiadoPaymentsCount === 1
                              ? 'abono fiado'
                              : 'abonos fiado'
                          } (${formatClp(preview.postCloseActivity.fiadoPaymentsClp)})`
                        : null,
                      preview.postCloseActivity.fiadoChargesCount > 0
                        ? `${preview.postCloseActivity.fiadoChargesCount} ${
                            preview.postCloseActivity.fiadoChargesCount === 1
                              ? 'cargo fiado'
                              : 'cargos fiado'
                          } (${formatClp(preview.postCloseActivity.fiadoChargesClp)})`
                        : null,
                      preview.postCloseActivity.mermaCount > 0
                        ? `${preview.postCloseActivity.mermaCount} ${
                            preview.postCloseActivity.mermaCount === 1
                              ? 'merma'
                              : 'mermas'
                          }`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    . Los indicadores superiores reflejan el total del día completo;
                    el arqueo guardado conserva el corte original.
                  </p>
                )}
                {onOpenBackups && (
                  <div className="closed-backup-cta">
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={onOpenBackups}
                    >
                      <ShieldCheckIcon size={15} />
                      <span>Crear respaldo del cierre</span>
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <form className="reports-close-form" onSubmit={handleSubmitForm}>
                <div className="form-grid-2">
                  <div className="field">
                    <label
                      htmlFor="cash-close-opening"
                      className="field-label"
                    >
                      Caja inicial ($)
                    </label>
                    <input
                      id="cash-close-opening"
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      className="input input--lg input--numeric"
                      placeholder="Ej: 20000"
                      value={openingCashInput}
                      onChange={(event) => {
                        setOpeningCashInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                        );
                        setFormError(null);
                      }}
                      disabled={isSubmitting}
                      required
                    />
                    <span className="field-hint">
                      Sencillo con el que partió la caja hoy ($0 o más).
                    </span>
                  </div>

                  <div className="field">
                    <label
                      htmlFor="cash-close-counted"
                      className="field-label"
                    >
                      Efectivo contado ($)
                    </label>
                    <input
                      id="cash-close-counted"
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      className="input input--lg input--numeric"
                      placeholder="Ej: 145500"
                      value={countedCashInput}
                      onChange={(event) => {
                        setCountedCashInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                        );
                        setFormError(null);
                      }}
                      disabled={isSubmitting}
                      required
                    />
                    <span className="field-hint">
                      Total real contado físicamente en el cajón.
                    </span>
                  </div>
                </div>

                <div className="denom-toggle-row">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      showDenomCounter ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setShowDenomCounter((prev) => !prev)}
                    aria-expanded={showDenomCounter}
                    disabled={isSubmitting}
                  >
                    {showDenomCounter
                      ? 'Ocultar contador de billetes y monedas'
                      : 'Contar por billetes y monedas (opcional)'}
                  </button>
                  {!showDenomCounter && denomTotalClp > 0 && (
                    <span className="field-hint tabular-nums">
                      Último desglose: <strong>{formatClp(denomTotalClp)}</strong>
                    </span>
                  )}
                </div>

                {showDenomCounter && (
                  <div
                    className="denom-panel"
                    aria-label="Contador de billetes y monedas chilenas"
                  >
                    <div className="denom-grid">
                      {CHILEAN_DENOMINATIONS.map((denom) => {
                        const rawVal = denomCounts[denom] ?? '';
                        const qty =
                          rawVal === '' ? 0 : Number.parseInt(rawVal, 10) || 0;
                        const subtotal = qty * denom;
                        const isBill = denom >= 1000;
                        return (
                          <div key={denom} className="denom-row">
                            <label
                              htmlFor={`denom-${denom}`}
                              className="denom-label tabular-nums"
                            >
                              <span
                                className={`denom-badge ${
                                  isBill
                                    ? 'denom-badge--bill'
                                    : 'denom-badge--coin'
                                }`}
                              >
                                {isBill ? 'Billete' : 'Moneda'}
                              </span>
                              <strong>{formatClp(denom)}</strong>
                            </label>
                            <input
                              id={`denom-${denom}`}
                              type="text"
                              inputMode="numeric"
                              maxLength={4}
                              className="input input--compact input--numeric denom-input"
                              placeholder="0"
                              value={rawVal}
                              onChange={(event) => {
                                const cleaned = event.target.value
                                  .replace(/[^\d]/g, '')
                                  .slice(0, 4);
                                setDenomCounts((prev) => ({
                                  ...prev,
                                  [denom]: cleaned,
                                }));
                              }}
                              disabled={isSubmitting}
                            />
                            <span className="denom-subtotal tabular-nums">
                              {subtotal > 0 ? formatClp(subtotal) : '—'}
                            </span>
                          </div>
                        );
                      })}
                    </div>

                    <div className="denom-footer">
                      <div className="denom-footer-total">
                        <span className="cash-preview-label">
                          Total desglosado
                        </span>
                        <strong className="denom-total-value tabular-nums">
                          {formatClp(denomTotalClp)}
                        </strong>
                      </div>
                      <div className="denom-footer-actions">
                        {hasAnyDenomCount && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => setDenomCounts({})}
                            disabled={isSubmitting}
                          >
                            Limpiar conteo
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn--primary btn--sm"
                          onClick={() => {
                            if (denomTotalClp > maxClpInput) {
                              setFormError(
                                `El total desglosado supera el máximo permitido (${formatClp(maxClpInput)}).`
                              );
                              return;
                            }
                            setCountedCashInput(String(denomTotalClp));
                            setFormError(null);
                          }}
                          disabled={isSubmitting || !hasAnyDenomCount}
                        >
                          Usar {formatClp(denomTotalClp)} en efectivo contado
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                <div className="field">
                  <label htmlFor="cash-close-note" className="field-label">
                    Nota del cierre (opcional)
                  </label>
                  <input
                    id="cash-close-note"
                    type="text"
                    className="input"
                    maxLength={240}
                    placeholder="Ej: Sin novedades, vuelto ok"
                    value={noteInput}
                    onChange={(event) => setNoteInput(event.target.value)}
                    disabled={isSubmitting}
                  />
                </div>

                <div
                  className={`cash-preview-box ${
                    diffDescriptor
                      ? `cash-preview-box--${diffDescriptor.tone}`
                      : ''
                  }`}
                >
                  <div className="cash-preview-item">
                    <span className="cash-preview-label">
                      Efectivo esperado en caja
                    </span>
                    <strong className="cash-preview-value">
                      {liveExpectedCashClp === null
                        ? '—'
                        : formatClp(liveExpectedCashClp)}
                    </strong>
                    <span className="cash-preview-sub">
                      Caja inicial + Ventas efectivo + Abonos fiado
                    </span>
                  </div>

                  <div className="cash-preview-item">
                    <span className="cash-preview-label">
                      Diferencia estimada
                    </span>
                    <strong className="cash-preview-value">
                      {liveDifferenceClp === null
                        ? 'Ingrese efectivo contado'
                        : `${formatSignedClp(liveDifferenceClp)} · ${diffDescriptor?.label ?? ''}`}
                    </strong>
                    <span className="cash-preview-sub">
                      {liveDifferenceClp === null
                        ? 'Contado − Esperado'
                        : liveDifferenceClp === 0
                          ? 'La caja cuadra exacto.'
                          : liveDifferenceClp > 0
                            ? 'Hay efectivo a favor respecto a lo registrado.'
                            : 'Falta efectivo respecto a lo registrado.'}
                    </span>
                  </div>
                </div>

                <div className="inventory-form-actions">
                  {activeOperator ? (
                    <button
                      type="submit"
                      className="btn btn--success btn--lg"
                      disabled={isSubmitting}
                    >
                      <span>
                        {isSubmitting
                          ? 'Guardando cierre…'
                          : 'Cerrar caja del día'}
                      </span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--warning btn--lg"
                      onClick={() =>
                        onRequestOperatorPin(
                          'Ingrese su PIN de operador para registrar el arqueo de caja del día.'
                        )
                      }
                    >
                      <LockIcon size={17} />
                      <span>Ingresar PIN para cerrar caja</span>
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </>
      )}

      <div className="sheet-band sheet-band--flush">
        <div className="sheet-header sheet-header--compact">
          <div>
            <h3 className="panel-heading">Historial de cierres diarios</h3>
            <p className="panel-subtitle">
              Últimos arqueos registrados, ordenados del más reciente al más
              antiguo.
            </p>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="sheet-band sheet-band--compact">
            <EmptyState
              icon={<ReceiptIcon size={20} />}
              title="Aún no hay arqueos de caja registrados"
              description="Al cerrar la caja al final del día, cada arqueo quedará guardado aquí con su diferencia y operador."
              compact
            />
          </div>
        ) : (
          <div className="table-flush">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th className="col-num">Inicial</th>
                  <th className="col-num">Efectivo / Abonos</th>
                  <th className="col-num">Esperado</th>
                  <th className="col-num">Contado</th>
                  <th className="col-num">Diferencia</th>
                  <th className="col-num">Ref. (Fiado / Merma)</th>
                  <th>Operador</th>
                  <th>Nota</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => {
                  const diff = getDifferenceDescriptor(item.differenceClp);
                  const diffPillTone =
                    diff.tone === 'ok' ? 'success' : diff.tone;
                  return (
                    <tr key={item.id}>
                      <td>
                        <strong className="tabular-nums">
                          {formatBusinessDate(item.businessDate)}
                        </strong>
                        <div className="table-subtext tabular-nums">
                          {formatChileShortDateTime(item.closedAt)}
                        </div>
                      </td>
                      <td className="col-num">
                        {formatClp(item.openingCashClp)}
                      </td>
                      <td className="col-num">
                        <div>{formatClp(item.cashSalesClp)}</div>
                        <div className="table-subtext">
                          Abonos: {formatClp(item.fiadoPaymentsClp)}
                        </div>
                      </td>
                      <td className="col-num">
                        <strong>{formatClp(item.expectedCashClp)}</strong>
                      </td>
                      <td className="col-num">
                        <strong>{formatClp(item.countedCashClp)}</strong>
                      </td>
                      <td className="col-num">
                        <span className={`pill pill--${diffPillTone}`}>
                          {formatSignedClp(item.differenceClp)} ({diff.label})
                        </span>
                      </td>
                      <td className="col-num">
                        <div className="cash-ref-cell">
                          <span>Fiado: {formatClp(item.fiadoChargesClp)}</span>
                          <span className="table-subtext">
                            Merma: {formatClp(item.mermaLossClp)}
                          </span>
                        </div>
                      </td>
                      <td>{item.operatorName}</td>
                      <td>{item.note ?? '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ConfirmModal
        open={pendingClose !== null}
        title="Confirmar cierre de caja del día"
        message={
          pendingClose
            ? `Se registrará el arqueo oficial del ${formatBusinessDate(pendingClose.businessDate)} por ${pendingClose.operatorName}. Caja inicial: ${formatClp(pendingClose.payload.openingCashClp)} · Esperado: ${formatClp(pendingClose.expectedCashClp)} · Contado: ${formatClp(pendingClose.payload.countedCashClp)} · Diferencia: ${formatSignedClp(pendingClose.differenceClp)} (${getDifferenceDescriptor(pendingClose.differenceClp).label}). Solo se permite un cierre oficial por día.`
            : ''
        }
        confirmLabel="Sí, registrar arqueo"
        tone={
          pendingClose && pendingClose.differenceClp < 0 ? 'warning' : 'primary'
        }
        busy={isSubmitting}
        onConfirm={() => void handleConfirmClose()}
        onCancel={() => {
          if (!isSubmitting) {
            setPendingClose(null);
          }
        }}
      />
    </>
  );
}
