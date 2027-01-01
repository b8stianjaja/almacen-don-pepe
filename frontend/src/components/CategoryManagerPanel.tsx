import { type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import {
  createCategory,
  deleteCategory,
  fetchCategories,
  updateCategory,
} from '../api/categories';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  CategoryColorToken,
  CategoryIconKey,
  Operator,
  StoreCategory,
} from '../types/domain';
import {
  CATEGORY_COLOR_OPTIONS,
  CATEGORY_ICON_OPTIONS,
  normalizeSearchText,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { PlusIcon, TagIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { CategoryIconArt } from './ProductImageFrame';
import { useToast } from './ToastContext';

interface CategoryManagerPanelProps {
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onCategoriesChanged?: (categories: StoreCategory[]) => void;
  onBusyChange?: (busy: boolean) => void;
  compact?: boolean;
}

interface StarterSuggestion {
  name: string;
  iconKey: CategoryIconKey;
  colorToken: CategoryColorToken;
  isPerishable: boolean;
}

const STARTER_SUGGESTIONS: readonly StarterSuggestion[] = [
  { name: 'Juguetes', iconKey: 'toy', colorToken: 'lavender', isPerishable: false },
  { name: 'Electrónica y Cargadores', iconKey: 'electronics', colorToken: 'cerulean', isPerishable: false },
  { name: 'Cosméticos', iconKey: 'cosmetics', colorToken: 'berry', isPerishable: false },
  { name: 'Snacks', iconKey: 'snack', colorToken: 'amber', isPerishable: false },
  { name: 'Aseo y Limpieza', iconKey: 'cleaning', colorToken: 'mint', isPerishable: false },
  { name: 'Lácteos y Huevos', iconKey: 'groceries', colorToken: 'sky', isPerishable: true },
];

export function CategoryManagerPanel({
  activeOperator,
  onRequestOperatorPin,
  onCategoriesChanged,
  onBusyChange,
  compact = false,
}: CategoryManagerPanelProps) {
  const { config: storeConfig, setCategories } = useAppConfig();
  const { toastSuccess } = useToast();

  const [items, setItems] = useState<StoreCategory[]>(storeConfig.categories);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);

  // Create / Edit inline form
  const [formOpen, setFormOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<StoreCategory | null>(
    null
  );
  const [nameInput, setNameInput] = useState('');
  const [iconKey, setIconKey] = useState<CategoryIconKey>('general');
  const [colorToken, setColorToken] = useState<CategoryColorToken>('sky');
  const [isPerishable, setIsPerishable] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [pendingDelete, setPendingDelete] = useState<StoreCategory | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    onBusyChange?.(isSaving || isDeleting);
  }, [isSaving, isDeleting, onBusyChange]);

  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const controllerRef = useRef<AbortController | null>(null);
  const loadSeqRef = useRef(0);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const refreshList = useCallback(async () => {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const seq = loadSeqRef.current + 1;
    loadSeqRef.current = seq;

    setIsLoading(true);
    setLoadError(null);

    try {
      const loaded = await fetchCategories(controller.signal);
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      setItems(loaded);
      setCategories(loaded);
      onCategoriesChanged?.(loaded);
    } catch (error) {
      if (controller.signal.aborted || loadSeqRef.current !== seq) {
        return;
      }
      console.error('Error al cargar categorías:', error);
      setLoadError(
        error instanceof Error
          ? error.message
          : 'No se pudieron cargar las categorías del almacén.'
      );
    } finally {
      if (!controller.signal.aborted && loadSeqRef.current === seq) {
        setIsLoading(false);
      }
    }
  }, [onCategoriesChanged, setCategories]);

  useEffect(() => {
    void refreshList();
    return () => {
      controllerRef.current?.abort();
    };
  }, [refreshList]);

  useEffect(() => {
    if (!activeOperator) {
      setPendingDelete(null);
    } else {
      setFeedbackError((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  const existingNormalizedNames = new Set(
    items.map((item) => normalizeSearchText(item.name))
  );

  const availableSuggestions = STARTER_SUGGESTIONS.filter(
    (s) => !existingNormalizedNames.has(normalizeSearchText(s.name))
  );

  const openCreateForm = (suggestion?: StarterSuggestion) => {
    setFeedbackError(null);
    if (!activeOperator) {
      setFeedbackError('Ingrese su PIN antes de crear una categoría.');
      onRequestOperatorPin('Ingrese su PIN para crear una nueva categoría.');
      return;
    }
    setEditingCategory(null);
    setNameInput(suggestion?.name ?? '');
    setIconKey(suggestion?.iconKey ?? 'general');
    setColorToken(suggestion?.colorToken ?? 'sky');
    setIsPerishable(suggestion?.isPerishable ?? false);
    setFormError(null);
    setFormOpen(true);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 20);
  };

  const openEditForm = (category: StoreCategory) => {
    setFeedbackError(null);
    if (!activeOperator) {
      setFeedbackError('Ingrese su PIN antes de editar una categoría.');
      onRequestOperatorPin(
        `Ingrese su PIN para editar la categoría "${category.name}".`
      );
      return;
    }
    setEditingCategory(category);
    setNameInput(category.name);
    setIconKey(category.iconKey);
    setColorToken(category.colorToken);
    setIsPerishable(category.isPerishable);
    setFormError(null);
    setFormOpen(true);
    window.setTimeout(() => {
      nameInputRef.current?.focus();
    }, 20);
  };

  const closeForm = () => {
    if (isSaving) {
      return;
    }
    setFormOpen(false);
    setEditingCategory(null);
    setFormError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (savingRef.current) {
      return;
    }

    if (!activeOperator) {
      setFormError('Debe ingresar su PIN antes de guardar.');
      return;
    }

    const trimmedName = nameInput.trim();
    if (trimmedName === '') {
      setFormError('Escriba el nombre de la categoría.');
      return;
    }

    savingRef.current = true;
    setIsSaving(true);
    setFormError(null);

    try {
      if (editingCategory) {
        const updated = await updateCategory(editingCategory.slug, {
          operatorId: activeOperator.id,
          name: trimmedName,
          iconKey,
          colorToken,
          isPerishable,
        });
        toastSuccess(
          'Categoría actualizada',
          `"${updated.name}" ya se refleja en todo el almacén.`
        );
      } else {
        const created = await createCategory({
          operatorId: activeOperator.id,
          name: trimmedName,
          iconKey,
          colorToken,
          isPerishable,
        });
        toastSuccess(
          'Categoría creada',
          `"${created.name}" ya está disponible para sus productos.`
        );
      }

      setFormOpen(false);
      setEditingCategory(null);
      await refreshList();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la categoría.'
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleRequestDelete = (category: StoreCategory) => {
    setFeedbackError(null);
    if (!activeOperator) {
      setFeedbackError('Ingrese su PIN antes de eliminar una categoría.');
      onRequestOperatorPin(
        `Ingrese su PIN para eliminar la categoría "${category.name}".`
      );
      return;
    }
    setPendingDelete(category);
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete || deletingRef.current) {
      return;
    }
    if (!activeOperator) {
      setPendingDelete(null);
      return;
    }

    deletingRef.current = true;
    setIsDeleting(true);
    setFeedbackError(null);
    const target = pendingDelete;

    try {
      await deleteCategory(target.slug, activeOperator.id);
      setPendingDelete(null);
      toastSuccess(
        'Categoría eliminada',
        `"${target.name}" fue retirada de la lista.`
      );
      await refreshList();
    } catch (error) {
      setPendingDelete(null);
      setFeedbackError(
        error instanceof Error
          ? error.message
          : 'No se pudo eliminar la categoría.'
      );
    } finally {
      deletingRef.current = false;
      setIsDeleting(false);
    }
  };

  return (
    <div
      className={compact ? 'category-manager-compact' : 'sheet-band'}
      aria-label="Categorías del almacén"
    >
      <div className="sheet-section-header sheet-section-header--tight">
        <div>
          <h3 className="panel-heading">Categorías del almacén</h3>
          <p className="panel-subtitle">
            Cree o cambie el nombre de las secciones de su local (ej: Panadería,
            Juguetes, Cargadores, Cosméticos).
          </p>
        </div>
        <button
          type="button"
          className="btn btn--primary"
          onClick={() => openCreateForm()}
        >
          <PlusIcon size={16} />
          <span>Nueva categoría</span>
        </button>
      </div>

      {!activeOperator && (
        <OperatorGateBanner
          message="Para agregar, cambiar o borrar categorías, ingrese su PIN."
          buttonLabel="Ingresar PIN"
          onRequestPin={() =>
            onRequestOperatorPin(
              'Ingrese su PIN para administrar las categorías del almacén.'
            )
          }
        />
      )}

      {availableSuggestions.length > 0 && !formOpen && (
        <div className="category-suggestions-bar">
          <span className="filter-bar-label">Agregar rápido:</span>
          <div className="filter-pills">
            {availableSuggestions.map((suggestion) => (
              <button
                key={suggestion.name}
                type="button"
                className="chip-btn chip-btn--sm"
                onClick={() => openCreateForm(suggestion)}
              >
                <PlusIcon size={13} />
                <span>{suggestion.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {formOpen && (
        <form
          className="category-editor-card form-stack"
          onSubmit={(event) => void handleSubmit(event)}
        >
          <div className="field-label-row">
            <strong className="category-editor-title">
              {editingCategory
                ? `Editar categoría: ${editingCategory.name}`
                : 'Nueva categoría'}
            </strong>
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={closeForm}
              disabled={isSaving}
            >
              Cancelar
            </button>
          </div>

          {formError && (
            <div className="alert alert--error alert--no-top" role="alert">
              {formError}
            </div>
          )}

          <div className="field">
            <label htmlFor="category-name-input" className="field-label">
              Nombre de la categoría
            </label>
            <input
              ref={nameInputRef}
              id="category-name-input"
              type="text"
              className="input"
              maxLength={50}
              value={nameInput}
              onChange={(event) => {
                setNameInput(event.target.value);
                setFormError(null);
              }}
              placeholder="Ej: Juguetes, Electrónica y Cargadores, Cosméticos"
              required
              disabled={isSaving}
            />
          </div>

          <div className="form-grid-2">
            <div className="field">
              <span className="field-label">Ícono</span>
              <div
                className="category-picker-grid"
                role="radiogroup"
                aria-label="Ícono de categoría"
              >
                {CATEGORY_ICON_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="radio"
                    aria-checked={iconKey === opt.key}
                    className={`category-option-btn ${
                      iconKey === opt.key ? 'category-option-btn--active' : ''
                    }`}
                    onClick={() => setIconKey(opt.key)}
                    disabled={isSaving}
                  >
                    <CategoryIconArt iconKey={opt.key} compact />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="field">
              <span className="field-label">Color suave</span>
              <div
                className="category-color-grid"
                role="radiogroup"
                aria-label="Color de categoría"
              >
                {CATEGORY_COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.token}
                    type="button"
                    role="radio"
                    aria-checked={colorToken === opt.token}
                    className={`category-color-btn category-color-btn--tone-${opt.token} ${
                      colorToken === opt.token ? 'category-color-btn--active' : ''
                    }`}
                    onClick={() => setColorToken(opt.token)}
                    disabled={isSaving}
                  >
                    <span className="category-color-swatch" aria-hidden="true" />
                    <span>{opt.label}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={isPerishable}
              onChange={(event) => setIsPerishable(event.target.checked)}
              disabled={isSaving}
            />
            <span>
              Es producto fresco o de feria (aparece en la lista de compras de
              feria)
            </span>
          </label>

          <div className="inventory-form-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={closeForm}
              disabled={isSaving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--success"
              disabled={isSaving}
            >
              {isSaving
                ? 'Guardando…'
                : editingCategory
                  ? 'Guardar cambios'
                  : 'Agregar categoría'}
            </button>
          </div>
        </form>
      )}

      {(feedbackError || loadError) && (
        <div className="alert alert--error" role="alert">
          {feedbackError ?? loadError}
        </div>
      )}

      {isLoading && items.length === 0 ? (
        <p className="empty-inline">Cargando categorías…</p>
      ) : items.length === 0 ? (
        <div className="empty-inline">
          <TagIcon size={18} /> No hay categorías cargadas todavía.
        </div>
      ) : (
        <ul className="category-manager-list" aria-label="Lista de categorías">
          {items.map((cat) => {
            const totalRefs = cat.productCount + cat.archivedProductCount;
            const cannotDelete = cat.isSystem || totalRefs > 0;
            const deleteTitle = cat.isSystem
              ? 'Esta categoría es parte del sistema y no se puede borrar.'
              : cat.productCount > 0
                ? `Tiene ${cat.productCount} ${
                    cat.productCount === 1 ? 'producto' : 'productos'
                  }. Cambie primero esos productos a otra categoría.`
                : cat.archivedProductCount > 0
                  ? 'Tiene productos antiguos en el historial y se conserva para sus reportes.'
                  : `Eliminar la categoría ${cat.name}`;

            return (
              <li key={cat.slug} className="category-manager-row">
                <div className="category-manager-identity">
                  <span
                    className={`category-badge-icon category-badge-icon--tone-${cat.colorToken}`}
                    aria-hidden="true"
                  >
                    <CategoryIconArt iconKey={cat.iconKey} compact />
                  </span>
                  <div className="category-manager-copy">
                    <div className="cell-badges">
                      <strong>{cat.name}</strong>
                      {cat.isPerishable && (
                        <span className="pill pill--success pill--xs">
                          Fresco / feria
                        </span>
                      )}
                      {cat.isSystem && (
                        <span className="pill pill--neutral pill--xs">
                          Fija del sistema
                        </span>
                      )}
                    </div>
                    <span className="cell-subtext tabular-nums">
                      {cat.productCount === 0
                        ? cat.archivedProductCount > 0
                          ? `Sin productos activos (${cat.archivedProductCount} en historial)`
                          : 'Sin productos aún'
                        : cat.productCount === 1
                          ? '1 producto'
                          : `${cat.productCount} productos`}
                    </span>
                  </div>
                </div>

                <div className="row-actions">
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => openEditForm(cat)}
                  >
                    Editar
                  </button>
                  <button
                    type="button"
                    className="btn btn--danger-outline btn--sm"
                    onClick={() => handleRequestDelete(cat)}
                    disabled={cannotDelete}
                    title={deleteTitle}
                  >
                    Eliminar
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmModal
        open={pendingDelete !== null}
        title="Eliminar categoría"
        message={
          pendingDelete
            ? `¿Seguro que desea eliminar la categoría "${pendingDelete.name}"? No tiene productos asociados.`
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
