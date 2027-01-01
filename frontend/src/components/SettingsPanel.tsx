import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  deleteStoreLogo,
  updateStoreSettings,
  uploadStoreLogo,
} from '../api/config';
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
import type { Operator, Product, StoreLogoSize } from '../types/domain';
import {
  buildBarcodeLookupMap,
  findProductByBarcode,
  readScannerBounceGuardMs,
  readScannerSoundMode,
  sanitizeScannerText,
  type ScannerBounceGuardMs,
  type ScannerSoundMode,
  writeScannerBounceGuardMs,
  writeScannerSoundMode,
} from '../utils/barcode';
import {
  formatChileShortDateTime,
  formatClp,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatStockAmount,
  parseDigitsToInt,
  parseWeightInputToGrams,
  renderFiadoSummaryMessage,
} from '../utils/format';
import { prepareStoreLogoDataUrl } from '../utils/imageUpload';
import { playScannerTone } from '../utils/scannerAudio';
import {
  type BarcodeScanMeta,
  useBarcodeScanner,
} from '../utils/useBarcodeScanner';
import { useModalDialog } from '../utils/useModalDialog';
import { ConfirmModal } from './ConfirmModal';
import { BrandMarkIcon, PlusIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface SettingsPanelProps {
  products?: Product[];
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

type SettingsSection = 'operators' | 'store' | 'fiado' | 'scanner';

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
  products = [],
  activeOperator,
  onRequestOperatorPin,
  onOperatorsChanged,
  storeBgEnabled,
  storeBgAvailable,
  onToggleStoreBg,
}: SettingsPanelProps) {
  const { config: storeConfig, setStoreConfig } = useAppConfig();
  const [section, setSection] = useState<SettingsSection>('operators');
  const [scannerSoundMode, setScannerSoundMode] = useState<ScannerSoundMode>(
    () => readScannerSoundMode()
  );
  const [scannerBounceMs, setScannerBounceMs] =
    useState<ScannerBounceGuardMs>(() => readScannerBounceGuardMs());
  const [lastDiagnosticScan, setLastDiagnosticScan] = useState<{
    meta: BarcodeScanMeta;
    matchedProduct: Product | null;
    scannedAt: string;
  } | null>(null);
  const [rawTestInput, setRawTestInput] = useState('');

  const scannerBarcodeMap = useMemo(
    () => buildBarcodeLookupMap(products),
    [products]
  );

  const recordDiagnosticScan = useCallback(
    (code: string, meta: BarcodeScanMeta) => {
      const matched = findProductByBarcode(scannerBarcodeMap, code) ?? null;
      playScannerTone(matched ? 'scan_ok' : 'scan_not_found');
      setLastDiagnosticScan({
        meta,
        matchedProduct: matched,
        scannedAt: new Date().toLocaleTimeString('es-CL'),
      });
    },
    [scannerBarcodeMap]
  );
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

  // Store logo manager state
  const [isSavingLogo, setIsSavingLogo] = useState(false);
  const [logoError, setLogoError] = useState<string | null>(null);
  const [logoDragActive, setLogoDragActive] = useState(false);
  const [confirmRemoveLogoOpen, setConfirmRemoveLogoOpen] = useState(false);
  const logoSubmittingRef = useRef(false);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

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

  useBarcodeScanner({
    enabled:
      section === 'scanner' &&
      modalMode === null &&
      pendingStatusChange === null &&
      pendingDeleteOperator === null,
    ignoreBounceGuard: true,
    onScan: (code, meta) => {
      recordDiagnosticScan(code, meta);
    },
  });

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

  const handleLogoFileSelected = async (file: File | null | undefined) => {
    if (!file || logoSubmittingRef.current) {
      return;
    }
    setLogoError(null);
    if (!activeOperator) {
      setLogoError('Ingrese su PIN de operador para cambiar el logo del almacén.');
      onRequestOperatorPin(
        'Ingrese su PIN de operador para subir o cambiar el logo del almacén.'
      );
      return;
    }

    logoSubmittingRef.current = true;
    setIsSavingLogo(true);
    try {
      const imageDataUrl = await prepareStoreLogoDataUrl(file);
      const updatedConfig = await uploadStoreLogo({
        operatorId: activeOperator.id,
        imageDataUrl,
      });
      setStoreConfig(updatedConfig);
      toastSuccess(
        'Logo actualizado',
        'El logo del almacén ya aparece centrado en el encabezado y en la hoja A4.'
      );
    } catch (error) {
      console.error('Error al subir el logo del almacén:', error);
      setLogoError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el logo del almacén.'
      );
    } finally {
      logoSubmittingRef.current = false;
      setIsSavingLogo(false);
      if (logoInputRef.current) {
        logoInputRef.current.value = '';
      }
    }
  };

  const handleLogoFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    void handleLogoFileSelected(event.target.files?.[0]);
  };

  const handleLogoDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setLogoDragActive(false);
    void handleLogoFileSelected(event.dataTransfer.files?.[0]);
  };

  const handleConfirmRemoveLogo = async () => {
    if (logoSubmittingRef.current) {
      return;
    }
    setLogoError(null);
    if (!activeOperator) {
      setConfirmRemoveLogoOpen(false);
      setLogoError('Ingrese su PIN de operador para quitar el logo.');
      onRequestOperatorPin(
        'Ingrese su PIN de operador para quitar el logo del almacén.'
      );
      return;
    }

    logoSubmittingRef.current = true;
    setIsSavingLogo(true);
    try {
      const updatedConfig = await deleteStoreLogo({
        operatorId: activeOperator.id,
      });
      setStoreConfig(updatedConfig);
      setConfirmRemoveLogoOpen(false);
      toastSuccess(
        'Logo eliminado',
        'Se volvió a mostrar el emblema base del almacén.'
      );
    } catch (error) {
      console.error('Error al eliminar logo:', error);
      setLogoError(
        error instanceof Error
          ? error.message
          : 'No se pudo quitar el logo del almacén.'
      );
    } finally {
      logoSubmittingRef.current = false;
      setIsSavingLogo(false);
    }
  };

  const handleUpdateLogoPreference = async (patch: {
    logoSize?: StoreLogoSize;
    logoShowTitle?: boolean;
  }) => {
    if (logoSubmittingRef.current) {
      return;
    }
    setLogoError(null);
    if (!activeOperator) {
      setLogoError('Ingrese su PIN de operador para ajustar la presentación del logo.');
      onRequestOperatorPin(
        'Ingrese su PIN de operador para ajustar el tamaño o texto junto al logo.'
      );
      return;
    }

    logoSubmittingRef.current = true;
    setIsSavingLogo(true);
    try {
      const updatedConfig = await updateStoreSettings({
        operatorId: activeOperator.id,
        ...patch,
      });
      setStoreConfig(updatedConfig);
    } catch (error) {
      console.error('Error al actualizar preferencia del logo:', error);
      setLogoError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la configuración del logo.'
      );
    } finally {
      logoSubmittingRef.current = false;
      setIsSavingLogo(false);
    }
  };

  return (
    <>
      <div className="sheet-band sheet-band--compact settings-subtabs-bar">
        <div
          className="inventory-subtabs"
          role="tablist"
          aria-label="Secciones de configuración"
        >
          <button
            type="button"
            role="tab"
            aria-selected={section === 'operators'}
            className={`subtab-btn ${
              section === 'operators' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSection('operators')}
          >
            Personas y PIN
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'store'}
            className={`subtab-btn ${
              section === 'store' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSection('store')}
          >
            Almacén y Logo
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'fiado'}
            className={`subtab-btn ${
              section === 'fiado' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSection('fiado')}
          >
            Fiado y Pantalla
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={section === 'scanner'}
            className={`subtab-btn ${
              section === 'scanner' ? 'subtab-btn--active' : ''
            }`}
            onClick={() => setSection('scanner')}
          >
            Lector USB y sonidos
          </button>
        </div>
      </div>

      {section === 'store' && (
        <>
      <div className="sheet-band" aria-label="Logo del almacén">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Logo del almacén</h3>
            <p className="panel-subtitle">
              Se muestra centrado en la barra superior y en la hoja imprimible
              A4 del pan. Recomendado: PNG con fondo transparente.
            </p>
          </div>
        </div>

        <div className="store-logo-manager">
          <div className="store-logo-preview-wrap">
            <span className="field-label">Vista previa en el encabezado</span>
            <div className="store-logo-preview-header" aria-hidden="true">
              <div className="brand brand--centered">
                {storeConfig.store.logoUrl ? (
                  <img
                    src={storeConfig.store.logoUrl}
                    alt=""
                    className={`brand-logo-img brand-logo-img--${storeConfig.store.logoSize}`}
                    onError={(event) => {
                      event.currentTarget.style.display = 'none';
                    }}
                  />
                ) : (
                  <span className="brand-mark">
                    <BrandMarkIcon size={34} />
                  </span>
                )}
                {(!storeConfig.store.logoUrl ||
                  storeConfig.store.logoShowTitle) && (
                  <span className="brand-text">
                    <span className="brand-title">{storeConfig.store.name}</span>
                    <span className="brand-subtitle">
                      {storeConfig.store.subtitle}
                    </span>
                  </span>
                )}
              </div>
            </div>
          </div>

          <div
            className={`store-logo-dropzone ${
              logoDragActive ? 'store-logo-dropzone--active' : ''
            }`}
            onDragOver={(event) => {
              event.preventDefault();
              if (!logoDragActive) {
                setLogoDragActive(true);
              }
            }}
            onDragLeave={() => setLogoDragActive(false)}
            onDrop={handleLogoDrop}
          >
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={handleLogoFileInputChange}
              disabled={isSavingLogo}
            />
            <div className="store-logo-dropzone-copy">
              <strong>
                {storeConfig.store.logoUrl
                  ? 'Arrastre un nuevo logo aquí o seleccione un archivo'
                  : 'Arrastre su logo aquí o seleccione un archivo'}
              </strong>
              <span className="field-hint">
                PNG, WebP o JPG (máx. 12 MB; se ajusta automáticamente).
              </span>
            </div>
            <div className="store-logo-actions">
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => {
                  if (!activeOperator) {
                    setLogoError(
                      'Ingrese su PIN de operador para cambiar el logo.'
                    );
                    onRequestOperatorPin(
                      'Ingrese su PIN de operador para subir el logo del almacén.'
                    );
                    return;
                  }
                  logoInputRef.current?.click();
                }}
                disabled={isSavingLogo}
              >
                {isSavingLogo
                  ? 'Guardando…'
                  : storeConfig.store.logoUrl
                    ? 'Cambiar logo'
                    : 'Subir logo'}
              </button>
              {storeConfig.store.logoUrl && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setConfirmRemoveLogoOpen(true)}
                  disabled={isSavingLogo}
                >
                  Quitar logo
                </button>
              )}
            </div>
          </div>

          {storeConfig.store.logoUrl && (
            <div className="store-logo-options">
              <div className="field">
                <span className="field-label">Tamaño en la barra superior</span>
                <div
                  className="segmented-control segmented-control--3"
                  role="group"
                  aria-label="Tamaño del logo"
                >
                  {(
                    [
                      ['compact', 'Chico'],
                      ['normal', 'Normal'],
                      ['large', 'Grande'],
                    ] as const
                  ).map(([sizeKey, label]) => (
                    <button
                      key={sizeKey}
                      type="button"
                      className={`segmented-btn ${
                        storeConfig.store.logoSize === sizeKey
                          ? 'segmented-btn--active'
                          : ''
                      }`}
                      onClick={() =>
                        void handleUpdateLogoPreference({ logoSize: sizeKey })
                      }
                      disabled={isSavingLogo}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={storeConfig.store.logoShowTitle}
                  onChange={(event) =>
                    void handleUpdateLogoPreference({
                      logoShowTitle: event.target.checked,
                    })
                  }
                  disabled={isSavingLogo}
                />
                <span>
                  Mostrar nombre del almacén junto al logo (desactívelo si el
                  logo ya trae el texto)
                </span>
              </label>
            </div>
          )}

          {logoError && (
            <div className="alert alert--error alert--no-top" role="alert">
              {logoError}
            </div>
          )}
        </div>
      </div>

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

        </>
      )}

      {section === 'fiado' && (
        <>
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
                ? 'Muestra la foto del almacén con un velo cálido suave que mantiene todo fácil de leer.'
                : 'No se encontró la foto local (store-bg.jpg). Se usa el fondo crema limpio.'}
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

        </>
      )}

      {section === 'operators' && (
        <>
      {!activeOperator && (
        <OperatorGateBanner
          flush
          message="Ingrese su PIN para agregar personas, cambiar claves o desactivar cuentas antiguas."
          buttonLabel="Ingresar PIN ahora"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN para administrar la configuración.'
            )
          }
        />
      )}

      <div className="sheet-band sheet-band--flush">
        <div className="sheet-header sheet-header--compact">
          <div>
            <h3 className="panel-heading">Personas y claves PIN</h3>
            <p className="panel-subtitle">
              Elija quién puede atender y cerrar caja con su clave de 4 números.
              Las personas desactivadas conservan todo su historial.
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
        </>
      )}

      {section === 'scanner' && (
        <>
          <div className="sheet-band" aria-label="Probador en vivo del lector USB">
            <div className="sheet-section-header sheet-section-header--tight">
              <div>
                <h3 className="panel-heading">Probador en vivo del lector USB</h3>
                <p className="panel-subtitle">
                  Escanee cualquier producto aquí (sin hacer clic en ningún
                  campo) para verificar velocidad, tecla final (Enter/Tab),
                  teclado Español-Chile y coincidencia en el catálogo.
                </p>
              </div>
              {lastDiagnosticScan && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => setLastDiagnosticScan(null)}
                >
                  Limpiar prueba
                </button>
              )}
            </div>

            <div
              className={`scanner-tester-card ${
                lastDiagnosticScan
                  ? lastDiagnosticScan.matchedProduct
                    ? 'scanner-tester-card--ok'
                    : 'scanner-tester-card--warn'
                  : ''
              }`}
              role="status"
              aria-live="polite"
            >
              {!lastDiagnosticScan ? (
                <div>
                  <strong>Listo para probar su lector USB…</strong>
                  <p className="field-hint" style={{ marginTop: 4 }}>
                    Apunte el lector a un envase con código de barras y dispare.
                    Si el lector está bien configurado, aparecerá el diagnóstico
                    aquí en menos de medio segundo.
                  </p>
                </div>
              ) : (
                <>
                  <div className="scanner-quick-banner-main">
                    <span className="pill pill--mono">
                      {lastDiagnosticScan.meta.code}
                    </span>
                    {lastDiagnosticScan.matchedProduct ? (
                      <>
                        <strong>
                          {lastDiagnosticScan.matchedProduct.name}
                        </strong>
                        <span className="pill pill--success tabular-nums">
                          {formatPriceWithUnit(
                            lastDiagnosticScan.matchedProduct.salePriceClp,
                            lastDiagnosticScan.matchedProduct.pricingMode
                          )}
                        </span>
                        <span className="pill pill--neutral tabular-nums">
                          Stock:{' '}
                          {formatStockAmount(
                            lastDiagnosticScan.matchedProduct.stockAmount,
                            lastDiagnosticScan.matchedProduct.pricingMode
                          )}
                        </span>
                      </>
                    ) : (
                      <span className="pill pill--warning">
                        No registrado aún en el catálogo
                      </span>
                    )}
                    {lastDiagnosticScan.meta.layoutCorrected && (
                      <span className="pill pill--gold">
                        Teclado es-CL corregido automáticamente
                      </span>
                    )}
                  </div>

                  <div className="scanner-telemetry-grid">
                    <div className="scanner-telemetry-cell">
                      <span className="scanner-telemetry-label">
                        Código recibido
                      </span>
                      <span className="scanner-telemetry-value">
                        {lastDiagnosticScan.meta.rawCode}
                      </span>
                    </div>
                    <div className="scanner-telemetry-cell">
                      <span className="scanner-telemetry-label">
                        Velocidad
                      </span>
                      <span className="scanner-telemetry-value">
                        {lastDiagnosticScan.meta.avgKeyMs} ms/tecla
                      </span>
                    </div>
                    <div className="scanner-telemetry-cell">
                      <span className="scanner-telemetry-label">
                        Terminador
                      </span>
                      <span className="scanner-telemetry-value">
                        {lastDiagnosticScan.meta.terminator}
                      </span>
                    </div>
                    <div className="scanner-telemetry-cell">
                      <span className="scanner-telemetry-label">
                        Hora prueba
                      </span>
                      <span className="scanner-telemetry-value">
                        {lastDiagnosticScan.scannedAt}
                      </span>
                    </div>
                  </div>
                </>
              )}

              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  const { code, layoutCorrected } = sanitizeScannerText(
                    rawTestInput,
                    { fixChileanHidLayout: true }
                  );
                  if (code === '') return;
                  recordDiagnosticScan(code, {
                    rawCode: rawTestInput.trim(),
                    code,
                    charCount: code.length,
                    avgKeyMs: 0,
                    terminator: 'Enter',
                    layoutCorrected,
                  });
                  setRawTestInput('');
                }}
                style={{ display: 'flex', gap: 8, marginTop: 4 }}
              >
                <input
                  type="text"
                  className="input input--mono"
                  value={rawTestInput}
                  onChange={(event) => setRawTestInput(event.target.value)}
                  placeholder="Opcional: probar lectura directa en campo de texto…"
                  aria-label="Campo manual de prueba de lector USB"
                />
                <button
                  type="submit"
                  className="btn btn--secondary btn--sm"
                  disabled={rawTestInput.trim() === ''}
                >
                  Probar
                </button>
              </form>
            </div>
          </div>

          <div
            className="sheet-band"
            aria-label="Preferencias de sonido y sensibilidad del lector"
          >
            <div className="sheet-section-header sheet-section-header--tight">
              <div>
                <h3 className="panel-heading">Sonidos y sensibilidad (este equipo)</h3>
                <p className="panel-subtitle">
                  Confirmación sonora sin conexión para atender más rápido sin
                  mirar la pantalla en cada producto.
                </p>
              </div>
            </div>

            <div className="form-stack">
              <div className="field">
                <span className="field-label">Volumen de confirmación</span>
                <div className="filter-pills">
                  {(
                    [
                      ['normal', 'Normal'],
                      ['soft', 'Suave'],
                      ['muted', 'Silenciado'],
                    ] as const
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      className={`chip-btn ${
                        scannerSoundMode === mode ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => {
                        setScannerSoundMode(mode);
                        writeScannerSoundMode(mode);
                        if (mode !== 'muted') {
                          playScannerTone('scan_ok', mode);
                        }
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <div className="preset-row" style={{ marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => playScannerTone('scan_ok', scannerSoundMode === 'muted' ? 'normal' : scannerSoundMode)}
                  >
                    Probar sonido correcto
                  </button>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => playScannerTone('scan_not_found', scannerSoundMode === 'muted' ? 'normal' : scannerSoundMode)}
                  >
                    Probar sonido de alerta
                  </button>
                </div>
              </div>

              <div className="field">
                <span className="field-label">
                  Protección contra doble lectura accidental
                </span>
                <div className="filter-pills">
                  {(
                    [
                      [120, 'Rápido (120 ms)'],
                      [180, 'Estándar (180 ms · recomendado)'],
                      [350, 'Estricto (350 ms)'],
                    ] as const
                  ).map(([ms, label]) => (
                    <button
                      key={ms}
                      type="button"
                      className={`chip-btn ${
                        scannerBounceMs === ms ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => {
                        setScannerBounceMs(ms);
                        writeScannerBounceGuardMs(ms);
                      }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="field-hint">
                  Evita que un mismo código se marque dos veces si el gatillo
                  rebota. Escanear dos productos distintos seguidos nunca se
                  bloquea.
                </span>
              </div>
            </div>
          </div>
        </>
      )}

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
        open={confirmRemoveLogoOpen}
        title="Quitar logo del almacén"
        message="¿Seguro que desea quitar el logo actual? Se volverá a mostrar el emblema base en la barra superior y en la hoja A4."
        confirmLabel="Sí, quitar logo"
        tone="danger"
        busy={isSavingLogo}
        onConfirm={() => void handleConfirmRemoveLogo()}
        onCancel={() => {
          if (!isSavingLogo) {
            setConfirmRemoveLogoOpen(false);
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
