import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { updateStoreSettings } from '../api/config';
import {
  createOperator,
  deleteOperator,
  fetchOperators,
  patchOperatorStatus,
  updateOperator,
} from '../api/operators';
import {
  FALLBACK_STORE_CONFIG,
  useAppConfig,
} from '../context/AppConfigContext';
import type { Operator } from '../types/domain';
import {
  formatChileShortDateTime,
  formatClp,
  formatGramsAsKgInput,
  parseDigitsToInt,
  parseWeightInputToGrams,
  renderFiadoSummaryMessage,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';
import { PlusIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface SettingsPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onOperatorsChanged: () => Promise<void>;
  storeBgEnabled: boolean;
  storeBgAvailable: boolean;
  onToggleStoreBg: (enabled: boolean) => void;
}

type ModalMode =
  | { kind: 'create' }
  | { kind: 'edit'; operator: Operator }
  | null;

const FIADO_TEMPLATE_TOKENS = ['{nombre}', '{almacen}', '{saldo}'] as const;
const FIADO_PREVIEW_SAMPLE_BALANCE_CLP = 12_500;

function formatPaymentPresetsInput(presets: readonly number[]): string {
  return presets.join(', ');
}

function parsePaymentPresetsInput(
  raw: string,
  maxPresets: number,
  maxClpAmount: number
): { ok: true; values: number[] } | { ok: false; error: string } {
  const parts = raw
    .split(/[,;]+/)
    .map((part) => part.trim())
    .filter((part) => part !== '');

  if (parts.length === 0) {
    return {
      ok: false,
      error: 'Ingrese al menos un monto rápido de abono en CLP (ej: 1000, 2000, 5000).',
    };
  }

  if (parts.length > maxPresets) {
    return {
      ok: false,
      error: `Puede configurar como máximo ${maxPresets} montos rápidos de abono.`,
    };
  }

  const seen = new Set<number>();
  const values: number[] = [];

  for (const token of parts) {
    const cleaned = token.replace(/^\$/, '').replace(/\./g, '').trim();
    if (!/^\d+$/.test(cleaned)) {
      return {
        ok: false,
        error: `El valor "${token}" no es un monto entero válido en CLP.`,
      };
    }
    const parsed = Number.parseInt(cleaned, 10);
    if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maxClpAmount) {
      return {
        ok: false,
        error: `Cada monto rápido debe estar entre $1 y ${formatClp(maxClpAmount)}.`,
      };
    }
    if (seen.has(parsed)) {
      return {
        ok: false,
        error: `El monto ${formatClp(parsed)} está repetido. Ingrese montos distintos.`,
      };
    }
    seen.add(parsed);
    values.push(parsed);
  }

  values.sort((a, b) => a - b);
  return { ok: true, values };
}

