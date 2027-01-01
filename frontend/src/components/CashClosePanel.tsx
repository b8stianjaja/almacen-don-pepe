import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createCashMovement,
  createShiftHandover,
  voidCashMovement,
} from '../api/operations';
import {
  createCashClose,
  fetchCashCloseHistory,
  fetchCashClosePreview,
} from '../api/reports';
import type {
  CashClosePreviewResponse,
  CashCloseRecord,
  CashMovementCategory,
  CashMovementRecord,
  CashMovementType,
  CreateCashClosePayload,
  FiadoPaymentMethod,
  Operator,
} from '../types/domain';
import {
  CASH_MOVEMENT_CATEGORY_LABELS,
  CASH_MOVEMENT_TYPE_LABELS,
  FIADO_PAYMENT_METHOD_LABELS,
  formatBusinessDate,
  formatChileShortDateTime,
  formatClp,
  formatSignedClp,
} from '../utils/format';
import { useAppConfig } from '../context/AppConfigContext';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { CopyIcon, LockIcon, ReceiptIcon, ShieldCheckIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';
import { useModalDialog } from '../utils/useModalDialog';

interface CashClosePanelProps {
  operators?: Operator[];
  activeOperator: Operator | null;
  onOpenBackups?: () => void;
  onRequestOperatorPin: (reason?: string) => void;
}

const MOVEMENT_CATEGORIES_BY_TYPE: Record<
  CashMovementType,
  readonly CashMovementCategory[]
> = {
  cash_in: ['sencillo', 'otro'],
  withdrawal: ['retiro_caja', 'otro'],
  expense: [
    'luz_agua_gas',
    'bolsas_insumos',
    'aseo',
    'flete_pasaje',
    'arriendo',
    'mantencion',
    'personal',
    'otro',
  ],
};

function buildCashCloseWhatsappSummary(
  close: CashCloseRecord,
  storeName: string
): string {
  const diff = getDifferenceDescriptor(close.differenceClp);
  const lines = [
    `*Cierre de caja · ${storeName}*`,
    `Fecha: ${formatBusinessDate(close.businessDate)} (${close.operatorName})`,
    `---`,
    `Ventas efectivo: ${formatClp(close.cashSalesClp)}`,
    (close.transferSalesClp ?? 0) > 0
      ? `Ventas transferencia: ${formatClp(close.transferSalesClp ?? 0)}`
      : null,
    (close.cardSalesClp ?? 0) > 0
      ? `Ventas tarjeta (manual): ${formatClp(close.cardSalesClp ?? 0)}`
      : null,
    `Abonos fiado efectivo: ${formatClp(close.fiadoPaymentsClp)}`,
    (close.fiadoTransferPaymentsClp ?? 0) > 0
      ? `Abonos fiado transf.: ${formatClp(close.fiadoTransferPaymentsClp ?? 0)}`
      : null,
    (close.cashInClp ?? 0) > 0
      ? `Sencillo / ingresos: +${formatClp(close.cashInClp ?? 0)}`
      : null,
    (close.cashOutClp ?? 0) > 0
      ? `Retiros y gastos ef.: -${formatClp(close.cashOutClp ?? 0)}`
      : null,
    (close.returnableRefundsClp ?? 0) > 0
      ? `Envases devueltos: -${formatClp(close.returnableRefundsClp ?? 0)}`
      : null,
    `---`,
    `Inicial: ${formatClp(close.openingCashClp)}`,
    `Esperado en cajón: ${formatClp(close.expectedCashClp)}`,
    `Contado: ${formatClp(close.countedCashClp)}`,
    `Cuadre: ${formatSignedClp(close.differenceClp)} (${diff.label})`,
    `---`,
    `Fiado otorgado hoy: ${formatClp(close.fiadoChargesClp)}`,
    (close.expensesTotalClp ?? 0) > 0
      ? `Gastos totales del día: ${formatClp(close.expensesTotalClp ?? 0)}`
      : null,
    close.mermaLossClp > 0 ? `Merma: ${formatClp(close.mermaLossClp)}` : null,
    close.note ? `Nota: ${close.note}` : null,
  ];
  return lines.filter(Boolean).join('\n');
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
  operators = [],
  activeOperator,
  onOpenBackups,
  onRequestOperatorPin,
}: CashClosePanelProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess, toastWarning } = useToast();
  const maxClpInput = storeConfig.limits.maxClpAmount;
  const [preview, setPreview] = useState<CashClosePreviewResponse | null>(null);
  const [history, setHistory] = useState<CashCloseRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Petty cash movement form state
  const [movType, setMovType] = useState<CashMovementType>('expense');
  const [movCategory, setMovCategory] =
    useState<CashMovementCategory>('bolsas_insumos');
  const [movMethod, setMovMethod] = useState<FiadoPaymentMethod>('cash');
  const [movAmountInput, setMovAmountInput] = useState('');
  const [movDescInput, setMovDescInput] = useState('');
  const [isSavingMov, setIsSavingMov] = useState(false);
  const [movError, setMovError] = useState<string | null>(null);
  const [pendingVoidMov, setPendingVoidMov] =
    useState<CashMovementRecord | null>(null);
  const [voidMovReason, setVoidMovReason] = useState('');
  const [isVoidingMov, setIsVoidingMov] = useState(false);
  const [voidMovError, setVoidMovError] = useState<string | null>(null);
  const voidMovSubmittingRef = useRef(false);
  const voidMovDialogRef = useRef<HTMLDivElement | null>(null);
  const voidMovInputRef = useRef<HTMLInputElement | null>(null);

  const handleCloseVoidMovModal = useCallback(() => {
    setPendingVoidMov(null);
    setVoidMovReason('');
    setVoidMovError(null);
  }, []);

  useModalDialog({
    open: pendingVoidMov !== null,
    busy: isVoidingMov,
    onClose: handleCloseVoidMovModal,
    dialogRef: voidMovDialogRef,
    initialFocusRef: voidMovInputRef,
  });

  // Shift handover collapsible state
  const [showHandoverForm, setShowHandoverForm] = useState(false);
  const [handoverOpeningInput, setHandoverOpeningInput] = useState('0');
  const [handoverCountedInput, setHandoverCountedInput] = useState('');
  const [handoverIncomingId, setHandoverIncomingId] = useState('');
  const [handoverNoteInput, setHandoverNoteInput] = useState('');
  const [isSavingHandover, setIsSavingHandover] = useState(false);
  const [handoverError, setHandoverError] = useState<string | null>(null);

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
    return (
      parsedOpening +
      preview.cashSalesClp +
      preview.fiadoPaymentsClp +
      (preview.cashInClp ?? 0) -
      (preview.cashOutClp ?? 0) -
      (preview.returnableRefundsClp ?? 0)
    );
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
      parsedOpening +
      preview.cashSalesClp +
      preview.fiadoPaymentsClp +
      (preview.cashInClp ?? 0) -
      (preview.cashOutClp ?? 0) -
      (preview.returnableRefundsClp ?? 0);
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
              Cerrar caja del día
              {preview ? ` · ${formatBusinessDate(preview.businessDate)}` : ''}
            </h3>
            <p className="panel-subtitle">
              Vea cuánto dinero debería haber en su caja hoy y anote el efectivo
              que contó.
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
              <span className="reports-kpi-meta tabular-nums">
                {preview.cashSalesCount}{' '}
                {preview.cashSalesCount === 1 ? 'venta' : 'ventas'} · Transf.:{' '}
                {formatClp(preview.transferSalesClp ?? 0)} · Tarj.:{' '}
                {formatClp(preview.cardSalesClp ?? 0)}
              </span>
            </div>

            <div className="metric-cell metric-cell--brand">
              <span className="kpi-label">Abonos de fiado hoy</span>
              <strong className="kpi-value">
                {formatClp(preview.fiadoPaymentsClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                Efectivo en cajón
                {(preview.fiadoTransferPaymentsClp ?? 0) > 0
                  ? ` · Banco: ${formatClp(preview.fiadoTransferPaymentsClp ?? 0)}`
                  : ''}
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Caja chica (ef. hoy)</span>
              <strong className="kpi-value tabular-nums">
                +{formatClp(preview.cashInClp ?? 0)} / −
                {formatClp(preview.cashOutClp ?? 0)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                Gastos totales: {formatClp(preview.expensesTotalClp ?? 0)}
              </span>
            </div>

            <div className="metric-cell">
              <span className="kpi-label">Fiado / Merma (ref.)</span>
              <strong className="kpi-value tabular-nums">
                {formatClp(preview.fiadoChargesClp)}
              </strong>
              <span className="reports-kpi-meta tabular-nums">
                Fiado otorgado · Merma: {formatClp(preview.mermaLossClp)}
              </span>
            </div>
          </div>

          {/* Petty Cash Movements & Store Expenses */}
          <div className="sheet-band" aria-label="Movimientos de caja chica y gastos">
            <div className="sheet-section-header sheet-section-header--tight">
              <div>
                <h3 className="panel-heading">Caja chica y gastos del local</h3>
                <p className="panel-subtitle">
                  Registre sencillo (+), retiros (−) o gastos como luz, gas o
                  bolsas para que el arqueo cuadre al peso.
                </p>
              </div>
            </div>

            {movError && (
              <div className="alert alert--error" role="alert">
                {movError}
              </div>
            )}

            <form
              className="cash-movement-form"
              onSubmit={(event) => {
                event.preventDefault();
                if (isSavingMov) return;
                if (!activeOperator) {
                  onRequestOperatorPin(
                    'Active su PIN de operador para registrar movimientos de caja.'
                  );
                  return;
                }
                const amountClp = parseNonNegativeClp(
                  movAmountInput,
                  maxClpInput
                );
                if (amountClp === null || amountClp <= 0) {
                  setMovError('Ingrese un monto entero mayor a $0.');
                  return;
                }
                if (movDescInput.trim() === '') {
                  setMovError('Escriba una descripción breve.');
                  return;
                }
                setIsSavingMov(true);
                setMovError(null);
                createCashMovement({
                  operatorId: activeOperator.id,
                  movementType: movType,
                  category: movCategory,
                  paymentMethod: movType === 'expense' ? movMethod : 'cash',
                  amountClp,
                  description: movDescInput.trim(),
                })
                  .then(() => {
                    toastSuccess(
                      'Movimiento registrado',
                      `${CASH_MOVEMENT_TYPE_LABELS[movType]}: ${formatClp(amountClp)}`
                    );
                    setMovAmountInput('');
                    setMovDescInput('');
                    return loadData();
                  })
                  .catch((err) => {
                    setMovError(
                      err instanceof Error
                        ? err.message
                        : 'No se pudo guardar el movimiento.'
                    );
                  })
                  .finally(() => setIsSavingMov(false));
              }}
            >
              <div className="filter-pills" role="group" aria-label="Tipo de movimiento">
                {(['expense', 'cash_in', 'withdrawal'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      movType === t ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => {
                      setMovType(t);
                      setMovCategory(MOVEMENT_CATEGORIES_BY_TYPE[t][0]);
                      if (t !== 'expense') setMovMethod('cash');
                    }}
                  >
                    {CASH_MOVEMENT_TYPE_LABELS[t]}
                  </button>
                ))}
              </div>

              <div className="cash-movement-grid">
                <select
                  className="input"
                  value={movCategory}
                  aria-label="Categoría del movimiento"
                  onChange={(e) =>
                    setMovCategory(e.target.value as CashMovementCategory)
                  }
                  disabled={isSavingMov}
                >
                  {MOVEMENT_CATEGORIES_BY_TYPE[movType].map((cat) => (
                    <option key={cat} value={cat}>
                      {CASH_MOVEMENT_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>

                {movType === 'expense' && (
                  <select
                    className="input"
                    value={movMethod}
                    aria-label="Medio de pago del gasto"
                    onChange={(e) =>
                      setMovMethod(e.target.value as FiadoPaymentMethod)
                    }
                    disabled={isSavingMov}
                  >
                    <option value="cash">Efectivo (cajón)</option>
                    <option value="transfer">Transferencia (banco)</option>
                    <option value="card">Tarjeta</option>
                  </select>
                )}

                <input
                  type="text"
                  inputMode="numeric"
                  className="input input--numeric"
                  value={movAmountInput}
                  onChange={(e) =>
                    setMovAmountInput(e.target.value.replace(/[^\d]/g, '').slice(0, 9))
                  }
                  placeholder="Monto $"
                  disabled={isSavingMov}
                />

                <input
                  type="text"
                  className="input"
                  value={movDescInput}
                  onChange={(e) => setMovDescInput(e.target.value)}
                  placeholder="Descripción (ej: Balón de gas 15 kg)"
                  maxLength={200}
                  disabled={isSavingMov}
                />

                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={isSavingMov}
                >
                  {isSavingMov ? 'Guardando…' : 'Registrar'}
                </button>
              </div>
            </form>

            {(preview.todayMovements?.length ?? 0) > 0 && (
              <ul className="pulse-list" style={{ marginTop: 12 }}>
                {(preview.todayMovements ?? []).map((mov) => {
                  const isVoided = mov.voidedAt !== null;
                  const isCashIn = mov.movementType === 'cash_in';
                  return (
                    <li
                      key={mov.id}
                      className={`pulse-list-row ${isVoided ? 'row-inactive' : ''}`}
                    >
                      <div>
                        <strong
                          style={
                            isVoided ? { textDecoration: 'line-through' } : undefined
                          }
                        >
                          {mov.description}
                        </strong>
                        <div className="cell-subtext">
                          {CASH_MOVEMENT_CATEGORY_LABELS[mov.category]} ·{' '}
                          {FIADO_PAYMENT_METHOD_LABELS[mov.paymentMethod]} ·{' '}
                          {mov.operatorName}
                          {isVoided ? ` · Anulado: ${mov.voidReason ?? ''}` : ''}
                        </div>
                      </div>
                      <div className="alert-action-group">
                        <span
                          className={`pill tabular-nums ${
                            isVoided
                              ? 'pill--muted'
                              : isCashIn
                                ? 'pill--success'
                                : 'pill--warning'
                          }`}
                        >
                          {isCashIn ? '+' : '−'}
                          {formatClp(mov.amountClp)}
                        </span>
                        {!isVoided && !preview.alreadyClosedToday && (
                          <button
                            type="button"
                            className="btn btn--ghost btn--sm"
                            onClick={() => {
                              setPendingVoidMov(mov);
                              setVoidMovReason('');
                              setVoidMovError(null);
                            }}
                          >
                            Anular
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Mid-day Shift Handover */}
          <div className="sheet-band" aria-label="Relevo de turno">
            <div className="sheet-section-header sheet-section-header--tight">
              <div>
                <h3 className="panel-heading">Relevo de turno</h3>
                <p className="panel-subtitle">
                  Deje constancia del efectivo al cambiar de persona sin cerrar
                  el día comercial.
                </p>
              </div>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setShowHandoverForm((prev) => !prev)}
              >
                {showHandoverForm ? 'Ocultar' : 'Registrar relevo'}
              </button>
            </div>

            {handoverError && (
              <div className="alert alert--error" role="alert">
                {handoverError}
              </div>
            )}

            {showHandoverForm && (
              <form
                className="cash-movement-grid"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (isSavingHandover) return;
                  if (!activeOperator) {
                    onRequestOperatorPin(
                      'Active su PIN de operador para registrar un relevo de turno.'
                    );
                    return;
                  }
                  const opening = parseNonNegativeClp(
                    handoverOpeningInput,
                    maxClpInput
                  );
                  const counted = parseNonNegativeClp(
                    handoverCountedInput,
                    maxClpInput
                  );
                  if (opening === null || counted === null) {
                    setHandoverError('Ingrese montos válidos ($0 o mayor).');
                    return;
                  }
                  setIsSavingHandover(true);
                  setHandoverError(null);
                  createShiftHandover({
                    operatorId: activeOperator.id,
                    incomingOperatorId: handoverIncomingId
                      ? Number(handoverIncomingId)
                      : null,
                    openingCashClp: opening,
                    countedCashClp: counted,
                    note: handoverNoteInput.trim() || null,
                  })
                    .then((created) => {
                      const desc = getDifferenceDescriptor(created.differenceClp);
                      toastSuccess(
                        'Relevo registrado',
                        `Contado ${formatClp(created.countedCashClp)} (${desc.label})`
                      );
                      setHandoverCountedInput('');
                      setHandoverNoteInput('');
                      setShowHandoverForm(false);
                      return loadData();
                    })
                    .catch((err) => {
                      setHandoverError(
                        err instanceof Error
                          ? err.message
                          : 'No se pudo registrar el relevo.'
                      );
                    })
                    .finally(() => setIsSavingHandover(false));
                }}
              >
                <input
                  type="text"
                  inputMode="numeric"
                  className="input input--numeric"
                  value={handoverOpeningInput}
                  onChange={(e) =>
                    setHandoverOpeningInput(e.target.value.replace(/[^\d]/g, '').slice(0, 9))
                  }
                  placeholder="Caja inicial $"
                  disabled={isSavingHandover}
                />
                <input
                  type="text"
                  inputMode="numeric"
                  className="input input--numeric"
                  value={handoverCountedInput}
                  onChange={(e) =>
                    setHandoverCountedInput(e.target.value.replace(/[^\d]/g, '').slice(0, 9))
                  }
                  placeholder="Efectivo contado $"
                  disabled={isSavingHandover}
                />
                <select
                  className="input"
                  value={handoverIncomingId}
                  aria-label="Persona que recibe el turno"
                  onChange={(e) => setHandoverIncomingId(e.target.value)}
                  disabled={isSavingHandover}
                >
                  <option value="">Recibe: (opcional)</option>
                  {operators
                    .filter((op) => op.active)
                    .map((op) => (
                      <option key={op.id} value={op.id}>
                        {op.name}
                      </option>
                    ))}
                </select>
                <input
                  type="text"
                  className="input"
                  value={handoverNoteInput}
                  onChange={(e) => setHandoverNoteInput(e.target.value)}
                  placeholder="Nota (opcional)"
                  maxLength={240}
                  disabled={isSavingHandover}
                />
                <button
                  type="submit"
                  className="btn btn--primary"
                  disabled={isSavingHandover}
                >
                  {isSavingHandover ? 'Guardando…' : 'Guardar relevo'}
                </button>
              </form>
            )}

            {(preview.todayHandovers?.length ?? 0) > 0 && (
              <ul className="pulse-list" style={{ marginTop: 10 }}>
                {(preview.todayHandovers ?? []).map((h) => {
                  const diff = getDifferenceDescriptor(h.differenceClp);
                  return (
                    <li key={h.id} className="pulse-list-row">
                      <div>
                        <strong>
                          {h.outgoingOperatorName}
                          {h.incomingOperatorName
                            ? ` → ${h.incomingOperatorName}`
                            : ''}
                        </strong>
                        <div className="cell-subtext tabular-nums">
                          {formatChileShortDateTime(h.handedOverAt)} · Contado{' '}
                          {formatClp(h.countedCashClp)}
                          {h.note ? ` · ${h.note}` : ''}
                        </div>
                      </div>
                      <span
                        className={`pill tabular-nums pill--${
                          diff.tone === 'ok' ? 'success' : diff.tone
                        }`}
                      >
                        {formatSignedClp(h.differenceClp)} ({diff.label})
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {(preview.returnableRefundsClp ?? 0) > 0 && (
            <div className="cash-returnables-deduction" role="status">
              <span>
                Devolución de envases retornables hoy:{' '}
                <strong className="tabular-nums">
                  −{formatClp(preview.returnableRefundsClp ?? 0)}
                </strong>
              </span>
              <span className="cell-subtext">
                {preview.returnableRefundsCount ?? 0}{' '}
                {(preview.returnableRefundsCount ?? 0) === 1
                  ? 'devolución'
                  : 'devoluciones'}{' '}
                en efectivo · descontado del efectivo esperado
              </span>
            </div>
          )}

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
                      (preview.postCloseActivity.transferSalesClp ?? 0) > 0
                        ? `ventas por transferencia (${formatClp(preview.postCloseActivity.transferSalesClp ?? 0)})`
                        : null,
                      (preview.postCloseActivity.cardSalesClp ?? 0) > 0
                        ? `ventas con tarjeta (${formatClp(preview.postCloseActivity.cardSalesClp ?? 0)})`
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
                      (preview.postCloseActivity.movementsCount ?? 0) > 0
                        ? `${preview.postCloseActivity.movementsCount} ${
                            preview.postCloseActivity.movementsCount === 1
                              ? 'movimiento de caja chica'
                              : 'movimientos de caja chica'
                          }${
                            (preview.postCloseActivity.cashInClp ?? 0) > 0 ||
                            (preview.postCloseActivity.cashOutClp ?? 0) > 0
                              ? ` (${[
                                  (preview.postCloseActivity.cashInClp ?? 0) > 0
                                    ? `+${formatClp(preview.postCloseActivity.cashInClp ?? 0)}`
                                    : null,
                                  (preview.postCloseActivity.cashOutClp ?? 0) > 0
                                    ? `−${formatClp(preview.postCloseActivity.cashOutClp ?? 0)}`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' / ')})`
                              : ''
                          }`
                        : null,
                      preview.postCloseActivity.mermaCount > 0
                        ? `${preview.postCloseActivity.mermaCount} ${
                            preview.postCloseActivity.mermaCount === 1
                              ? 'merma'
                              : 'mermas'
                          }`
                        : null,
                      (preview.postCloseActivity.returnableRefundsCount ?? 0) > 0
                        ? `${preview.postCloseActivity.returnableRefundsCount} ${
                            preview.postCloseActivity.returnableRefundsCount === 1
                              ? 'devolución de envases'
                              : 'devoluciones de envases'
                          } (${formatClp(preview.postCloseActivity.returnableRefundsClp ?? 0)})`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(', ')}
                    . Los indicadores superiores reflejan el total del día completo;
                    el arqueo guardado conserva el corte original.
                  </p>
                )}
                <div className="closed-backup-cta" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    className="btn btn--primary btn--sm"
                    onClick={() => {
                      const text = buildCashCloseWhatsappSummary(
                        preview.existingClose!,
                        storeConfig.store.name
                      );
                      navigator.clipboard
                        .writeText(text)
                        .then(() =>
                          toastSuccess(
                            'Resumen copiado',
                            'Listo para pegar en WhatsApp.'
                          )
                        )
                        .catch((err) => {
                          console.warn('No se pudo copiar resumen al portapapeles:', err);
                          toastWarning(
                            'No se pudo copiar',
                            'Permita acceso al portapapeles en su navegador.'
                          );
                        });
                    }}
                  >
                    <CopyIcon size={14} />
                    <span>Copiar resumen para WhatsApp</span>
                  </button>
                  {onOpenBackups && (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={onOpenBackups}
                    >
                      <ShieldCheckIcon size={15} />
                      <span>Crear respaldo del cierre</span>
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <form className="reports-close-form" onSubmit={handleSubmitForm}>
                <div className="form-grid-2">
                  <div className="field">
                    <label
                      htmlFor="cash-close-opening"
                      className="field-label"
                    >
                      Plata con la que partió hoy ($)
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
                      Efectivo que contó en la caja ($)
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
                      : '¿Necesita contar billetes y monedas?'}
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
                      {[
                        'Caja inicial + Ventas efectivo + Abonos fiado',
                        (preview?.cashInClp ?? 0) > 0 ? '+ Sencillo' : null,
                        (preview?.cashOutClp ?? 0) > 0
                          ? '− Salidas caja chica'
                          : null,
                        (preview?.returnableRefundsClp ?? 0) > 0
                          ? '− Dev. envases'
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' ')}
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
                        {(item.cashInClp ?? 0) > 0 && (
                          <div className="table-subtext">
                            Sencillo: +{formatClp(item.cashInClp ?? 0)}
                          </div>
                        )}
                        {(item.cashOutClp ?? 0) > 0 && (
                          <div className="table-subtext">
                            Caja chica: −{formatClp(item.cashOutClp ?? 0)}
                          </div>
                        )}
                        {(item.returnableRefundsClp ?? 0) > 0 && (
                          <div className="table-subtext">
                            Dev. envases: −{formatClp(item.returnableRefundsClp ?? 0)}
                          </div>
                        )}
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
                          {(item.transferSalesClp ?? 0) > 0 && (
                            <span className="table-subtext">
                              Transf.: {formatClp(item.transferSalesClp ?? 0)}
                            </span>
                          )}
                          {(item.cardSalesClp ?? 0) > 0 && (
                            <span className="table-subtext">
                              Tarj.: {formatClp(item.cardSalesClp ?? 0)}
                            </span>
                          )}
                          <span className="table-subtext">
                            Merma: {formatClp(item.mermaLossClp)}
                          </span>
                        </div>
                      </td>
                      <td>{item.operatorName}</td>
                      <td>
                        <div>{item.note ?? '—'}</div>
                        <button
                          type="button"
                          className="link-btn-plain"
                          style={{ fontSize: '0.78rem', marginTop: 4 }}
                          onClick={() => {
                            const text = buildCashCloseWhatsappSummary(
                              item,
                              storeConfig.store.name
                            );
                            navigator.clipboard
                              .writeText(text)
                              .then(() =>
                                toastSuccess(
                                  'Resumen copiado',
                                  'Listo para pegar en WhatsApp.'
                                )
                              )
                              .catch((err) => {
                                console.warn('No se pudo copiar resumen:', err);
                                toastWarning(
                                  'No se pudo copiar',
                                  'Intente nuevamente.'
                                );
                              });
                          }}
                        >
                          Copiar WhatsApp
                        </button>
                      </td>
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
      {pendingVoidMov && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isVoidingMov) {
              handleCloseVoidMovModal();
            }
          }}
        >
          <div
            ref={voidMovDialogRef}
            className="modal-card modal-card--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="void-mov-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="void-mov-modal-title" className="modal-title">
                Anular movimiento de caja
              </h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={handleCloseVoidMovModal}
                disabled={isVoidingMov}
              >
                Cerrar
              </button>
            </div>
            <form
              className="form-stack"
              onSubmit={(event) => {
                event.preventDefault();
                if (!pendingVoidMov || voidMovSubmittingRef.current) {
                  return;
                }
                if (!activeOperator) {
                  handleCloseVoidMovModal();
                  onRequestOperatorPin(
                    'Active su PIN de operador para anular un movimiento de caja.'
                  );
                  return;
                }
                const targetId = pendingVoidMov.id;
                const reason =
                  voidMovReason.trim() || 'Anulado desde cierre de caja';
                voidMovSubmittingRef.current = true;
                setIsVoidingMov(true);
                setVoidMovError(null);
                voidCashMovement(targetId, {
                  operatorId: activeOperator.id,
                  reason,
                })
                  .then(() => {
                    toastSuccess('Movimiento anulado');
                    handleCloseVoidMovModal();
                    return loadData();
                  })
                  .catch((err) => {
                    setVoidMovError(
                      err instanceof Error
                        ? err.message
                        : 'No se pudo anular el movimiento.'
                    );
                  })
                  .finally(() => {
                    voidMovSubmittingRef.current = false;
                    setIsVoidingMov(false);
                  });
              }}
            >
              {voidMovError && (
                <div className="alert alert--error" role="alert">
                  {voidMovError}
                </div>
              )}
              <p className="panel-subtitle">
                Se anulará <strong>«{pendingVoidMov.description}»</strong> (
                <span className="tabular-nums">
                  {formatClp(pendingVoidMov.amountClp)}
                </span>
                ) dejando constancia auditada en la lista del día.
              </p>
              <div className="field">
                <label htmlFor="void-mov-reason" className="field-label">
                  Motivo de anulación (opcional)
                </label>
                <div className="preset-row" style={{ marginBottom: 6 }}>
                  {['Error de monto', 'Registro duplicado', 'Devolución'].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          voidMovReason === preset ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          setVoidMovReason(preset);
                          setVoidMovError(null);
                        }}
                        disabled={isVoidingMov}
                      >
                        {preset}
                      </button>
                    )
                  )}
                </div>
                <input
                  ref={voidMovInputRef}
                  id="void-mov-reason"
                  type="text"
                  className="input"
                  value={voidMovReason}
                  onChange={(e) => {
                    setVoidMovReason(e.target.value);
                    setVoidMovError(null);
                  }}
                  placeholder="Ej: Se anotó doble o cambió el vuelto…"
                  maxLength={200}
                  disabled={isVoidingMov}
                />
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={handleCloseVoidMovModal}
                  disabled={isVoidingMov}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--danger"
                  disabled={isVoidingMov}
                >
                  {isVoidingMov ? 'Anulando…' : 'Sí, anular movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
