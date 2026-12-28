import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  createOperator,
  fetchOperators,
  patchOperatorStatus,
  updateOperator,
} from '../api/operators';
import type { Operator } from '../types/domain';
import { formatChileShortDateTime } from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';
import { PlusIcon } from './Icons';
import { useToast } from './ToastContext';

interface SettingsPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onOperatorsChanged: () => Promise<void>;
}

const PIN_LENGTH = 4;
const PIN_PATTERN = /^\d{4}$/;

type ModalMode =
  | { kind: 'create' }
  | { kind: 'edit'; operator: Operator }
  | null;

export function SettingsPanel({
  activeOperator,
  onRequestOperatorPin,
  onOperatorsChanged,
}: SettingsPanelProps) {
  const { toastSuccess } = useToast();
  const [operators, setOperators] = useState<Operator[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Add / Edit modal state
  const [modalMode, setModalMode] = useState<ModalMode>(null);
  const [formName, setFormName] = useState('');
  const [formPin, setFormPin] = useState('');
  const [formPinConfirm, setFormPinConfirm] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [isSavingForm, setIsSavingForm] = useState(false);

  // Status confirmation modal state
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    operator: Operator;
    nextActive: boolean;
  } | null>(null);
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  const formSubmittingRef = useRef(false);
  const statusSubmittingRef = useRef(false);
  const modalDialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const loadAllOperators = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;

    setIsLoading(true);
    setLoadError(null);

    try {
      const loaded = await fetchOperators({
        includeInactive: true,
        signal: controller.signal,
      });
      if (loadSeqRef.current !== seq) {
        return;
      }
      setOperators(loaded);
    } catch (error) {
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      console.error('Error al cargar operadores:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar la lista de operadores.'
      );
    } finally {
      if (loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadAllOperators();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadAllOperators]);

  useEffect(() => {
    // Clear pending confirmations and close edit modal if operator locks or switches mid-flow.
    setPendingStatusChange(null);
    if (!activeOperator) {
      if (!formSubmittingRef.current) {
        setModalMode(null);
      }
    } else {
      setFeedbackError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const handleCloseOperatorModal = useCallback(() => {
    setModalMode(null);
  }, []);

  useModalDialog({
    open: modalMode !== null,
    busy: isSavingForm,
    onClose: handleCloseOperatorModal,
    dialogRef: modalDialogRef,
    initialFocusRef: nameInputRef,
  });

  const activeCount = operators.filter((op) => op.active).length;

  const ensureActiveOperator = (reason: string): Operator | null => {
    if (!activeOperator) {
      setFeedbackError('Active su PIN de operador antes de modificar operadores.');
      onRequestOperatorPin(reason);
      return null;
    }
    return activeOperator;
  };

  const handleOpenCreateModal = () => {
    setFeedbackError(null);

    if (
      !ensureActiveOperator(
        'Ingrese su PIN de operador para crear un nuevo operador.'
      )
    ) {
      return;
    }

    setFormName('');
    setFormPin('');
    setFormPinConfirm('');
    setModalError(null);
    setIsSavingForm(false);
    formSubmittingRef.current = false;
    setModalMode({ kind: 'create' });
  };

  const handleOpenEditModal = (operator: Operator) => {
    setFeedbackError(null);

    if (
      !ensureActiveOperator(
        'Ingrese su PIN de operador para editar operadores o cambiar un PIN.'
      )
    ) {
      return;
    }

    setFormName(operator.name);
    setFormPin('');
    setFormPinConfirm('');
    setModalError(null);
    setIsSavingForm(false);
    formSubmittingRef.current = false;
    setModalMode({ kind: 'edit', operator });
  };

  const handleFormSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!modalMode || formSubmittingRef.current) {
      return;
    }

    if (!activeOperator) {
      setModalError('Debe activar su PIN de operador primero.');
      return;
    }

    const trimmedName = formName.trim();
    if (trimmedName === '') {
      setModalError('Ingrese el nombre del operador.');
      return;
    }

    if (modalMode.kind === 'create') {
      if (!PIN_PATTERN.test(formPin)) {
        setModalError('El PIN debe tener exactamente 4 dígitos numéricos.');
        return;
      }
      if (formPin !== formPinConfirm) {
        setModalError('Los PIN ingresados no coinciden. Revíselos e intente de nuevo.');
        return;
      }
    } else {
      const wantsPinChange = formPin !== '' || formPinConfirm !== '';
      const nameChanged = trimmedName !== modalMode.operator.name;

      if (!nameChanged && !wantsPinChange) {
        setModalError(
          'Cambie el nombre o ingrese un nuevo PIN de 4 dígitos para guardar.'
        );
        return;
      }

      if (wantsPinChange) {
        if (!PIN_PATTERN.test(formPin)) {
          setModalError('El nuevo PIN debe tener exactamente 4 dígitos numéricos.');
          return;
        }
        if (formPin !== formPinConfirm) {
          setModalError(
            'El nuevo PIN y su confirmación no coinciden. Revíselos e intente de nuevo.'
          );
          return;
        }
      }
    }

    formSubmittingRef.current = true;
    setIsSavingForm(true);
    setModalError(null);

    try {
      if (modalMode.kind === 'create') {
        const created = await createOperator({
          operatorId: activeOperator.id,
          name: trimmedName,
          pin: formPin,
        });
        toastSuccess(
          'Operador creado',
          `"${created.name}" ya puede ingresar con su PIN de 4 dígitos.`
        );
      } else {
        const wantsPinChange = formPin !== '';
        const nameChanged = trimmedName !== modalMode.operator.name;
        const updated = await updateOperator(modalMode.operator.id, {
          operatorId: activeOperator.id,
          ...(nameChanged ? { name: trimmedName } : {}),
          ...(wantsPinChange ? { pin: formPin } : {}),
        });
        const detail =
          nameChanged && wantsPinChange
            ? 'Nombre y PIN actualizados'
            : wantsPinChange
              ? 'PIN actualizado'
              : 'Nombre actualizado';
        toastSuccess(detail, `Cambios guardados para "${updated.name}".`);
      }

      setModalMode(null);

      try {
        await Promise.all([loadAllOperators(), onOperatorsChanged()]);
      } catch (refreshError) {
        console.error('Error al refrescar lista de operadores:', refreshError);
        setFeedbackError(
          'Los cambios quedaron guardados, pero no se pudo refrescar la lista. Presione Actualizar lista.'
        );
      }
    } catch (error) {
      console.error('Error al guardar operador:', error);
      setModalError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar los cambios del operador.'
      );
    } finally {
      formSubmittingRef.current = false;
      setIsSavingForm(false);
    }
  };

  const handleRequestStatusChange = (operator: Operator, nextActive: boolean) => {
    setFeedbackError(null);

    if (
      !ensureActiveOperator(
        'Ingrese su PIN de operador para activar o desactivar operadores.'
      )
    ) {
      return;
    }

    if (!nextActive && operator.active && activeCount <= 1) {
      setFeedbackError(
        'No se puede desactivar al último operador activo del almacén. Cree o reactive otro operador primero.'
      );
      return;
    }

    setPendingStatusChange({ operator, nextActive });
  };

  const handleConfirmStatusChange = async () => {
    if (!pendingStatusChange || statusSubmittingRef.current) {
      return;
    }

    if (!activeOperator) {
      setPendingStatusChange(null);
      onRequestOperatorPin(
        'Ingrese su PIN de operador para completar esta acción.'
      );
      return;
    }

    statusSubmittingRef.current = true;
    setIsUpdatingStatus(true);
    setFeedbackError(null);

    try {
      const updated = await patchOperatorStatus(
        pendingStatusChange.operator.id,
        {
          operatorId: activeOperator.id,
          active: pendingStatusChange.nextActive,
        }
      );

      const deactivatedSelf =
        !updated.active && updated.id === activeOperator.id;

      if (updated.active) {
        toastSuccess(
          'Operador reactivado',
          `"${updated.name}" puede volver a ingresar con su PIN.`
        );
      } else {
        toastSuccess(
          'Operador desactivado',
          deactivatedSelf
            ? `Se cerró el turno de "${updated.name}". Ingrese con otro operador activo.`
            : `"${updated.name}" conserva todo su historial de ventas y caja.`
        );
      }
      setPendingStatusChange(null);

      try {
        await Promise.all([loadAllOperators(), onOperatorsChanged()]);
      } catch (refreshError) {
        console.error('Error al refrescar lista de operadores:', refreshError);
        setFeedbackError(
          'El cambio de estado se guardó, pero no se pudo refrescar la lista. Presione Actualizar lista.'
        );
      }
    } catch (error) {
      console.error('Error al cambiar estado del operador:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo cambiar el estado del operador.'
      );
      setPendingStatusChange(null);
    } finally {
      statusSubmittingRef.current = false;
      setIsUpdatingStatus(false);
    }
  };

  return (
    <div className="reports-stack">
      {!activeOperator && (
        <div className="operator-gate-banner" role="status">
          <span>
            Active su PIN de operador para agregar personas, cambiar claves PIN
            o desactivar operadores antiguos.
          </span>
          <button
            type="button"
            className="btn btn--warning btn--sm"
            onClick={() =>
              onRequestOperatorPin(
                'Ingrese su PIN de operador para administrar la configuración.'
              )
            }
          >
            Ingresar PIN ahora
          </button>
        </div>
      )}

      <section className="panel">
        <div className="reports-section-header">
          <div>
            <h3 className="panel-heading">Operadores y claves PIN</h3>
            <p className="panel-subtitle">
              Administre quién puede atender la caja y registrar movimientos con
              su PIN de 4 dígitos. Los operadores desactivados conservan todo su
              historial.
            </p>
          </div>
          <div className="reports-toolbar-actions">
            <button
              type="button"
              className="btn btn--success"
              onClick={handleOpenCreateModal}
            >
              <PlusIcon size={16} />
              <span>Nuevo operador</span>
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadAllOperators()}
              disabled={isLoading}
            >
              Actualizar lista
            </button>
          </div>
        </div>

        {feedbackError && (
          <div className="alert alert--error" role="alert">
            {feedbackError}
          </div>
        )}

        {loadError && (
          <div className="alert alert--error" role="alert">
            {loadError}
          </div>
        )}

        {isLoading && operators.length === 0 ? (
          <p className="empty-inline">Cargando operadores…</p>
        ) : operators.length === 0 ? (
          <p className="empty-inline">No se encontraron operadores.</p>
        ) : (
          <div className="table-scroll">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th>Estado</th>
                  <th>Fecha de creación</th>
                  <th className="col-actions">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {operators.map((operator) => {
                  const isCurrent = activeOperator?.id === operator.id;
                  const isLastActive = operator.active && activeCount <= 1;

                  return (
                    <tr
                      key={operator.id}
                      className={!operator.active ? 'row-inactive' : ''}
                    >
                      <td>
                        <div className="cell-product-name">
                          <strong>{operator.name}</strong>
                          <div className="cell-badges">
                            {isCurrent && (
                              <span className="pill pill--info">En turno</span>
                            )}
                            {isLastActive && (
                              <span className="pill pill--neutral">
                                Único activo
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td>
                        {operator.active ? (
                          <span className="pill pill--success">Activo</span>
                        ) : (
                          <span className="pill pill--muted">Inactivo</span>
                        )}
                      </td>
                      <td className="ledger-date-cell">
                        {formatChileShortDateTime(operator.createdAt)}
                      </td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() => handleOpenEditModal(operator)}
                          >
                            Editar / Cambiar PIN
                          </button>
                          <span
                            className="row-actions-divider"
                            aria-hidden="true"
                          />
                          {operator.active ? (
                            <button
                              type="button"
                              className="btn btn--danger-outline btn--sm"
                              onClick={() =>
                                handleRequestStatusChange(operator, false)
                              }
                              disabled={isLastActive}
                              title={
                                isLastActive
                                  ? 'No se puede desactivar al último operador activo.'
                                  : 'Desactivar este operador'
                              }
                            >
                              Desactivar
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="btn btn--success btn--sm"
                              onClick={() =>
                                handleRequestStatusChange(operator, true)
                              }
                            >
                              Reactivar
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalMode !== null && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isSavingForm) {
              setModalMode(null);
            }
          }}
        >
          <div
            ref={modalDialogRef}
            className="modal-card modal-card--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="operator-form-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="operator-form-modal-title" className="modal-title">
                {modalMode.kind === 'create'
                  ? 'Nuevo operador'
                  : `Editar operador: ${modalMode.operator.name}`}
              </h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setModalMode(null)}
                disabled={isSavingForm}
              >
                Cerrar
              </button>
            </div>

            <form
              className="form-stack"
              onSubmit={(event) => void handleFormSubmit(event)}
            >
              {modalError && (
                <div className="alert alert--error alert--compact" role="alert">
                  {modalError}
                </div>
              )}

              <div className="field">
                <label htmlFor="settings-operator-name" className="field-label">
                  Nombre del operador
                </label>
                <input
                  ref={nameInputRef}
                  id="settings-operator-name"
                  type="text"
                  className="input"
                  maxLength={60}
                  value={formName}
                  onChange={(event) => {
                    setFormName(event.target.value);
                    setModalError(null);
                  }}
                  placeholder="Ej: Don Pepe, Señora Rosa, Turno tarde"
                  required
                  disabled={isSavingForm}
                />
              </div>

              <div className="form-grid-2">
                <div className="field">
                  <label htmlFor="settings-operator-pin" className="field-label">
                    {modalMode.kind === 'create'
                      ? 'PIN de 4 dígitos'
                      : 'Nuevo PIN (opcional)'}
                  </label>
                  <input
                    id="settings-operator-pin"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={PIN_LENGTH}
                    className="input input--numeric pin-input"
                    value={formPin}
                    onChange={(event) => {
                      const digitsOnly = event.target.value
                        .replace(/[^\d]/g, '')
                        .slice(0, PIN_LENGTH);
                      setFormPin(digitsOnly);
                      setModalError(null);
                    }}
                    placeholder="••••"
                    required={modalMode.kind === 'create'}
                    disabled={isSavingForm}
                  />
                </div>

                <div className="field">
                  <label
                    htmlFor="settings-operator-pin-confirm"
                    className="field-label"
                  >
                    {modalMode.kind === 'create'
                      ? 'Confirmar PIN'
                      : 'Confirmar nuevo PIN'}
                  </label>
                  <input
                    id="settings-operator-pin-confirm"
                    type="password"
                    inputMode="numeric"
                    autoComplete="new-password"
                    maxLength={PIN_LENGTH}
                    className="input input--numeric pin-input"
                    value={formPinConfirm}
                    onChange={(event) => {
                      const digitsOnly = event.target.value
                        .replace(/[^\d]/g, '')
                        .slice(0, PIN_LENGTH);
                      setFormPinConfirm(digitsOnly);
                      setModalError(null);
                    }}
                    placeholder="••••"
                    required={modalMode.kind === 'create' || formPin !== ''}
                    disabled={isSavingForm}
                  />
                </div>
              </div>

              <span className="field-hint">
                {modalMode.kind === 'create'
                  ? 'El PIN se guarda cifrado localmente. Use 4 números fáciles de recordar para la persona.'
                  : 'Deje los campos de PIN vacíos si solo desea cambiar el nombre.'}
              </span>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setModalMode(null)}
                  disabled={isSavingForm}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="btn btn--success"
                  disabled={isSavingForm}
                >
                  {isSavingForm
                    ? 'Guardando…'
                    : modalMode.kind === 'create'
                      ? 'Crear operador'
                      : 'Guardar cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmModal
        open={pendingStatusChange !== null}
        title={
          pendingStatusChange?.nextActive
            ? 'Reactivar operador'
            : 'Desactivar operador'
        }
        message={
          pendingStatusChange
            ? pendingStatusChange.nextActive
              ? `¿Reactivar a "${pendingStatusChange.operator.name}"? Podrá volver a ingresar con su PIN de 4 dígitos.`
              : pendingStatusChange.operator.id === activeOperator?.id
                ? `¿Desactivar a "${pendingStatusChange.operator.name}"? Es el operador actualmente en turno; se cerrará su turno y deberá ingresar con otro operador activo.`
                : `¿Desactivar a "${pendingStatusChange.operator.name}"? Ya no podrá iniciar turno, pero todos sus registros históricos se conservarán.`
            : ''
        }
        confirmLabel={
          pendingStatusChange?.nextActive ? 'Sí, reactivar' : 'Sí, desactivar'
        }
        tone={pendingStatusChange?.nextActive ? 'primary' : 'danger'}
        busy={isUpdatingStatus}
        onConfirm={() => void handleConfirmStatusChange()}
        onCancel={() => {
          if (!isUpdatingStatus) {
            setPendingStatusChange(null);
          }
        }}
      />
    </div>
  );
}
