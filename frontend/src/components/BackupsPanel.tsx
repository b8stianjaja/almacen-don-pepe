import { useCallback, useEffect, useRef, useState } from 'react';
import { isAbortError } from '../api/client';
import {
  createBackup,
  deleteBackupFile,
  downloadBackupFile,
  downloadFullBackupZip,
  fetchBackupsOverview,
} from '../api/reports';
import type {
  BackupFileInfo,
  Operator,
  StorageHealthStats,
} from '../types/domain';
import { formatBytes, formatChileShortDateTime } from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { DownloadIcon, ShieldCheckIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

interface BackupsPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
}

export function BackupsPanel({
  activeOperator,
  onRequestOperatorPin,
}: BackupsPanelProps) {
  const { toastSuccess } = useToast();
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [storageStats, setStorageStats] = useState<StorageHealthStats | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isCreating, setIsCreating] = useState(false);
  const [isExportingZip, setIsExportingZip] = useState(false);
  const [downloadingFilename, setDownloadingFilename] = useState<string | null>(
    null
  );
  const [pendingDeleteBackup, setPendingDeleteBackup] =
    useState<BackupFileInfo | null>(null);
  const [isDeletingBackup, setIsDeletingBackup] = useState(false);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const creatingRef = useRef(false);
  const exportingZipRef = useRef(false);
  const downloadingRef = useRef(false);
  const deletingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const downloadControllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);

  const loadBackups = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;

    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;

    setIsLoading(true);
    setLoadError(null);

    try {
      const loaded = await fetchBackupsOverview(controller.signal);
      if (loadSeqRef.current !== seq) {
        return;
      }
      setBackups(loaded.backups);
      setStorageStats(loaded.storage ?? null);
    } catch (error) {
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      console.error('Error al listar respaldos locales:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudo leer la carpeta de respaldos locales.'
      );
    } finally {
      if (!controller.signal.aborted && loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadBackups();
    return () => {
      controllerRef.current?.abort();
      downloadControllerRef.current?.abort();
    };
  }, [loadBackups]);

  useEffect(() => {
    if (!activeOperator && !deletingRef.current) {
      setPendingDeleteBackup(null);
    }
  }, [activeOperator?.id, activeOperator]);

  const handleRequestDeleteBackup = (backup: BackupFileInfo) => {
    setFeedbackError(null);
    if (!activeOperator) {
      onRequestOperatorPin(
        `Ingrese su PIN de operador para eliminar el respaldo "${backup.filename}".`
      );
      return;
    }
    setPendingDeleteBackup(backup);
  };

  const handleConfirmDeleteBackup = async () => {
    if (!pendingDeleteBackup || deletingRef.current) {
      return;
    }

    if (!activeOperator) {
      setPendingDeleteBackup(null);
      onRequestOperatorPin(
        'Ingrese su PIN de operador para eliminar archivos de respaldo.'
      );
      return;
    }

    deletingRef.current = true;
    setIsDeletingBackup(true);
    setFeedbackError(null);

    const target = pendingDeleteBackup;

    try {
      await deleteBackupFile(target.filename, activeOperator.id);
      toastSuccess(
        'Respaldo eliminado',
        `Se eliminó "${target.filename}" de la carpeta local de respaldos.`
      );
      setPendingDeleteBackup(null);
      try {
        await loadBackups();
      } catch (refreshError) {
        console.error('Error al refrescar lista de respaldos:', refreshError);
        setFeedbackError(
          'El respaldo se eliminó correctamente, pero no se pudo actualizar la lista. Presione Actualizar lista.'
        );
      }
    } catch (error) {
      console.error('Error al eliminar respaldo:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo eliminar el archivo de respaldo.'
      );
      setPendingDeleteBackup(null);
    } finally {
      deletingRef.current = false;
      setIsDeletingBackup(false);
    }
  };

  const handleCreateBackup = async () => {
    setFeedbackError(null);

    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN de operador para crear un respaldo local de la base de datos.'
      );
      return;
    }

    if (creatingRef.current) {
      return;
    }

    creatingRef.current = true;
    setIsCreating(true);

    try {
      const result = await createBackup(activeOperator.id);
      toastSuccess(
        'Respaldo creado',
        `${result.backup.filename} (${formatBytes(result.backup.sizeBytes)}) · ${result.operatorName}`
      );
      try {
        await loadBackups();
      } catch (refreshError) {
        console.error('Error al refrescar lista de respaldos:', refreshError);
        setFeedbackError(
          'El respaldo se creó correctamente, pero no se pudo actualizar la lista. Presione Actualizar lista.'
        );
      }
    } catch (error) {
      console.error('Error al crear respaldo:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo crear el respaldo local.'
      );
    } finally {
      creatingRef.current = false;
      setIsCreating(false);
    }
  };

  const handleDownloadFullZip = async () => {
    setFeedbackError(null);

    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN de operador para descargar el respaldo completo con base de datos y fotos.'
      );
      return;
    }

    if (exportingZipRef.current) {
      return;
    }

    downloadControllerRef.current?.abort();
    const controller = new AbortController();
    downloadControllerRef.current = controller;

    exportingZipRef.current = true;
    setIsExportingZip(true);

    try {
      const { filename } = await downloadFullBackupZip(
        activeOperator.id,
        controller.signal
      );
      if (controller.signal.aborted) {
        return;
      }
      toastSuccess(
        'Respaldo completo descargado (.zip)',
        `${filename} incluye store.db y todas sus fotos de productos. Guárdelo en su pendrive.`
      );
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      console.error('Error al descargar respaldo completo ZIP:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo generar el respaldo completo con fotos.'
      );
    } finally {
      exportingZipRef.current = false;
      if (!controller.signal.aborted) {
        setIsExportingZip(false);
      }
    }
  };

  const handleDownloadBackup = async (filename: string) => {
    if (downloadingRef.current) {
      return;
    }

    downloadControllerRef.current?.abort();
    const controller = new AbortController();
    downloadControllerRef.current = controller;

    setFeedbackError(null);
    downloadingRef.current = true;
    setDownloadingFilename(filename);

    try {
      await downloadBackupFile(filename, controller.signal);
      if (controller.signal.aborted) {
        return;
      }
      toastSuccess(
        'Descarga iniciada',
        `${filename} — guárdelo en su pendrive o carpeta segura.`
      );
    } catch (error) {
      if (controller.signal.aborted || isAbortError(error)) {
        return;
      }
      console.error('Error al descargar respaldo:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo descargar el archivo de respaldo.'
      );
    } finally {
      downloadingRef.current = false;
      if (!controller.signal.aborted) {
        setDownloadingFilename(null);
      }
    }
  };

  return (
    <>
      {!activeOperator && (
        <OperatorGateBanner
          flush
          message="Active su PIN de operador para generar nuevos respaldos locales."
          buttonLabel="Ingresar PIN ahora"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN de operador para crear un respaldo local de la base de datos.'
            )
          }
        />
      )}

      {storageStats && (
        <div
          className="metric-strip metric-strip--4"
          aria-label="Salud del almacenamiento local"
        >
          <div className="metric-cell metric-cell--brand">
            <span className="kpi-label">Base de datos local</span>
            <strong className="kpi-value">
              {formatBytes(storageStats.dbSizeBytes)}
            </strong>
            <span className="reports-kpi-meta">
              SQLite WAL · guardado automático
            </span>
          </div>

          <div
            className={`metric-cell ${
              storageStats.missingImageFilesCount > 0
                ? 'metric-cell--warning'
                : 'metric-cell--success'
            }`}
          >
            <span className="kpi-label">Fotos de productos guardadas</span>
            <strong className="kpi-value tabular-nums">
              {storageStats.productImagesCount}
            </strong>
            <span className="reports-kpi-meta tabular-nums">
              {formatBytes(storageStats.productImagesTotalBytes)} en disco
              {storageStats.missingImageFilesCount > 0
                ? ` · ${storageStats.missingImageFilesCount} faltantes`
                : ' · persistentes entre reinicios'}
            </span>
          </div>

          <div className="metric-cell">
            <span className="kpi-label">Respaldo diario automático</span>
            <strong className="kpi-value tabular-nums">
              {storageStats.autoBackupsCount}{' '}
              {storageStats.autoBackupsCount === 1 ? 'día' : 'días'}
            </strong>
            <span className="reports-kpi-meta">
              {storageStats.latestAutoBackupAt
                ? `Último: ${formatChileShortDateTime(storageStats.latestAutoBackupAt)}`
                : 'Se crea automáticamente al iniciar'}
            </span>
          </div>

          <div className="metric-cell">
            <span className="kpi-label">Respaldos manuales</span>
            <strong className="kpi-value tabular-nums">
              {storageStats.manualBackupsCount}
            </strong>
            <span className="reports-kpi-meta">
              Copias locales en <code>data/backups/</code>
            </span>
          </div>
        </div>
      )}

      <div className="sheet-band sheet-band--flush">
        <div className="sheet-header sheet-header--compact">
          <div>
            <h3 className="panel-heading">
              Respaldos locales (base de datos y fotos)
            </h3>
            <p className="panel-subtitle">
              Use <strong>Respaldo completo (.zip con fotos)</strong> para
              guardar en un pendrive tanto la base de datos como todas sus fotos
              de productos en un solo archivo. También se crea una copia diaria
              automática de la base de datos al iniciar el sistema.
            </p>
          </div>
          <div className="reports-toolbar-actions">
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void handleDownloadFullZip()}
              disabled={
                isExportingZip || isCreating || downloadingFilename !== null
              }
            >
              <DownloadIcon size={17} />
              <span>
                {isExportingZip
                  ? 'Empaquetando .zip…'
                  : 'Respaldo completo (.zip con fotos)'}
              </span>
            </button>
            <button
              type="button"
              className="btn btn--success"
              onClick={() => void handleCreateBackup()}
              disabled={
                isCreating || isExportingZip || downloadingFilename !== null
              }
            >
              <ShieldCheckIcon size={17} />
              <span>
                {isCreating ? 'Creando respaldo…' : 'Copia rápida (.db)'}
              </span>
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadBackups()}
              disabled={
                isLoading ||
                isCreating ||
                isExportingZip ||
                downloadingFilename !== null
              }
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

        {isLoading && backups.length === 0 ? (
          <div className="sheet-band">
            <p className="empty-inline">Cargando respaldos guardados…</p>
          </div>
        ) : backups.length === 0 ? (
          <div className="sheet-band">
            <EmptyState
              icon={<ShieldCheckIcon size={24} />}
              title="Aún no hay respaldos guardados"
              description="Crea tu primera copia local de seguridad para resguardar ventas, catálogo y libreta de fiado en un pendrive."
              actionLabel={
                isCreating ? 'Creando respaldo…' : 'Crear primer respaldo'
              }
              actionTone="success"
              onAction={() => void handleCreateBackup()}
            />
          </div>
        ) : (
          <div className="table-flush">
            <table className="catalog-table">
              <thead>
                <tr>
                  <th>Archivo de respaldo</th>
                  <th className="col-num">Tamaño</th>
                  <th>Fecha y hora de creación</th>
                  <th className="col-actions">Acciones</th>
                </tr>
              </thead>
              <tbody>
                {backups.map((item) => {
                  const isDownloadingThis =
                    downloadingFilename === item.filename;
                  return (
                    <tr key={item.filename}>
                      <td>
                        <div className="cell-badges">
                          <code>{item.filename}</code>
                          <span
                            className={`pill ${
                              item.kind === 'auto'
                                ? 'pill--info'
                                : 'pill--neutral'
                            }`}
                          >
                            {item.kind === 'auto' ? 'Automático diario' : 'Manual'}
                          </span>
                        </div>
                      </td>
                      <td className="col-num">{formatBytes(item.sizeBytes)}</td>
                      <td className="ledger-date-cell">
                        {formatChileShortDateTime(item.createdAt)}
                      </td>
                      <td className="col-actions">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() =>
                              void handleDownloadBackup(item.filename)
                            }
                            disabled={
                              downloadingFilename !== null ||
                              isCreating ||
                              isDeletingBackup
                            }
                          >
                            <DownloadIcon size={15} />
                            <span>
                              {isDownloadingThis ? 'Descargando…' : 'Descargar'}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="btn btn--danger-outline btn--sm"
                            onClick={() => handleRequestDeleteBackup(item)}
                            disabled={
                              downloadingFilename !== null ||
                              isCreating ||
                              isDeletingBackup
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

      <ConfirmModal
        open={pendingDeleteBackup !== null}
        title="Eliminar respaldo local"
        message={
          pendingDeleteBackup
            ? `¿Seguro que desea eliminar el archivo "${pendingDeleteBackup.filename}" (${formatBytes(pendingDeleteBackup.sizeBytes)})? Esta acción no se puede deshacer y no afecta la base de datos actual.`
            : ''
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        busy={isDeletingBackup}
        onConfirm={() => void handleConfirmDeleteBackup()}
        onCancel={() => {
          if (!isDeletingBackup) {
            setPendingDeleteBackup(null);
          }
        }}
      />
    </>
  );
}
