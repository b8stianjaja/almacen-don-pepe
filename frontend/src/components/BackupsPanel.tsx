import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createBackup,
  downloadBackupFile,
  fetchBackups,
} from '../api/reports';
import type { BackupFileInfo, Operator } from '../types/domain';
import { formatBytes, formatChileShortDateTime } from '../utils/format';

interface BackupsPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
}

export function BackupsPanel({
  activeOperator,
  onRequestOperatorPin,
}: BackupsPanelProps) {
  const [backups, setBackups] = useState<BackupFileInfo[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isCreating, setIsCreating] = useState(false);
  const [downloadingFilename, setDownloadingFilename] = useState<string | null>(
    null
  );
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  const creatingRef = useRef(false);
  const downloadingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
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
      const loaded = await fetchBackups(controller.signal);
      if (loadSeqRef.current !== seq) {
        return;
      }
      setBackups(loaded);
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
      if (loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void loadBackups();
    return () => {
      controllerRef.current?.abort();
    };
  }, [loadBackups]);

  const handleCreateBackup = async () => {
    setFeedbackError(null);
    setFeedbackSuccess(null);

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
      setFeedbackSuccess(
        `Respaldo creado con éxito: ${result.backup.filename} (${formatBytes(result.backup.sizeBytes)}) por ${result.operatorName}.`
      );
      await loadBackups();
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

  const handleDownloadBackup = async (filename: string) => {
    if (downloadingRef.current) {
      return;
    }

    setFeedbackError(null);
    setFeedbackSuccess(null);
    downloadingRef.current = true;
    setDownloadingFilename(filename);

    try {
      await downloadBackupFile(filename);
      setFeedbackSuccess(
        `Descarga iniciada: ${filename}. Guarde el archivo en su pendrive o carpeta segura.`
      );
    } catch (error) {
      console.error('Error al descargar respaldo:', error);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo descargar el archivo de respaldo.'
      );
    } finally {
      downloadingRef.current = false;
      setDownloadingFilename(null);
    }
  };

  return (
    <div className="reports-stack">
      <section className="panel">
        <div className="reports-section-header">
          <div>
            <h3 className="panel-heading">Respaldos locales de la base de datos</h3>
            <p className="panel-subtitle">
              Genera una copia completa e independiente en la carpeta local de
              respaldos sin cerrar el almacén (SQLite <code>VACUUM INTO</code>).
              Presione <strong>Descargar</strong> en cualquier fila para guardar
              una copia directo en un pendrive.
            </p>
          </div>
          <div className="reports-toolbar-actions">
            <button
              type="button"
              className="btn btn--success"
              onClick={() => void handleCreateBackup()}
              disabled={isCreating || downloadingFilename !== null}
            >
              {isCreating ? 'Creando respaldo…' : 'Crear respaldo ahora'}
            </button>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              onClick={() => void loadBackups()}
              disabled={isLoading || isCreating || downloadingFilename !== null}
            >
              Actualizar lista
            </button>
          </div>
        </div>

        {feedbackSuccess && (
          <div className="alert alert--success" role="status">
            {feedbackSuccess}
          </div>
        )}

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

        {isLoading && backups.length === 0 ? (
          <p className="empty-inline">Cargando respaldos guardados…</p>
        ) : backups.length === 0 ? (
          <p className="empty-inline">
            Aún no hay respaldos guardados en la carpeta local. Presione
            &ldquo;Crear respaldo ahora&rdquo; para generar la primera copia.
          </p>
        ) : (
          <div className="table-scroll">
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
                        <code>{item.filename}</code>
                      </td>
                      <td className="col-num">{formatBytes(item.sizeBytes)}</td>
                      <td className="ledger-date-cell">
                        {formatChileShortDateTime(item.createdAt)}
                      </td>
                      <td className="col-actions">
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => void handleDownloadBackup(item.filename)}
                          disabled={downloadingFilename !== null || isCreating}
                        >
                          {isDownloadingThis ? 'Descargando…' : 'Descargar'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
