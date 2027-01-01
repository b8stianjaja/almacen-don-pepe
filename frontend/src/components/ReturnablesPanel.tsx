import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  createReturnableType,
  deleteReturnableType,
  fetchReturnablesOverview,
  recordReturnableMovement,
  updateReturnableType,
} from '../api/returnables';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  Operator,
  ReturnableBottleType,
  ReturnableEntryType,
  ReturnableLedgerEntry,
} from '../types/domain';
import {
  formatChileShortDateTime,
  formatClp,
  parseDigitsToInt,
  SUPPLIER_PRESETS,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { PlusIcon, TrashIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface ReturnablesPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
}

type TypeModalState =
  | { kind: 'create' }
  | { kind: 'edit'; item: ReturnableBottleType }
  | null;

type MovementModalState = {
  action: 'supplier_exchange' | 'customer_return' | 'bodega_adjustment';
  item: ReturnableBottleType;
} | null;

const CONTAINER_PRESETS = ['jaba', 'caja', 'pack plástico', 'bulto'] as const;
const CRATE_SIZE_PRESETS = [6, 8, 9, 12, 24] as const;
const DEPOSIT_PRESETS = [300, 500, 600, 1000] as const;

const ENTRY_TYPE_LABELS: Record<ReturnableEntryType, string> = {
  sale_return: 'Venta (con envase)',
  sale_deposit_charged: 'Venta (depósito cobrado)',
  customer_return: 'Cliente devolvió',
  supplier_exchange: 'Intercambio proveedor',
  bodega_adjustment: 'Conteo bodega',
};

function pluralizeContainer(label: string, count: number): string {
  const lower = label.trim().toLowerCase();
  if (count === 1) {
    return lower;
  }
  if (lower === 'pack plástico') {
    return 'packs plásticos';
  }
  if (lower.endsWith('s') || lower.endsWith('z')) {
    return lower;
  }
  return `${lower}s`;
}

export function ReturnablesPanel({
  activeOperator,
  onRequestOperatorPin,
}: ReturnablesPanelProps) {
  const { setReturnableTypes } = useAppConfig();
  const { toastSuccess } = useToast();

  const [types, setTypes] = useState<ReturnableBottleType[]>([]);
  const [ledger, setLedger] = useState<ReturnableLedgerEntry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Type Create/Edit modal
  const [typeModal, setTypeModal] = useState<TypeModalState>(null);
  const [typeName, setTypeName] = useState('');
  const [typeSupplier, setTypeSupplier] = useState('');
  const [typeContainer, setTypeContainer] = useState('jaba');
  const [typePerCrate, setTypePerCrate] = useState('9');
  const [typeDeposit, setTypeDeposit] = useState('500');
  const [typeInitialEmpty, setTypeInitialEmpty] = useState('0');
  const [typeError, setTypeError] = useState<string | null>(null);
  const [isSavingType, setIsSavingType] = useState(false);

  // Movement modal
  const [movementModal, setMovementModal] = useState<MovementModalState>(null);
  const [movMode, setMovMode] = useState<'crates' | 'bottles'>('crates');
  const [movCratesInput, setMovCratesInput] = useState('1');
  const [movBottlesInput, setMovBottlesInput] = useState('1');
  const [movTargetInput, setMovTargetInput] = useState('0');
  const [movRefundDeposit, setMovRefundDeposit] = useState(true);
  const [movNote, setMovNote] = useState('');
  const [movError, setMovError] = useState<string | null>(null);
  const [isSavingMov, setIsSavingMov] = useState(false);

  // Delete confirmation
  const [pendingDelete, setPendingDelete] =
    useState<ReturnableBottleType | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  const typeDialogRef = useRef<HTMLDivElement | null>(null);
  const movDialogRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const savingTypeRef = useRef(false);
  const savingMovRef = useRef(false);
  const deletingRef = useRef(false);

  const loadOverview = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    setIsLoading(true);
    setLoadError(null);
    try {
      const data = await fetchReturnablesOverview(40, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      setTypes(data.types);
      setLedger(data.ledger);
      setReturnableTypes(data.types);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      console.error('Error al cargar envases retornables:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar la bodega de envases retornables.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [setReturnableTypes]);

  useEffect(() => {
    void loadOverview();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadOverview]);

  useEffect(() => {
    if (!activeOperator) {
      if (!savingTypeRef.current) {
        setTypeModal(null);
      }
      if (!savingMovRef.current) {
        setMovementModal(null);
      }
      if (!deletingRef.current) {
        setPendingDelete(null);
      }
    }
  }, [activeOperator]);

  useModalDialog({
    open: typeModal !== null,
    busy: isSavingType,
    onClose: () => setTypeModal(null),
    dialogRef: typeDialogRef,
  });

  useEffect(() => {
    if (!activeOperator) {
      if (!savingTypeRef.current) {
        setTypeModal(null);
      }
      if (!savingMovRef.current) {
        setMovementModal(null);
      }
      if (!deletingRef.current) {
        setPendingDelete(null);
      }
    }
  }, [activeOperator]);

  useModalDialog({
    open: movementModal !== null,
    busy: isSavingMov,
    onClose: () => setMovementModal(null),
    dialogRef: movDialogRef,
  });

  const requirePin = (reason: string): Operator | null => {
    if (!activeOperator) {
      onRequestOperatorPin(reason);
      return null;
    }
    return activeOperator;
  };

  const openCreateTypeModal = () => {
    if (
      !requirePin(
        'Ingrese su PIN para crear un nuevo tipo de envase retornable.'
      )
    ) {
      return;
    }
    setTypeName('');
    setTypeSupplier('Coca-Cola');
    setTypeContainer('jaba');
    setTypePerCrate('9');
    setTypeDeposit('500');
    setTypeInitialEmpty('0');
    setTypeError(null);
    setTypeModal({ kind: 'create' });
  };

  const openEditTypeModal = (item: ReturnableBottleType) => {
    if (
      !requirePin(
        'Ingrese su PIN para configurar este tipo de envase retornable.'
      )
    ) {
      return;
    }
    setTypeName(item.name);
    setTypeSupplier(item.supplierName ?? '');
    setTypeContainer(item.containerLabel);
    setTypePerCrate(String(item.bottlesPerCrate));
    setTypeDeposit(String(item.depositClp));
    setTypeInitialEmpty(String(item.emptyBottlesCount));
    setTypeError(null);
    setTypeModal({ kind: 'edit', item });
  };

  const openMovementModal = (
    item: ReturnableBottleType,
    action: 'supplier_exchange' | 'customer_return' | 'bodega_adjustment'
  ) => {
    if (
      !requirePin(
        'Ingrese su PIN para registrar movimientos en bodega de envases.'
      )
    ) {
      return;
    }
    setMovError(null);
    setMovNote('');
    setMovRefundDeposit(true);
    setMovMode(action === 'supplier_exchange' ? 'crates' : 'bottles');
    setMovCratesInput('1');
    setMovBottlesInput(
      action === 'supplier_exchange'
        ? String(Math.min(item.bottlesPerCrate, Math.max(1, item.emptyBottlesCount)))
        : '1'
    );
    setMovTargetInput(String(item.emptyBottlesCount));
    setMovementModal({ action, item });
  };

  const handleSaveType = async (event: FormEvent) => {
    event.preventDefault();
    if (!typeModal || savingTypeRef.current || !activeOperator) {
      return;
    }
    setTypeError(null);
    const trimmedName = typeName.trim();
    if (!trimmedName) {
      setTypeError('Ingrese un nombre para este envase.');
      return;
    }
    const perCrate = parseDigitsToInt(typePerCrate);
    if (perCrate === null || perCrate < 1 || perCrate > 100) {
      setTypeError('Las botellas por contenedor deben estar entre 1 y 100.');
      return;
    }
    const depositClp = parseDigitsToInt(typeDeposit);
    if (depositClp === null || depositClp < 0) {
      setTypeError('Ingrese un valor de envase válido en CLP.');
      return;
    }
    const initialEmptyBottles = parseDigitsToInt(typeInitialEmpty) ?? 0;

    savingTypeRef.current = true;
    setIsSavingType(true);
    try {
      const payload = {
        operatorId: activeOperator.id,
        name: trimmedName,
        supplierName: typeSupplier.trim() || null,
        containerLabel: typeContainer.trim() || 'jaba',
        bottlesPerCrate: perCrate,
        depositClp,
        ...(typeModal.kind === 'create' ? { initialEmptyBottles } : {}),
      };
      const res =
        typeModal.kind === 'create'
          ? await createReturnableType(payload)
          : await updateReturnableType(typeModal.item.id, payload);
      setTypes(res.types);
      setReturnableTypes(res.types);
      setTypeModal(null);
      toastSuccess(
        typeModal.kind === 'create' ? 'Envase creado' : 'Envase actualizado',
        `${res.type.name} · ${res.type.containerLabel} ×${res.type.bottlesPerCrate} · ${formatClp(res.type.depositClp)}`
      );
      await loadOverview();
    } catch (error) {
      setTypeError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el tipo de envase.'
      );
    } finally {
      savingTypeRef.current = false;
      setIsSavingType(false);
    }
  };

  const handleSaveMovement = async (event: FormEvent) => {
    event.preventDefault();
    if (!movementModal || savingMovRef.current || !activeOperator) {
      return;
    }
    setMovError(null);
    const { item, action } = movementModal;

    const computedBottles =
      action === 'bodega_adjustment'
        ? null
        : movMode === 'crates'
          ? (parseDigitsToInt(movCratesInput) ?? 0) * item.bottlesPerCrate
          : (parseDigitsToInt(movBottlesInput) ?? 0);

    const targetEmptyCount =
      action === 'bodega_adjustment'
        ? parseDigitsToInt(movTargetInput)
        : null;

    if (action === 'bodega_adjustment') {
      if (targetEmptyCount === null || targetEmptyCount < 0) {
        setMovError('Ingrese un conteo entero igual o mayor a 0.');
        return;
      }
    } else if (computedBottles === null || computedBottles < 1) {
      setMovError('Ingrese una cantidad mayor a 0.');
      return;
    }

    savingMovRef.current = true;
    setIsSavingMov(true);
    try {
      const res = await recordReturnableMovement({
        operatorId: activeOperator.id,
        returnableTypeId: item.id,
        action,
        ...(action === 'bodega_adjustment'
          ? { targetEmptyCount: targetEmptyCount ?? 0 }
          : { bottlesCount: computedBottles ?? 0 }),
        refundDeposit: action === 'customer_return' ? movRefundDeposit : false,
        note: movNote.trim() || null,
      });
      setTypes(res.types);
      setReturnableTypes(res.types);
      setLedger((prev) => [res.entry, ...prev.slice(0, 39)]);
      setMovementModal(null);
      toastSuccess(
        'Bodega actualizada',
        `${res.type.name}: ahora ${res.type.emptyBottlesCount} vacíos en bodega.`
      );
    } catch (error) {
      setMovError(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el movimiento.'
      );
    } finally {
      savingMovRef.current = false;
      setIsSavingMov(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deletingRef.current || !activeOperator) {
      return;
    }
    deletingRef.current = true;
    setIsDeleting(true);
    setFeedbackError(null);
    try {
      const res = await deleteReturnableType(
        pendingDelete.id,
        activeOperator.id
      );
      setTypes(res.types);
      setReturnableTypes(res.types);
      setPendingDelete(null);
      toastSuccess('Envase eliminado', pendingDelete.name);
    } catch (error) {
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo eliminar este tipo de envase.'
      );
      setPendingDelete(null);
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  return (
    <div className="sheet-band">
      <div className="sheet-section-header sheet-section-header--tight">
        <div>
          <h3 className="panel-heading">Bodega de envases retornables</h3>
          <p className="panel-subtitle">
            Controle cuántas botellas vacías y {`jabas / packs plásticos`} tiene
            en bodega antes de pedir a Coca-Cola o CCU para no pagar envases de
            más.
          </p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={openCreateTypeModal}
        >
          <PlusIcon size={16} />
          <span>Nuevo tipo de envase</span>
        </button>
      </div>

      {!activeOperator && (
        <OperatorGateBanner
          message="Ingrese su PIN para registrar entregas, devoluciones o ajustar el conteo de envases."
          buttonLabel="Ingresar PIN"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN para administrar la bodega de envases retornables.'
            )
          }
        />
      )}

      {loadError && (
        <div className="alert alert--error" role="alert">
          {loadError}
        </div>
      )}
      {feedbackError && (
        <div className="alert alert--error" role="alert">
          {feedbackError}
        </div>
      )}

      {isLoading ? (
        <p className="empty-inline">Cargando bodega de envases…</p>
      ) : types.length === 0 ? (
        <EmptyState
          title="Sin tipos de envases configurados"
          description="Agregue sus envases retornables (jabas de 9, packs plásticos de 6, vidrio 1,25 L, etc.) para controlar el intercambio con proveedores."
          actionLabel="Nuevo tipo de envase"
          onAction={openCreateTypeModal}
        />
      ) : (
        <div className="returnables-grid">
          {types.map((item) => {
            const neededForNextCrate =
              item.looseBottles > 0
                ? item.bottlesPerCrate - item.looseBottles
                : 0;
            const containerWord = pluralizeContainer(
              item.containerLabel,
              item.completeCrates
            );

            return (
              <article key={item.id} className="returnable-card">
                <div className="returnable-card-header">
                  <div>
                    <h4 className="returnable-card-title">{item.name}</h4>
                    <span className="cell-subtext">
                      {item.supplierName ? `${item.supplierName} · ` : ''}
                      {item.containerLabel} ×{item.bottlesPerCrate} · Depósito{' '}
                      <strong className="tabular-nums">
                        {formatClp(item.depositClp)}
                      </strong>
                    </span>
                  </div>
                  <div className="returnable-card-top-actions">
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => openEditTypeModal(item)}
                    >
                      Editar
                    </button>
                    {item.linkedProductsCount === 0 && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        title="Eliminar tipo de envase sin uso"
                        onClick={() => {
                          if (
                            requirePin(
                              'Ingrese su PIN para eliminar este tipo de envase.'
                            )
                          ) {
                            setPendingDelete(item);
                          }
                        }}
                      >
                        <TrashIcon size={14} />
                      </button>
                    )}
                  </div>
                </div>

                <div className="returnable-metrics tabular-nums">
                  <div className="returnable-metric returnable-metric--primary">
                    <span className="returnable-metric-label">
                      Vacíos en bodega
                    </span>
                    <strong className="returnable-metric-value">
                      {item.emptyBottlesCount}
                    </strong>
                    <span className="returnable-metric-sub">
                      {item.completeCrates} {containerWord}
                      {item.looseBottles > 0
                        ? ` + ${item.looseBottles} ${item.looseBottles === 1 ? 'suelto' : 'sueltos'}`
                        : ''}
                    </span>
                  </div>
                  <div className="returnable-metric">
                    <span className="returnable-metric-label">
                      Llenos en tienda
                    </span>
                    <strong className="returnable-metric-value">
                      {item.fullBottlesInStore}
                    </strong>
                    <span className="returnable-metric-sub">
                      {item.linkedProductsCount}{' '}
                      {item.linkedProductsCount === 1 ? 'producto' : 'productos'}
                    </span>
                  </div>
                  <div className="returnable-metric">
                    <span className="returnable-metric-label">Total parque</span>
                    <strong className="returnable-metric-value">
                      {item.totalFleetBottles}
                    </strong>
                    <span className="returnable-metric-sub">
                      Valor {formatClp(item.totalFleetBottles * item.depositClp)}
                    </span>
                  </div>
                </div>

                <div
                  className={`returnable-order-guide ${
                    item.completeCrates > 0
                      ? 'returnable-order-guide--ready'
                      : ''
                  }`}
                >
                  {item.completeCrates > 0 ? (
                    <>
                      Puede pedir hasta{' '}
                      <strong>
                        {item.completeCrates} {containerWord} (
                        {item.completeCrates * item.bottlesPerCrate} botellas)
                      </strong>{' '}
                      con intercambio sin pagar envases nuevos.
                      {neededForNextCrate > 0
                        ? ` Faltan ${neededForNextCrate} vacíos para completar otra ${item.containerLabel}.`
                        : ''}
                    </>
                  ) : item.emptyBottlesCount > 0 ? (
                    <>
                      Tiene {item.emptyBottlesCount} vacíos sueltos. Faltan{' '}
                      <strong>{neededForNextCrate}</strong> para completar 1{' '}
                      {item.containerLabel} (×{item.bottlesPerCrate}).
                    </>
                  ) : (
                    <>
                      Sin envases vacíos en bodega. Use{' '}
                      <strong>Contar bodega</strong> para cargar sus botellas
                      actuales.
                    </>
                  )}
                </div>

                <div className="returnable-actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => openMovementModal(item, 'supplier_exchange')}
                    disabled={item.emptyBottlesCount === 0}
                  >
                    Entregar a proveedor
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => openMovementModal(item, 'customer_return')}
                  >
                    Cliente devolvió
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => openMovementModal(item, 'bodega_adjustment')}
                  >
                    Contar bodega
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {ledger.length > 0 && (
        <div className="bread-history-section">
          <h4 className="subpanel-title">Últimos movimientos de envases</h4>
          <div className="table-scroll">
            <table className="catalog-table catalog-table--compact">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Envase</th>
                  <th>Movimiento</th>
                  <th className="col-num">Cambio</th>
                  <th className="col-num">Quedan vacíos</th>
                  <th className="col-num">Depósito</th>
                  <th>Atendió</th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td className="tabular-nums">
                      {formatChileShortDateTime(entry.createdAt)}
                    </td>
                    <td>{entry.returnableTypeName}</td>
                    <td>
                      <strong>{ENTRY_TYPE_LABELS[entry.entryType]}</strong>
                      {entry.note && (
                        <div className="cell-subtext">{entry.note}</div>
                      )}
                    </td>
                    <td className="col-num tabular-nums">
                      {entry.deltaBottles > 0
                        ? `+${entry.deltaBottles}`
                        : entry.deltaBottles}
                    </td>
                    <td className="col-num tabular-nums">
                      <strong>{entry.newEmptyCount}</strong>
                    </td>
                    <td className="col-num tabular-nums">
                      {entry.depositClp > 0
                        ? `+${formatClp(entry.depositClp)}`
                        : entry.depositClp < 0
                          ? `-${formatClp(Math.abs(entry.depositClp))}`
                          : '—'}
                    </td>
                    <td>{entry.operatorName}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create / Edit Returnable Type Modal */}
      {typeModal && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isSavingType) {
              setTypeModal(null);
            }
          }}
        >
          <div
            ref={typeDialogRef}
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ret-type-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="ret-type-title" className="modal-title">
                {typeModal.kind === 'create'
                  ? 'Nuevo tipo de envase retornable'
                  : 'Configurar envase retornable'}
              </h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setTypeModal(null)}
                disabled={isSavingType}
              >
                Cerrar
              </button>
            </div>
            <form
              className="form-stack"
              onSubmit={(event) => void handleSaveType(event)}
            >
              {typeError && (
                <div className="alert alert--error" role="alert">
                  {typeError}
                </div>
              )}
              <div className="field">
                <label htmlFor="ret-name" className="field-label">
                  Nombre del envase
                </label>
                <input
                  id="ret-name"
                  type="text"
                  className="input"
                  value={typeName}
                  onChange={(event) => setTypeName(event.target.value)}
                  placeholder="Ej: Vidrio 1,25 L Coca-Cola, Pack plástico 2 L CCU"
                  maxLength={80}
                  required
                  disabled={isSavingType}
                />
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="ret-supplier" className="field-label">
                    Proveedor (opcional)
                  </label>
                  <input
                    id="ret-supplier"
                    type="text"
                    className="input"
                    list="ret-supplier-list"
                    value={typeSupplier}
                    onChange={(event) => setTypeSupplier(event.target.value)}
                    placeholder="Coca-Cola, CCU…"
                    maxLength={120}
                    disabled={isSavingType}
                  />
                  <datalist id="ret-supplier-list">
                    {SUPPLIER_PRESETS.map((s) => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </div>
                <div className="field">
                  <label htmlFor="ret-container" className="field-label">
                    ¿Cómo se entrega? (jaba, pack plástico…)
                  </label>
                  <input
                    id="ret-container"
                    type="text"
                    className="input"
                    value={typeContainer}
                    onChange={(event) => setTypeContainer(event.target.value)}
                    maxLength={40}
                    required
                    disabled={isSavingType}
                  />
                  <div className="preset-row">
                    {CONTAINER_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          typeContainer === preset ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setTypeContainer(preset)}
                        disabled={isSavingType}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="ret-per-crate" className="field-label">
                    Botellas por {typeContainer || 'contenedor'}
                  </label>
                  <input
                    id="ret-per-crate"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={typePerCrate}
                    onChange={(event) =>
                      setTypePerCrate(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 3)
                      )
                    }
                    required
                    disabled={isSavingType}
                  />
                  <div className="preset-row">
                    {CRATE_SIZE_PRESETS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          typePerCrate === String(n) ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setTypePerCrate(String(n))}
                        disabled={isSavingType}
                      >
                        ×{n}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="ret-deposit" className="field-label">
                    Valor por envase si no lo traen ($)
                  </label>
                  <input
                    id="ret-deposit"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={typeDeposit}
                    onChange={(event) =>
                      setTypeDeposit(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 7)
                      )
                    }
                    required
                    disabled={isSavingType}
                  />
                  <div className="preset-row">
                    {DEPOSIT_PRESETS.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          typeDeposit === String(amt) ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => setTypeDeposit(String(amt))}
                        disabled={isSavingType}
                      >
                        {formatClp(amt)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {typeModal.kind === 'create' && (
                <div className="field">
                  <label htmlFor="ret-initial" className="field-label">
                    Vacíos que ya tiene hoy en bodega (opcional)
                  </label>
                  <input
                    id="ret-initial"
                    type="text"
                    inputMode="numeric"
                    className="input input--numeric"
                    value={typeInitialEmpty}
                    onChange={(event) =>
                      setTypeInitialEmpty(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 6)
                      )
                    }
                    disabled={isSavingType}
                  />
                </div>
              )}
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setTypeModal(null)}
                  disabled={isSavingType}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--success"
                  disabled={isSavingType}
                >
                  {isSavingType ? 'Guardando…' : 'Guardar envase'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Movement Modal */}
      {movementModal && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isSavingMov) {
              setMovementModal(null);
            }
          }}
        >
          <div
            ref={movDialogRef}
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="ret-mov-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <div>
                <h2 id="ret-mov-title" className="modal-title">
                  {movementModal.action === 'supplier_exchange'
                    ? 'Entregar vacíos a proveedor'
                    : movementModal.action === 'customer_return'
                      ? 'Cliente devolvió envase'
                      : 'Conteo físico en bodega'}
                </h2>
                <p className="panel-subtitle">
                  {movementModal.item.name} · Vacíos actuales:{' '}
                  <strong>{movementModal.item.emptyBottlesCount}</strong>
                </p>
              </div>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setMovementModal(null)}
                disabled={isSavingMov}
              >
                Cerrar
              </button>
            </div>
            <form
              className="form-stack"
              onSubmit={(event) => void handleSaveMovement(event)}
            >
              {movError && (
                <div className="alert alert--error" role="alert">
                  {movError}
                </div>
              )}

              {movementModal.action === 'bodega_adjustment' ? (
                <div className="field">
                  <label htmlFor="mov-target" className="field-label">
                    Total de botellas vacías contadas en bodega
                  </label>
                  <input
                    id="mov-target"
                    type="text"
                    inputMode="numeric"
                    className="input input--lg input--numeric"
                    value={movTargetInput}
                    onChange={(event) =>
                      setMovTargetInput(
                        event.target.value.replace(/[^\d]/g, '').slice(0, 6)
                      )
                    }
                    disabled={isSavingMov}
                    required
                  />
                </div>
              ) : (
                <>
                  <div className="segmented-control">
                    <button
                      type="button"
                      className={`segmented-btn ${
                        movMode === 'crates' ? 'segmented-btn--active' : ''
                      }`}
                      onClick={() => setMovMode('crates')}
                      disabled={isSavingMov}
                    >
                      Por {movementModal.item.containerLabel} (×
                      {movementModal.item.bottlesPerCrate})
                    </button>
                    <button
                      type="button"
                      className={`segmented-btn ${
                        movMode === 'bottles' ? 'segmented-btn--active' : ''
                      }`}
                      onClick={() => setMovMode('bottles')}
                      disabled={isSavingMov}
                    >
                      Botellas sueltas
                    </button>
                  </div>

                  {movMode === 'crates' ? (
                    <div className="field">
                      <label htmlFor="mov-crates" className="field-label">
                        Cantidad de{' '}
                        {pluralizeContainer(
                          movementModal.item.containerLabel,
                          2
                        )}
                      </label>
                      <input
                        id="mov-crates"
                        type="text"
                        inputMode="numeric"
                        className="input input--lg input--numeric"
                        value={movCratesInput}
                        onChange={(event) =>
                          setMovCratesInput(
                            event.target.value.replace(/[^\d]/g, '').slice(0, 4)
                          )
                        }
                        disabled={isSavingMov}
                      />
                      <span className="field-hint tabular-nums">
                        Equivale a{' '}
                        <strong>
                          {(parseDigitsToInt(movCratesInput) ?? 0) *
                            movementModal.item.bottlesPerCrate}{' '}
                          botellas
                        </strong>
                        .
                      </span>
                    </div>
                  ) : (
                    <div className="field">
                      <label htmlFor="mov-bottles" className="field-label">
                        Cantidad de botellas
                      </label>
                      <input
                        id="mov-bottles"
                        type="text"
                        inputMode="numeric"
                        className="input input--lg input--numeric"
                        value={movBottlesInput}
                        onChange={(event) =>
                          setMovBottlesInput(
                            event.target.value.replace(/[^\d]/g, '').slice(0, 5)
                          )
                        }
                        disabled={isSavingMov}
                      />
                    </div>
                  )}

                  {movementModal.action === 'customer_return' && (
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={movRefundDeposit}
                        onChange={(event) =>
                          setMovRefundDeposit(event.target.checked)
                        }
                        disabled={isSavingMov}
                      />
                      <span className="tabular-nums">
                        Devolver depósito en efectivo (
                        {formatClp(
                          (movMode === 'crates'
                            ? (parseDigitsToInt(movCratesInput) ?? 0) *
                              movementModal.item.bottlesPerCrate
                            : (parseDigitsToInt(movBottlesInput) ?? 0)) *
                            movementModal.item.depositClp
                        )}{' '}
                        — se descuenta del cierre de caja)
                      </span>
                    </label>
                  )}
                </>
              )}

              <div className="field">
                <label htmlFor="mov-note" className="field-label">
                  Nota (opcional)
                </label>
                <input
                  id="mov-note"
                  type="text"
                  className="input"
                  value={movNote}
                  onChange={(event) => setMovNote(event.target.value)}
                  maxLength={160}
                  placeholder="Ej: Camión Coca-Cola jueves"
                  disabled={isSavingMov}
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setMovementModal(null)}
                  disabled={isSavingMov}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--success"
                  disabled={isSavingMov}
                >
                  {isSavingMov ? 'Guardando…' : 'Confirmar movimiento'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={pendingDelete !== null}
        title="Eliminar tipo de envase"
        message={
          pendingDelete
            ? `¿Seguro que desea eliminar "${pendingDelete.name}"?`
            : ''
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        busy={isDeleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (!isDeleting) {
            setPendingDelete(null);
          }
        }}
      />
    </div>
  );
}