export function SettingsPanel({
  activeOperator,
  onRequestOperatorPin,
  onOperatorsChanged,
  storeBgEnabled,
  storeBgAvailable,
  onToggleStoreBg,
}: SettingsPanelProps) {
  const { config: storeConfig, setStoreConfig } = useAppConfig();
  const pinLength = storeConfig.limits.pinLength;
  const pinPattern = new RegExp(`^\\d{${pinLength}}$`);
  const { toastSuccess } = useToast();

  // Store identity & default thresholds form state
  const [storeNameInput, setStoreNameInput] = useState(storeConfig.store.name);
  const [storeSubtitleInput, setStoreSubtitleInput] = useState(
    storeConfig.store.subtitle
  );
  const [lowStockUnitInput, setLowStockUnitInput] = useState(
    String(storeConfig.thresholds.lowStockUnit)
  );
  const [lowStockKgInput, setLowStockKgInput] = useState(
    formatGramsAsKgInput(storeConfig.thresholds.lowStockGrams)
  );
  const [storeSettingsError, setStoreSettingsError] = useState<string | null>(
    null
  );
  const [isSavingStoreSettings, setIsSavingStoreSettings] = useState(false);
  const storeSettingsSubmittingRef = useRef(false);

  // Fiado settings form state
  const [fiadoPresetsInput, setFiadoPresetsInput] = useState(() =>
    formatPaymentPresetsInput(storeConfig.presets.paymentPresets)
  );
  const [fiadoTemplateInput, setFiadoTemplateInput] = useState(
    storeConfig.fiado.summaryTemplate
  );
  const [fiadoSettingsError, setFiadoSettingsError] = useState<string | null>(
    null
  );
  const [isSavingFiadoSettings, setIsSavingFiadoSettings] = useState(false);
  const fiadoSettingsSubmittingRef = useRef(false);

  useEffect(() => {
    setStoreNameInput(storeConfig.store.name);
    setStoreSubtitleInput(storeConfig.store.subtitle);
    setLowStockUnitInput(String(storeConfig.thresholds.lowStockUnit));
    setLowStockKgInput(formatGramsAsKgInput(storeConfig.thresholds.lowStockGrams));
  }, [
    storeConfig.store.name,
    storeConfig.store.subtitle,
    storeConfig.thresholds.lowStockUnit,
    storeConfig.thresholds.lowStockGrams,
  ]);

  useEffect(() => {
    setFiadoPresetsInput(
      formatPaymentPresetsInput(storeConfig.presets.paymentPresets)
    );
    setFiadoTemplateInput(storeConfig.fiado.summaryTemplate);
  }, [storeConfig.presets.paymentPresets, storeConfig.fiado.summaryTemplate]);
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

  // Delete confirmation modal state
  const [pendingDeleteOperator, setPendingDeleteOperator] =
    useState<Operator | null>(null);
  const [isDeletingOperator, setIsDeletingOperator] = useState(false);

  const formSubmittingRef = useRef(false);
  const statusSubmittingRef = useRef(false);
  const deleteSubmittingRef = useRef(false);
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
      if (!controller.signal.aborted && loadSeqRef.current === seq) {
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
    setPendingDeleteOperator(null);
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
      if (!pinPattern.test(formPin)) {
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
        if (!pinPattern.test(formPin)) {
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

  const handleRequestDeleteOperator = (operator: Operator) => {
    setFeedbackError(null);

    if (
      !ensureActiveOperator(
        'Ingrese su PIN de operador para eliminar operadores.'
      )
    ) {
      return;
    }

    if (operator.active && activeCount <= 1) {
      setFeedbackError(
        'No se puede eliminar al último operador activo del almacén. Cree o reactive otro operador primero.'
      );
      return;
    }

    setPendingDeleteOperator(operator);
  };

  const handleConfirmDeleteOperator = async () => {
    if (!pendingDeleteOperator || deleteSubmittingRef.current) {
      return;
    }

    if (!activeOperator) {
      setPendingDeleteOperator(null);
      onRequestOperatorPin(
        'Ingrese su PIN de operador para completar esta acción.'
      );
      return;
    }

    deleteSubmittingRef.current = true;
    setIsDeletingOperator(true);
    setFeedbackError(null);

    const target = pendingDeleteOperator;
    const deletedSelf = target.id === activeOperator.id;

    try {
      await deleteOperator(target.id, activeOperator.id);
      toastSuccess(
        'Operador eliminado',
        deletedSelf
          ? `Se eliminó "${target.name}" y se cerró su turno. Ingrese con otro operador activo.`
          : `"${target.name}" fue retirado de la lista de operadores.`
      );
      setPendingDeleteOperator(null);

      try {
        await Promise.all([loadAllOperators(), onOperatorsChanged()]);
      } catch (refreshError) {
        console.error('Error al refrescar lista de operadores:', refreshError);
        setFeedbackError(
          'El operador fue eliminado, pero no se pudo refrescar la lista. Presione Actualizar lista.'
        );
      }
    } catch (error) {
      console.error('Error al eliminar operador:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo eliminar al operador.'
      );
      setPendingDeleteOperator(null);
    } finally {
      deleteSubmittingRef.current = false;
      setIsDeletingOperator(false);
    }
  };

  const handleSaveStoreSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (storeSettingsSubmittingRef.current) {
      return;
    }

    setStoreSettingsError(null);

    if (!activeOperator) {
      setStoreSettingsError(
        'Active su PIN de operador antes de modificar los datos del almacén.'
      );
      onRequestOperatorPin(
        'Ingrese su PIN de operador para guardar los datos y umbrales del almacén.'
      );
      return;
    }

    const trimmedName = storeNameInput.trim();
    const trimmedSubtitle = storeSubtitleInput.trim();
    if (trimmedName === '') {
      setStoreSettingsError('Ingrese el nombre del almacén.');
      return;
    }
    if (trimmedSubtitle === '') {
      setStoreSettingsError('Ingrese un subtítulo o descripción corta.');
      return;
    }

    const parsedUnit = parseDigitsToInt(lowStockUnitInput);
    if (parsedUnit === null || parsedUnit <= 0) {
      setStoreSettingsError(
        'El stock mínimo por defecto en unidades debe ser un entero mayor a 0.'
      );
      return;
    }

    const parsedGrams = parseWeightInputToGrams(lowStockKgInput, 'kg');
    if (parsedGrams === null || parsedGrams <= 0) {
      setStoreSettingsError(
        'El stock mínimo por defecto en kilos debe ser mayor a 0 (ej: 2 o 1,5).'
      );
      return;
    }

    storeSettingsSubmittingRef.current = true;
    setIsSavingStoreSettings(true);

    try {
      const updatedConfig = await updateStoreSettings({
        operatorId: activeOperator.id,
        storeName: trimmedName,
        storeSubtitle: trimmedSubtitle,
        lowStockUnit: parsedUnit,
        lowStockGrams: parsedGrams,
      });
      setStoreConfig(updatedConfig);
      toastSuccess(
        'Configuración guardada',
        `${updatedConfig.store.name} · Mínimo por defecto: ${updatedConfig.thresholds.lowStockUnit} unid. / ${formatGramsAsKgInput(updatedConfig.thresholds.lowStockGrams)} kg`
      );
    } catch (error) {
      console.error('Error al guardar datos del almacén:', error);
      setStoreSettingsError(
        error instanceof Error
          ? error.message
          : 'No se pudieron guardar los ajustes del almacén.'
      );
    } finally {
      storeSettingsSubmittingRef.current = false;
      setIsSavingStoreSettings(false);
    }
  };

  const parsedFiadoPresetsPreview = parsePaymentPresetsInput(
    fiadoPresetsInput,
    storeConfig.limits.maxFiadoPaymentPresets,
    storeConfig.limits.maxClpAmount
  );

  const fiadoTemplatePreview = renderFiadoSummaryMessage(
    fiadoTemplateInput.trim() || FALLBACK_STORE_CONFIG.fiado.summaryTemplate,
    {
      customerName: 'Sra. Rosa',
      storeName: storeConfig.store.name,
      balanceClp: FIADO_PREVIEW_SAMPLE_BALANCE_CLP,
    }
  );

  const handleInsertFiadoToken = (token: string) => {
    setFiadoTemplateInput((prev) => {
      const separator =
        prev.length === 0 || /\s$/.test(prev) ? '' : ' ';
      const next = `${prev}${separator}${token}`;
      return next.slice(0, storeConfig.limits.maxFiadoSummaryTemplateLength);
    });
    setFiadoSettingsError(null);
  };

  const handleResetFiadoDefaults = () => {
    setFiadoPresetsInput(
      formatPaymentPresetsInput(FALLBACK_STORE_CONFIG.presets.paymentPresets)
    );
    setFiadoTemplateInput(FALLBACK_STORE_CONFIG.fiado.summaryTemplate);
    setFiadoSettingsError(null);
  };

  const handleSaveFiadoSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (fiadoSettingsSubmittingRef.current) {
      return;
    }

    setFiadoSettingsError(null);

    if (!activeOperator) {
      setFiadoSettingsError(
        'Active su PIN de operador antes de modificar los ajustes de fiado.'
      );
      onRequestOperatorPin(
        'Ingrese su PIN de operador para guardar la configuración de Fiado vecinos.'
      );
      return;
    }

    const parsedPresets = parsePaymentPresetsInput(
      fiadoPresetsInput,
      storeConfig.limits.maxFiadoPaymentPresets,
      storeConfig.limits.maxClpAmount
    );
    if (!parsedPresets.ok) {
      setFiadoSettingsError(parsedPresets.error);
      return;
    }

    const trimmedTemplate = fiadoTemplateInput.trim();
    if (trimmedTemplate === '') {
      setFiadoSettingsError(
        'Ingrese el mensaje que se copiará al portapapeles en Fiado vecinos.'
      );
      return;
    }
    if (
      trimmedTemplate.length > storeConfig.limits.maxFiadoSummaryTemplateLength
    ) {
      setFiadoSettingsError(
        `El mensaje no puede superar los ${storeConfig.limits.maxFiadoSummaryTemplateLength} caracteres.`
      );
      return;
    }

    fiadoSettingsSubmittingRef.current = true;
    setIsSavingFiadoSettings(true);

    try {
      const updatedConfig = await updateStoreSettings({
        operatorId: activeOperator.id,
        fiadoPaymentPresets: parsedPresets.values,
        fiadoSummaryTemplate: trimmedTemplate,
      });
      setStoreConfig(updatedConfig);
      toastSuccess(
        'Ajustes de fiado guardados',
        `Montos rápidos: ${updatedConfig.presets.paymentPresets.map(formatClp).join(' · ')}`
      );
    } catch (error) {
      console.error('Error al guardar ajustes de fiado:', error);
      setFiadoSettingsError(
        error instanceof Error
          ? error.message
          : 'No se pudieron guardar los ajustes de Fiado vecinos.'
      );
    } finally {
      fiadoSettingsSubmittingRef.current = false;
      setIsSavingFiadoSettings(false);
    }
  };

  return (
    <>
      <div className="sheet-band" aria-label="Datos y umbrales del almacén">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Datos y umbrales del almacén</h3>
            <p className="panel-subtitle">
              Personalice el nombre visible del local y los avisos de stock bajo
              por defecto para productos sin mínimo propio.
            </p>
          </div>
          {storeConfig.updatedAt && (
            <span className="pill pill--neutral tabular-nums">
              Último cambio: {formatChileShortDateTime(storeConfig.updatedAt)}
              {storeConfig.updatedByOperatorName
                ? ` · ${storeConfig.updatedByOperatorName}`
                : ''}
            </span>
          )}
        </div>

        <form
          className="form-stack"
          onSubmit={(event) => void handleSaveStoreSettings(event)}
        >
          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="settings-store-name" className="field-label">
                Nombre del almacén
              </label>
              <input
                id="settings-store-name"
                type="text"
                className="input"
                maxLength={80}
                value={storeNameInput}
                onChange={(event) => {
                  setStoreNameInput(event.target.value);
                  setStoreSettingsError(null);
                }}
                disabled={isSavingStoreSettings}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="settings-store-subtitle" className="field-label">
                Subtítulo o lema corto
              </label>
              <input
                id="settings-store-subtitle"
                type="text"
                className="input"
                maxLength={100}
                value={storeSubtitleInput}
                onChange={(event) => {
                  setStoreSubtitleInput(event.target.value);
                  setStoreSettingsError(null);
                }}
                disabled={isSavingStoreSettings}
                required
              />
            </div>
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="settings-low-stock-unit" className="field-label">
                Aviso stock bajo por defecto (unidades / atados)
              </label>
              <input
                id="settings-low-stock-unit"
                type="text"
                inputMode="numeric"
                maxLength={6}
                className="input input--numeric"
                value={lowStockUnitInput}
                onChange={(event) => {
                  setLowStockUnitInput(
                    event.target.value.replace(/[^\d]/g, '').slice(0, 6)
                  );
                  setStoreSettingsError(null);
                }}
                disabled={isSavingStoreSettings}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="settings-low-stock-kg" className="field-label">
                Aviso stock bajo por defecto (productos por peso, en kg)
              </label>
              <input
                id="settings-low-stock-kg"
                type="text"
                inputMode="decimal"
                maxLength={8}
                className="input input--numeric"
                value={lowStockKgInput}
                onChange={(event) => {
                  setLowStockKgInput(event.target.value);
                  setStoreSettingsError(null);
                }}
                placeholder="Ej: 2 o 1,5"
                disabled={isSavingStoreSettings}
                required
              />
            </div>
          </div>

          {storeSettingsError && (
            <div className="alert alert--error alert--no-top" role="alert">
              {storeSettingsError}
            </div>
          )}

          <div className="inventory-form-actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={isSavingStoreSettings}
            >
              {isSavingStoreSettings
                ? 'Guardando ajustes…'
                : 'Guardar datos del almacén'}
            </button>
          </div>
        </form>
      </div>

      <div className="sheet-band" aria-label="Configuración de Fiado vecinos">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Libreta de fiado (Fiado vecinos)</h3>
            <p className="panel-subtitle">
              Personalice los montos rápidos al registrar abonos y el mensaje
              que se copia al compartir el saldo con un vecino.
            </p>
          </div>
        </div>

        <form
          className="form-stack"
          onSubmit={(event) => void handleSaveFiadoSettings(event)}
        >
          <div className="field">
            <label
              htmlFor="settings-fiado-payment-presets"
              className="field-label"
            >
              Montos rápidos de abono (CLP, separados por coma)
            </label>
            <input
              id="settings-fiado-payment-presets"
              type="text"
              className="input"
              value={fiadoPresetsInput}
              onChange={(event) => {
                setFiadoPresetsInput(event.target.value);
                setFiadoSettingsError(null);
              }}
              placeholder="Ej: 1000, 2000, 5000, 10000, 20000"
              disabled={isSavingFiadoSettings}
              required
            />
            {parsedFiadoPresetsPreview.ok ? (
              <div className="preset-row" aria-label="Vista previa de montos rápidos">
                {parsedFiadoPresetsPreview.values.map((amount) => (
                  <span key={amount} className="pill pill--neutral tabular-nums">
                    {formatClp(amount)}
                  </span>
                ))}
              </div>
            ) : (
              <span className="field-hint">
                Hasta {storeConfig.limits.maxFiadoPaymentPresets} montos enteros
                positivos en CLP.
              </span>
            )}
          </div>

          <div className="field">
            <label
              htmlFor="settings-fiado-summary-template"
              className="field-label"
            >
              Plantilla al presionar &ldquo;Copiar saldo&rdquo;
            </label>
            <input
              id="settings-fiado-summary-template"
              type="text"
              className="input"
              maxLength={storeConfig.limits.maxFiadoSummaryTemplateLength}
              value={fiadoTemplateInput}
              onChange={(event) => {
                setFiadoTemplateInput(event.target.value);
                setFiadoSettingsError(null);
              }}
              disabled={isSavingFiadoSettings}
              required
            />
            <div className="preset-row">
              {FIADO_TEMPLATE_TOKENS.map((token) => (
                <button
                  key={token}
                  type="button"
                  className="chip-btn chip-btn--sm"
                  onClick={() => handleInsertFiadoToken(token)}
                  disabled={isSavingFiadoSettings}
                >
                  + {token}
                </button>
              ))}
            </div>
            <div className="balance-preview" aria-live="polite">
              <div className="balance-preview-row">
                <span>Vista previa del mensaje:</span>
              </div>
              <p className="field-hint">{fiadoTemplatePreview}</p>
            </div>
          </div>

          {fiadoSettingsError && (
            <div className="alert alert--error alert--no-top" role="alert">
              {fiadoSettingsError}
            </div>
          )}

          <div className="inventory-form-actions">
            <button
              type="submit"
              className="btn btn--primary"
              disabled={isSavingFiadoSettings}
            >
              {isSavingFiadoSettings
                ? 'Guardando ajustes…'
                : 'Guardar ajustes de fiado'}
            </button>
            <button
              type="button"
              className="btn btn--secondary"
              onClick={handleResetFiadoDefaults}
              disabled={isSavingFiadoSettings}
            >
              Restablecer valores base
            </button>
          </div>
        </form>
      </div>

      <div className="sheet-band" aria-label="Apariencia del almacén">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Apariencia del almacén</h3>
            <p className="panel-subtitle">
              Preferencias visuales guardadas solo en este equipo. No requiere
              PIN.
            </p>
          </div>
        </div>

        <label className="preference-toggle-row">
          <div className="preference-toggle-copy">
            <strong>Foto de fondo del almacén</strong>
            <span className="field-hint">
              {storeBgAvailable
                ? 'Muestra la fotografía del almacén detrás de las tarjetas con un velo cálido que mantiene alto contraste.'
                : 'No se encontró la imagen local (store-bg.jpg). Se usa el fondo crema limpio automáticamente.'}
            </span>
          </div>
          <span className="preference-switch-wrap">
            <input
              type="checkbox"
              className="preference-checkbox"
              checked={storeBgEnabled}
              onChange={(event) => onToggleStoreBg(event.target.checked)}
            />
            <span className="preference-switch-label">
              {storeBgEnabled ? 'Activada' : 'Desactivada'}
            </span>
          </span>
        </label>
      </div>

      {!activeOperator && (
        <OperatorGateBanner
          flush
          message="Active su PIN de operador para agregar personas, cambiar claves PIN o desactivar operadores antiguos."
          buttonLabel="Ingresar PIN ahora"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN de operador para administrar la configuración.'
            )
          }
        />
      )}

      <div className="sheet-band sheet-band--flush">
        <div className="sheet-header sheet-header--compact">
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

        {(feedbackError || loadError) && (
          <div className="sheet-alert-wrap">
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
          </div>
        )}

        {isLoading && operators.length === 0 ? (
          <div className="sheet-band">
            <p className="empty-inline">Cargando operadores…</p>
          </div>
        ) : operators.length === 0 ? (
          <div className="sheet-band">
            <p className="empty-inline">No se encontraron operadores.</p>
          </div>
        ) : (
          <div className="table-flush">
            <table className="catalog-table catalog-table--compact">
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
                              className="btn btn--ghost btn--sm"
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
                          <button
                            type="button"
                            className="btn btn--danger-outline btn--sm"
                            onClick={() => handleRequestDeleteOperator(operator)}
                            disabled={isLastActive}
                            title={
                              isLastActive
                                ? 'No se puede eliminar al último operador activo.'
                                : 'Eliminar este operador'
                            }
                          >
                            Eliminar
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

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
                    maxLength={pinLength}
                    className="input input--numeric pin-input"
                    value={formPin}
                    onChange={(event) => {
                      const digitsOnly = event.target.value
                        .replace(/[^\d]/g, '')
                        .slice(0, pinLength);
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
                    maxLength={pinLength}
                    className="input input--numeric pin-input"
                    value={formPinConfirm}
                    onChange={(event) => {
                      const digitsOnly = event.target.value
                        .replace(/[^\d]/g, '')
                        .slice(0, pinLength);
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

      <ConfirmModal
        open={pendingDeleteOperator !== null}
        title="Eliminar operador"
        message={
          pendingDeleteOperator
            ? pendingDeleteOperator.id === activeOperator?.id
              ? `¿Seguro que desea eliminar a "${pendingDeleteOperator.name}"? Es el operador en turno; se cerrará su sesión y deberá ingresar con otro operador activo. Sus registros históricos permanecerán intactos.`
              : `¿Seguro que desea eliminar a "${pendingDeleteOperator.name}"? Ya no aparecerá en la lista de operadores ni podrá iniciar turno (sus registros históricos permanecerán intactos).`
            : ''
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        busy={isDeletingOperator}
        onConfirm={() => void handleConfirmDeleteOperator()}
        onCancel={() => {
          if (!isDeletingOperator) {
            setPendingDeleteOperator(null);
          }
        }}
      />
    </>
  );
}
