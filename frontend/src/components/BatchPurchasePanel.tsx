import {
  type FormEvent,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createBatchPurchase } from '../api/inventory';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  BatchPurchaseItemPayload,
  CreateBatchPurchasePayload,
  CreateBatchPurchaseResponse,
  Operator,
  Product,
  PurchaseSourceType,
} from '../types/domain';
import {
  buildProductSearchHaystack,
  calculateComputedUnitCostClp,
  CATEGORY_LABELS,
  collectDistinctSuppliers,
  compareEsCl,
  defaultSourceForSupplier,
  formatClp,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatSignedClp,
  formatStockAmount,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  normalizeSupplierKey,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_UNIT_SHORT,
  PURCHASE_SOURCE_LABELS,
} from '../utils/format';
import { ConfirmModal } from './ConfirmModal';
import { CloseIcon, PlusIcon } from './Icons';

interface BatchPurchasePanelProps {
  activeProducts: Product[];
  activeOperator: Operator | null;
  initialDraft?: {
    id: number;
    supplierName: string | null;
    productIds: number[];
  } | null;
  onConsumeInitialDraft?: () => void;
  onDraftCountChange?: (count: number) => void;
  onRequestOperatorPin: (reason?: string) => void;
  onBatchRecorded: (response: CreateBatchPurchaseResponse) => Promise<void>;
}

type LineCostInputMode = 'pack' | 'total';
type WeightInputUnit = 'kg' | 'g';

interface BatchDraftRow {
  rowId: number;
  productId: number;
  packsInput: string;
  unitsPerPackInput: string;
  costInputMode: LineCostInputMode;
  costInput: string;
  weightUnit: WeightInputUnit;
  weightInput: string;
  updateProductCost: boolean;
}

interface ResolvedDraftRow {
  row: BatchDraftRow;
  product: Product | null;
  weighted: boolean;
  packs: number | null;
  unitsPerPack: number | null;
  amount: number | null;
  packCostClp: number | null;
  totalCostClp: number | null;
  computedUnitCostClp: number | null;
  costDeltaClp: number | null;
  marginWarning: boolean;
  valid: boolean;
  errorHint: string | null;
}

const PURCHASE_SOURCE_OPTIONS: PurchaseSourceType[] = [
  'wholesale',
  'feria',
  'panaderia',
];

interface BatchLineCardProps {
  entry: ResolvedDraftRow;
  idx: number;
  isSubmitting: boolean;
  onUpdateRow: (
    rowId: number,
    updater: (row: BatchDraftRow) => BatchDraftRow
  ) => void;
  onRemoveRow: (rowId: number) => void;
}

const BatchLineCard = memo(function BatchLineCard({
  entry,
  idx,
  isSubmitting,
  onUpdateRow,
  onRemoveRow,
}: BatchLineCardProps) {
  const { row, product } = entry;

  if (!product) {
    return (
      <div className="batch-line-card batch-line-card--warning">
        <div className="batch-line-top">
          <div className="batch-line-title-group">
            <span className="batch-line-index">#{idx + 1}</span>
            <div>
              <div className="cell-badges">
                <strong>Producto no disponible (ID #{row.productId})</strong>
                <span className="pill pill--danger">Inactivo o eliminado</span>
              </div>
              <span className="cell-subtext">
                Este producto ya no está activo. Quítelo de la lista para poder
                registrar el pedido.
              </span>
            </div>
          </div>
          <button
            type="button"
            className="cart-remove-btn"
            onClick={() => onRemoveRow(row.rowId)}
            disabled={isSubmitting}
            aria-label="Quitar producto no disponible del pedido"
            title="Quitar línea"
          >
            <CloseIcon size={16} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`batch-line-card ${
        entry.marginWarning ? 'batch-line-card--warning' : ''
      }`}
    >
      <div className="batch-line-top">
        <div className="batch-line-title-group">
          <span className="batch-line-index">#{idx + 1}</span>
          <div>
            <div className="cell-badges">
              <strong>{product.name}</strong>
              {product.brand && (
                <span className="pill pill--brand">{product.brand}</span>
              )}
              {product.formatLabel && (
                <span className="pill pill--format">{product.formatLabel}</span>
              )}
              <span className="pill pill--neutral">
                {CATEGORY_LABELS[product.category]}
              </span>
              {entry.marginWarning && (
                <span className="pill pill--danger">Costo ≥ venta</span>
              )}
            </div>
            <span className="cell-subtext tabular-nums">
              Stock actual:{' '}
              {formatStockAmount(product.stockAmount, product.pricingMode)} ·
              Costo actual:{' '}
              {formatPriceWithUnit(product.costClp, product.pricingMode)} ·
              Venta:{' '}
              {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
            </span>
          </div>
        </div>

        <button
          type="button"
          className="cart-remove-btn"
          onClick={() => onRemoveRow(row.rowId)}
          disabled={isSubmitting}
          aria-label={`Quitar ${product.name} del pedido`}
          title="Quitar línea"
        >
          <CloseIcon size={16} />
        </button>
      </div>

      <div className="batch-line-inputs">
        {entry.weighted ? (
          <>
            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={`batch-weight-${row.rowId}`}
                  className="field-label"
                >
                  Peso ({row.weightUnit})
                </label>
                <div className="inline-unit-toggle">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.weightUnit === 'kg' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.weightUnit === 'kg') {
                          return prev;
                        }
                        const grams = parseWeightInputToGrams(
                          prev.weightInput,
                          'g'
                        );
                        return {
                          ...prev,
                          weightUnit: 'kg',
                          weightInput:
                            grams !== null && grams > 0
                              ? formatGramsAsKgInput(grams)
                              : prev.weightInput,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    kg
                  </button>
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.weightUnit === 'g' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.weightUnit === 'g') {
                          return prev;
                        }
                        const grams = parseWeightInputToGrams(
                          prev.weightInput,
                          'kg'
                        );
                        return {
                          ...prev,
                          weightUnit: 'g',
                          weightInput:
                            grams !== null && grams > 0
                              ? String(grams)
                              : prev.weightInput,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    g
                  </button>
                </div>
              </div>
              <input
                id={`batch-weight-${row.rowId}`}
                type="text"
                inputMode={row.weightUnit === 'kg' ? 'decimal' : 'numeric'}
                className="input input--numeric"
                value={row.weightInput}
                onChange={(event) => {
                  const raw = event.target.value;
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    weightInput:
                      prev.weightUnit === 'kg'
                        ? raw.replace(/[^\d.,]/g, '')
                        : raw.replace(/[^\d]/g, ''),
                  }));
                }}
                placeholder={row.weightUnit === 'kg' ? 'Ej: 15' : 'Ej: 15000'}
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <label
                htmlFor={`batch-cost-${row.rowId}`}
                className="field-label"
              >
                Total pagado (CLP)
              </label>
              <input
                id={`batch-cost-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--numeric"
                value={row.costInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    costInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 9),
                  }))
                }
                placeholder="Ej: 18000"
                disabled={isSubmitting}
              />
            </div>
          </>
        ) : (
          <>
            <div className="field">
              <label
                htmlFor={`batch-packs-${row.rowId}`}
                className="field-label"
              >
                Packs / cajas
              </label>
              <input
                id={`batch-packs-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={5}
                className="input input--numeric"
                value={row.packsInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    packsInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 5),
                  }))
                }
                placeholder="Ej: 3"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <label
                htmlFor={`batch-packsize-${row.rowId}`}
                className="field-label"
              >
                Unid. por pack
              </label>
              <input
                id={`batch-packsize-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={5}
                className="input input--numeric"
                value={row.unitsPerPackInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    unitsPerPackInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 5),
                  }))
                }
                placeholder="Ej: 12"
                disabled={isSubmitting}
              />
            </div>

            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={`batch-cost-${row.rowId}`}
                  className="field-label"
                >
                  {row.costInputMode === 'pack'
                    ? 'Costo por pack ($)'
                    : 'Costo total ($)'}
                </label>
                <div className="inline-unit-toggle">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.costInputMode === 'pack' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.costInputMode === 'pack') {
                          return prev;
                        }
                        const packsNum = parseDigitsToInt(prev.packsInput);
                        const currentVal = parseDigitsToInt(prev.costInput);
                        const converted =
                          packsNum && packsNum > 0 && currentVal && currentVal > 0
                            ? String(Math.max(1, Math.round(currentVal / packsNum)))
                            : '';
                        return {
                          ...prev,
                          costInputMode: 'pack',
                          costInput: converted,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    Por pack
                  </button>
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      row.costInputMode === 'total' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() =>
                      onUpdateRow(row.rowId, (prev) => {
                        if (prev.costInputMode === 'total') {
                          return prev;
                        }
                        const packsNum = parseDigitsToInt(prev.packsInput);
                        const currentVal = parseDigitsToInt(prev.costInput);
                        const converted =
                          packsNum && packsNum > 0 && currentVal && currentVal > 0
                            ? String(currentVal * packsNum)
                            : '';
                        return {
                          ...prev,
                          costInputMode: 'total',
                          costInput: converted,
                        };
                      })
                    }
                    disabled={isSubmitting}
                  >
                    Total
                  </button>
                </div>
              </div>
              <input
                id={`batch-cost-${row.rowId}`}
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--numeric"
                value={row.costInput}
                onChange={(event) =>
                  onUpdateRow(row.rowId, (prev) => ({
                    ...prev,
                    costInput: event.target.value
                      .replace(/[^\d]/g, '')
                      .slice(0, 9),
                  }))
                }
                placeholder={
                  row.costInputMode === 'pack' ? 'Ej: 5400' : 'Ej: 16200'
                }
                disabled={isSubmitting}
              />
            </div>
          </>
        )}
      </div>

      {/* Live Line Preview Bar */}
      <div className="batch-line-footer">
        <div className="batch-line-metrics tabular-nums">
          <span>
            Ingresa:{' '}
            <strong>
              {entry.amount !== null
                ? `+${formatStockAmount(entry.amount, product.pricingMode)}`
                : '—'}
            </strong>
          </span>
          <span>
            Subtotal:{' '}
            <strong>
              {entry.totalCostClp !== null
                ? formatClp(entry.totalCostClp)
                : '—'}
            </strong>
          </span>
          <span>
            Costo unitario:{' '}
            <strong
              className={
                entry.marginWarning ? 'text-danger-strong' : undefined
              }
            >
              {entry.computedUnitCostClp !== null
                ? formatPriceWithUnit(
                    entry.computedUnitCostClp,
                    product.pricingMode
                  )
                : '—'}
            </strong>
          </span>
          {entry.costDeltaClp !== null && (
            <span
              className={`cost-delta-pill ${
                entry.costDeltaClp > 0
                  ? 'cost-delta-pill--up'
                  : entry.costDeltaClp < 0
                    ? 'cost-delta-pill--down'
                    : 'cost-delta-pill--same'
              }`}
            >
              {entry.costDeltaClp === 0
                ? 'Sin cambio'
                : `${formatSignedClp(entry.costDeltaClp)} / ${
                    PRICING_UNIT_SHORT[product.pricingMode]
                  }`}
            </span>
          )}
        </div>

        <label className="checkbox-row checkbox-row--inline">
          <input
            type="checkbox"
            checked={row.updateProductCost}
            onChange={(event) =>
              onUpdateRow(row.rowId, (prev) => ({
                ...prev,
                updateProductCost: event.target.checked,
              }))
            }
            disabled={isSubmitting}
          />
          <span>Actualizar costo</span>
        </label>
      </div>

      {entry.marginWarning && (
        <p className="balance-preview-note">
          Atención: el costo calculado (
          {entry.computedUnitCostClp !== null
            ? formatPriceWithUnit(
                entry.computedUnitCostClp,
                product.pricingMode
              )
            : ''}
          ) iguala o supera el precio de venta (
          {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}).
        </p>
      )}
    </div>
  );
});

export function BatchPurchasePanel({
  activeProducts,
  activeOperator,
  initialDraft = null,
  onConsumeInitialDraft,
  onDraftCountChange,
  onRequestOperatorPin,
  onBatchRecorded,
}: BatchPurchasePanelProps) {
  const { config: storeConfig } = useAppConfig();
  const {
    maxClpAmount,
    maxBulkGrams,
    maxBulkQuantity,
    maxBatchPurchaseItems,
  } = storeConfig.limits;

  const [supplierName, setSupplierName] = useState('');
  const [sourceType, setSourceType] = useState<PurchaseSourceType>('wholesale');
  const [batchNote, setBatchNote] = useState('');

  const [onlySupplierProducts, setOnlySupplierProducts] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const deferredProductSearch = useDeferredValue(productSearch);
  const [selectedPickerId, setSelectedPickerId] = useState<string>('');

  const [rows, setRows] = useState<BatchDraftRow[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    payload: CreateBatchPurchasePayload;
    totalCostClp: number;
    itemCount: number;
    marginWarningCount: number;
  } | null>(null);

  const nextRowIdRef = useRef(1);
  const submittingRef = useRef(false);
  const appliedDraftIdRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    onDraftCountChange?.(rows.length);
  }, [rows.length, onDraftCountChange]);

  useEffect(() => {
    setPendingConfirm(null);
    if (activeOperator) {
      setErrorMessage((prev) => (prev && prev.includes('PIN') ? null : prev));
    }
  }, [activeOperator?.id, activeOperator]);

  useEffect(() => {
    if (
      !initialDraft ||
      appliedDraftIdRef.current === initialDraft.id ||
      activeProducts.length === 0
    ) {
      return;
    }

    appliedDraftIdRef.current = initialDraft.id;
    const byId = new Map<number, Product>();
    for (const product of activeProducts) {
      byId.set(product.id, product);
    }

    const nextSupplier = initialDraft.supplierName?.trim() ?? '';
    setSupplierName(nextSupplier);
    if (nextSupplier !== '') {
      setSourceType(defaultSourceForSupplier(nextSupplier));
      setOnlySupplierProducts(true);
    } else {
      setOnlySupplierProducts(false);
    }

    const seen = new Set<number>();
    const seededRows: BatchDraftRow[] = [];
    for (const pid of initialDraft.productIds) {
      if (seen.has(pid)) {
        continue;
      }
      const product = byId.get(pid);
      if (!product) {
        continue;
      }
      seen.add(pid);
      const rowId = nextRowIdRef.current;
      nextRowIdRef.current += 1;
      const defaultPack = product.defaultPackSize ?? 1;
      seededRows.push({
        rowId,
        productId: product.id,
        packsInput: '1',
        unitsPerPackInput: String(defaultPack),
        costInputMode: 'pack',
        costInput: '',
        weightUnit: 'kg',
        weightInput: '',
        updateProductCost: true,
      });
    }

    if (seededRows.length > 0) {
      setRows(seededRows);
      setErrorMessage(null);
    } else if (initialDraft.productIds.length > 0) {
      setErrorMessage(
        'Los productos sugeridos para reposición ya no están activos en el catálogo.'
      );
    }
    onConsumeInitialDraft?.();
  }, [initialDraft, activeProducts, onConsumeInitialDraft]);

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const product of activeProducts) {
      map.set(product.id, product);
    }
    return map;
  }, [activeProducts]);

  const barcodeMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const product of activeProducts) {
      if (product.barcode !== null) {
        map.set(product.barcode, product);
        map.set(product.barcode.toLowerCase(), product);
      }
    }
    return map;
  }, [activeProducts]);

  const indexedActiveProducts = useMemo(
    () =>
      activeProducts.map((product) => ({
        product,
        searchHaystack: buildProductSearchHaystack(product),
        supplierKey: product.supplierName
          ? normalizeSupplierKey(product.supplierName)
          : null,
      })),
    [activeProducts]
  );

  const supplierChips = useMemo(
    () => collectDistinctSuppliers(activeProducts, { includePresets: true }),
    [activeProducts]
  );

  const normalizedSupplier = normalizeSupplierKey(supplierName);

  const supplierMatchingCount = useMemo(() => {
    if (normalizedSupplier === '') {
      return 0;
    }
    let count = 0;
    for (const entry of indexedActiveProducts) {
      if (entry.supplierKey === normalizedSupplier) {
        count += 1;
      }
    }
    return count;
  }, [indexedActiveProducts, normalizedSupplier]);

  useEffect(() => {
    // Automatically enable supplier-only view when the chosen supplier has tagged products,
    // and turn it off when no supplier is selected or none match yet.
    setOnlySupplierProducts(
      normalizedSupplier !== '' && supplierMatchingCount > 0
    );
  }, [normalizedSupplier, supplierMatchingCount]);

  const pickerProducts = useMemo(() => {
    const q = normalizeSearchText(deferredProductSearch);
    const filtered: Array<{ product: Product; supplierKey: string | null }> = [];

    for (const entry of indexedActiveProducts) {
      if (
        onlySupplierProducts &&
        normalizedSupplier !== '' &&
        entry.supplierKey !== normalizedSupplier
      ) {
        continue;
      }
      if (!matchesSearchTokens(entry.searchHaystack, q)) {
        continue;
      }
      filtered.push({ product: entry.product, supplierKey: entry.supplierKey });
    }

    // Prioritize products belonging to the selected supplier at the top when viewing all.
    if (!onlySupplierProducts && normalizedSupplier !== '') {
      filtered.sort((a, b) => {
        const aMatch = a.supplierKey === normalizedSupplier;
        const bMatch = b.supplierKey === normalizedSupplier;
        if (aMatch !== bMatch) {
          return aMatch ? -1 : 1;
        }
        return compareEsCl(a.product.name, b.product.name);
      });
    }

    return filtered.map((entry) => entry.product);
  }, [
    indexedActiveProducts,
    onlySupplierProducts,
    normalizedSupplier,
    deferredProductSearch,
  ]);

  const pickerOptionNodes = useMemo(
    () =>
      pickerProducts.map((product) => (
        <option key={product.id} value={product.id}>
          {product.name}
          {product.formatLabel &&
          !product.name.toLowerCase().includes(product.formatLabel.toLowerCase())
            ? ` · ${product.formatLabel}`
            : ''}
          {product.defaultPackSize ? ` (Pack ×${product.defaultPackSize})` : ''} ·
          Stock: {formatStockAmount(product.stockAmount, product.pricingMode)}
        </option>
      )),
    [pickerProducts]
  );

  const quickSupplierSuggestions = useMemo(() => {
    if (normalizedSupplier === '') {
      return [];
    }
    const existingIds = new Set(rows.map((r) => r.productId));
    const matches: Product[] = [];
    for (const entry of indexedActiveProducts) {
      if (
        entry.supplierKey === normalizedSupplier &&
        !existingIds.has(entry.product.id)
      ) {
        matches.push(entry.product);
        if (matches.length >= 12) {
          break;
        }
      }
    }
    return matches;
  }, [indexedActiveProducts, normalizedSupplier, rows]);

  const addProductRow = useCallback(
    (product: Product) => {
      setErrorMessage(null);
      setRows((prev) => {
        if (prev.length >= maxBatchPurchaseItems) {
          setErrorMessage(
            `El pedido alcanzó el máximo permitido de ${maxBatchPurchaseItems} líneas.`
          );
          return prev;
        }
        const defaultPack = product.defaultPackSize ?? 1;
        const rowId = nextRowIdRef.current;
        nextRowIdRef.current += 1;
        return [
          ...prev,
          {
            rowId,
            productId: product.id,
            packsInput: '1',
            unitsPerPackInput: String(defaultPack),
            costInputMode: defaultPack > 1 ? 'pack' : 'total',
            costInput: '',
            weightUnit: 'kg',
            weightInput: '',
            updateProductCost: true,
          },
        ];
      });
    },
    [maxBatchPurchaseItems]
  );

  const handleSelectSupplierChip = (chip: string) => {
    const isSame =
      normalizedSupplier !== '' &&
      normalizeSupplierKey(chip) === normalizedSupplier;
    if (isSame) {
      setSupplierName('');
      return;
    }
    setSupplierName(chip);
    setSourceType(defaultSourceForSupplier(chip));
  };

  const handleSearchAddSubmit = (event: FormEvent) => {
    event.preventDefault();
    const trimmed = productSearch.trim();
    if (trimmed === '') {
      if (selectedPickerId !== '') {
        const found = productMap.get(Number(selectedPickerId));
        if (found) {
          addProductRow(found);
          setSelectedPickerId('');
        }
      }
      return;
    }

    // O(1) exact barcode match first (exact or case-insensitive)
    const exactBarcode =
      barcodeMap.get(trimmed) ?? barcodeMap.get(trimmed.toLowerCase());
    if (exactBarcode) {
      addProductRow(exactBarcode);
      setProductSearch('');
      searchInputRef.current?.focus();
      return;
    }

    if (pickerProducts.length > 0) {
      addProductRow(pickerProducts[0]);
      setProductSearch('');
      searchInputRef.current?.focus();
    }
  };

  const updateRow = useCallback(
    (rowId: number, updater: (row: BatchDraftRow) => BatchDraftRow) => {
      setErrorMessage(null);
      setRows((prev) =>
        prev.map((row) => (row.rowId === rowId ? updater(row) : row))
      );
    },
    []
  );

  const removeRow = useCallback((rowId: number) => {
    setErrorMessage(null);
    setRows((prev) => prev.filter((row) => row.rowId !== rowId));
  }, []);

  const resolvedRows: ResolvedDraftRow[] = useMemo(() => {
    return rows.map((row) => {
      const product = productMap.get(row.productId) ?? null;
      if (!product) {
        return {
          row,
          product: null,
          weighted: false,
          packs: null,
          unitsPerPack: null,
          amount: null,
          packCostClp: null,
          totalCostClp: null,
          computedUnitCostClp: null,
          costDeltaClp: null,
          marginWarning: false,
          valid: false,
          errorHint: 'Producto no disponible o inactivo.',
        };
      }

      const weighted = isWeightedMode(product.pricingMode);

      if (weighted) {
        const grams = parseWeightInputToGrams(row.weightInput, row.weightUnit);
        const totalCostClp = parseDigitsToInt(row.costInput);
        const computedUnitCostClp =
          grams !== null &&
          grams > 0 &&
          totalCostClp !== null &&
          totalCostClp > 0
            ? calculateComputedUnitCostClp(
                product.pricingMode,
                grams,
                totalCostClp
              )
            : null;
        const costDeltaClp =
          computedUnitCostClp !== null
            ? computedUnitCostClp - product.costClp
            : null;
        const marginWarning =
          computedUnitCostClp !== null &&
          computedUnitCostClp >= product.salePriceClp;

        let errorHint: string | null = null;
        if (grams === null || grams <= 0) {
          errorHint = 'Ingrese peso válido.';
        } else if (grams > maxBulkGrams) {
          errorHint = `Supera el máximo de ${(maxBulkGrams / 1000).toLocaleString('es-CL')} kg.`;
        } else if (totalCostClp === null || totalCostClp <= 0) {
          errorHint = 'Ingrese total pagado ($).';
        } else if (totalCostClp > maxClpAmount) {
          errorHint = `Supera el máximo de ${formatClp(maxClpAmount)}.`;
        } else if (computedUnitCostClp === null || computedUnitCostClp < 1) {
          errorHint = 'Costo por kilo menor a $1.';
        } else if (computedUnitCostClp > maxClpAmount) {
          errorHint = 'Costo por kilo supera el máximo permitido.';
        }

        return {
          row,
          product,
          weighted: true,
          packs: null,
          unitsPerPack: null,
          amount: grams,
          packCostClp: null,
          totalCostClp,
          computedUnitCostClp,
          costDeltaClp,
          marginWarning,
          valid: errorHint === null,
          errorHint,
        };
      }

      const packs = parseDigitsToInt(row.packsInput);
      const unitsPerPack = parseDigitsToInt(row.unitsPerPackInput);
      const amount =
        packs !== null &&
        packs > 0 &&
        unitsPerPack !== null &&
        unitsPerPack > 0
          ? packs * unitsPerPack
          : null;

      const parsedCost = parseDigitsToInt(row.costInput);
      const packCostClp =
        row.costInputMode === 'pack' && parsedCost !== null && parsedCost > 0
          ? parsedCost
          : null;
      const totalCostClp =
        row.costInputMode === 'pack'
          ? packs !== null && packs > 0 && packCostClp !== null
            ? packs * packCostClp
            : null
          : parsedCost !== null && parsedCost > 0
            ? parsedCost
            : null;

      const computedUnitCostClp =
        amount !== null &&
        amount > 0 &&
        totalCostClp !== null &&
        totalCostClp > 0
          ? calculateComputedUnitCostClp(
              product.pricingMode,
              amount,
              totalCostClp
            )
          : null;

      const costDeltaClp =
        computedUnitCostClp !== null
          ? computedUnitCostClp - product.costClp
          : null;
      const marginWarning =
        computedUnitCostClp !== null &&
        computedUnitCostClp >= product.salePriceClp;

      let errorHint: string | null = null;
      if (packs === null || packs <= 0) {
        errorHint = 'Ingrese packs/cajas (> 0).';
      } else if (unitsPerPack === null || unitsPerPack <= 0) {
        errorHint = 'Ingrese unid./pack (> 0).';
      } else if (amount === null || amount > maxBulkQuantity) {
        errorHint = `Supera el máximo de ${maxBulkQuantity.toLocaleString('es-CL')} unid.`;
      } else if (totalCostClp === null || totalCostClp <= 0) {
        errorHint =
          row.costInputMode === 'pack'
            ? 'Ingrese costo por pack ($).'
            : 'Ingrese total pagado ($).';
      } else if (totalCostClp > maxClpAmount) {
        errorHint = `Supera el máximo de ${formatClp(maxClpAmount)}.`;
      } else if (computedUnitCostClp === null || computedUnitCostClp < 1) {
        errorHint = 'Costo unitario resulta menor a $1.';
      } else if (computedUnitCostClp > maxClpAmount) {
        errorHint = 'Costo unitario supera el máximo permitido.';
      }

      return {
        row,
        product,
        weighted: false,
        packs,
        unitsPerPack,
        amount,
        packCostClp,
        totalCostClp,
        computedUnitCostClp,
        costDeltaClp,
        marginWarning,
        valid: errorHint === null,
        errorHint,
      };
    });
  }, [rows, productMap]);

  const batchSummary = useMemo(() => {
    let totalCostClp = 0;
    let totalUnits = 0;
    let marginWarningCount = 0;
    let allValid = resolvedRows.length > 0;

    for (const entry of resolvedRows) {
      if (!entry.valid) {
        allValid = false;
      }
      if (entry.totalCostClp !== null) {
        totalCostClp += entry.totalCostClp;
      }
      if (!entry.weighted && entry.amount !== null) {
        totalUnits += entry.amount;
      }
      if (entry.marginWarning) {
        marginWarningCount += 1;
      }
    }

    return {
      totalCostClp,
      totalUnits,
      marginWarningCount,
      allValid: allValid && totalCostClp <= maxClpAmount,
    };
  }, [resolvedRows, maxClpAmount]);

  const handleRequestSubmit = () => {
    if (submittingRef.current) {
      return;
    }

    setErrorMessage(null);

    if (!activeOperator) {
      setErrorMessage(
        'Active su PIN de operador antes de registrar un pedido de camión.'
      );
      onRequestOperatorPin(
        'Ingrese su PIN de operador para registrar el ingreso del pedido.'
      );
      return;
    }

    if (resolvedRows.length === 0) {
      setErrorMessage('Agregue al menos un producto al pedido.');
      return;
    }

    const firstInvalidIndex = resolvedRows.findIndex((entry) => !entry.valid);
    if (firstInvalidIndex !== -1) {
      const bad = resolvedRows[firstInvalidIndex];
      setErrorMessage(
        `Revise la línea #${firstInvalidIndex + 1} (${
          bad.product?.name ?? 'producto'
        }): ${bad.errorHint ?? 'datos incompletos.'}`
      );
      return;
    }

    const items: BatchPurchaseItemPayload[] = resolvedRows.map((entry) => {
      if (entry.weighted) {
        return {
          productId: entry.row.productId,
          grams: entry.amount ?? undefined,
          totalCostClp: entry.totalCostClp ?? undefined,
          updateProductCost: entry.row.updateProductCost,
        };
      }

      if (
        entry.packs !== null &&
        entry.unitsPerPack !== null &&
        entry.unitsPerPack > 1
      ) {
        return {
          productId: entry.row.productId,
          packs: entry.packs,
          unitsPerPack: entry.unitsPerPack,
          ...(entry.row.costInputMode === 'pack' && entry.packCostClp !== null
            ? { packCostClp: entry.packCostClp }
            : { totalCostClp: entry.totalCostClp ?? undefined }),
          updateProductCost: entry.row.updateProductCost,
        };
      }

      return {
        productId: entry.row.productId,
        quantity: entry.amount ?? undefined,
        totalCostClp: entry.totalCostClp ?? undefined,
        updateProductCost: entry.row.updateProductCost,
      };
    });

    const payload: CreateBatchPurchasePayload = {
      operatorId: activeOperator.id,
      sourceType,
      supplierName: supplierName.trim() === '' ? null : supplierName.trim(),
      note: batchNote.trim() === '' ? null : batchNote.trim(),
      items,
    };

    setPendingConfirm({
      payload,
      totalCostClp: batchSummary.totalCostClp,
      itemCount: items.length,
      marginWarningCount: batchSummary.marginWarningCount,
    });
  };

  const handleConfirmBatch = async () => {
    if (!pendingConfirm || submittingRef.current) {
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setErrorMessage(null);

    try {
      const response = await createBatchPurchase(pendingConfirm.payload);
      setRows([]);
      setBatchNote('');
      setPendingConfirm(null);
      await onBatchRecorded(response);
    } catch (error) {
      console.error('Error al registrar pedido de camión:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo registrar el pedido completo.'
      );
      setPendingConfirm(null);
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  return (
    <div className="form-stack inventory-form">
      {errorMessage && (
        <div className="alert alert--error" role="alert">
          {errorMessage}
        </div>
      )}

      {/* 1 & 2. Unified Distributor Header & Fast Product Picker Band */}
      <div className="batch-setup-band">
        <div className="field">
          <span className="field-label">
            1. Elija el distribuidor / camión (se aplica a todo el pedido)
          </span>
          <div className="preset-row">
            {supplierChips.map((chip) => {
              const isSelected =
                normalizedSupplier !== '' &&
                normalizeSupplierKey(chip) === normalizedSupplier;
              return (
                <button
                  key={chip}
                  type="button"
                  className={`chip-btn ${isSelected ? 'chip-btn--active' : ''}`}
                  onClick={() => handleSelectSupplierChip(chip)}
                  disabled={isSubmitting}
                >
                  {chip}
                </button>
              );
            })}
          </div>
        </div>

        <div className="form-grid-3">
          <div className="field">
            <label htmlFor="batch-supplier-input" className="field-label">
              Nombre del proveedor
            </label>
            <input
              id="batch-supplier-input"
              type="text"
              className="input"
              maxLength={120}
              value={supplierName}
              onChange={(event) => setSupplierName(event.target.value)}
              placeholder="Ej: CCU, Coca-Cola, Fruna…"
              disabled={isSubmitting}
            />
          </div>

          <div className="field">
            <span className="field-label">Origen</span>
            <div
              className="segmented-control segmented-control--3 segmented-control--tight"
              role="radiogroup"
              aria-label="Origen del pedido"
            >
              {PURCHASE_SOURCE_OPTIONS.map((option) => (
                <button
                  key={option}
                  type="button"
                  role="radio"
                  aria-checked={sourceType === option}
                  className={`segmented-btn ${
                    sourceType === option ? 'segmented-btn--active' : ''
                  }`}
                  onClick={() => setSourceType(option)}
                  disabled={isSubmitting}
                >
                  {PURCHASE_SOURCE_LABELS[option]}
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="batch-note-input" className="field-label">
              Nota o N° factura (opcional)
            </label>
            <input
              id="batch-note-input"
              type="text"
              className="input"
              maxLength={240}
              value={batchNote}
              onChange={(event) => setBatchNote(event.target.value)}
              placeholder="Ej: Camión martes, guía #412"
              disabled={isSubmitting}
            />
          </div>
        </div>

        <div className="batch-setup-divider" aria-hidden="true" />

        <div className="field-label-row">
          <span className="field-label">
            2. Agregue los productos que llegaron
          </span>
          {normalizedSupplier !== '' && supplierMatchingCount > 0 && (
            <div className="inline-unit-toggle">
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  onlySupplierProducts ? 'chip-btn--active' : ''
                }`}
                onClick={() => setOnlySupplierProducts(true)}
                disabled={isSubmitting}
              >
                Solo {supplierName.trim()} ({supplierMatchingCount})
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  !onlySupplierProducts ? 'chip-btn--active' : ''
                }`}
                onClick={() => setOnlySupplierProducts(false)}
                disabled={isSubmitting}
              >
                Todos ({activeProducts.length})
              </button>
            </div>
          )}
        </div>

        <form className="batch-add-row" onSubmit={handleSearchAddSubmit}>
          <input
            ref={searchInputRef}
            type="search"
            className="input"
            value={productSearch}
            onChange={(event) => setProductSearch(event.target.value)}
            placeholder="Escanear código USB o buscar por nombre, marca, tamaño…"
            aria-label="Buscar o escanear producto para el pedido"
            disabled={isSubmitting}
          />

          <select
            className="input"
            value={selectedPickerId}
            aria-label="Seleccionar producto del listado"
            onChange={(event) => {
              const value = event.target.value;
              setSelectedPickerId(value);
              if (value !== '') {
                const found = productMap.get(Number(value));
                if (found) {
                  addProductRow(found);
                  setSelectedPickerId('');
                }
              }
            }}
            disabled={isSubmitting}
          >
            <option value="">
              — Elegir producto ({pickerProducts.length}) —
            </option>
            {pickerOptionNodes}
          </select>

          <button
            type="submit"
            className="btn btn--primary"
            disabled={
              isSubmitting ||
              (productSearch.trim() === '' && selectedPickerId === '')
            }
          >
            <PlusIcon size={16} />
            <span>Agregar</span>
          </button>
        </form>

        {quickSupplierSuggestions.length > 0 && (
          <div className="batch-quick-picks">
            <span className="field-hint">
              Toque rápido ({supplierName.trim()}):
            </span>
            <div className="preset-row">
              {quickSupplierSuggestions.map((product) => (
                <button
                  key={product.id}
                  type="button"
                  className="chip-btn chip-btn--sm"
                  onClick={() => addProductRow(product)}
                  disabled={isSubmitting}
                >
                  + {product.name}
                  {product.defaultPackSize
                    ? ` (×${product.defaultPackSize})`
                    : ''}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* 3. Delivery Line Items */}
      {resolvedRows.length === 0 ? (
        <div className="batch-empty-hint">
          Agregue arriba los productos del pedido. Si un producto tiene{' '}
          <strong>Unidades por pack</strong> configuradas en el catálogo, se
          rellenará automáticamente.
        </div>
      ) : (
        <div className="batch-lines-sheet">
          {resolvedRows.map((entry, idx) => (
            <BatchLineCard
              key={entry.row.rowId}
              entry={entry}
              idx={idx}
              isSubmitting={isSubmitting}
              onUpdateRow={updateRow}
              onRemoveRow={removeRow}
            />
          ))}
        </div>
      )}

      {/* 4. Batch Footer Summary & Submit */}
      {resolvedRows.length > 0 && (
        <div className="batch-summary-bar">
          <div className="batch-summary-totals tabular-nums">
            <div>
              <span className="cost-preview-label">Productos en pedido</span>
              <strong>
                {resolvedRows.length}{' '}
                {resolvedRows.length === 1 ? 'línea' : 'líneas'}
                {batchSummary.totalUnits > 0
                  ? ` · +${batchSummary.totalUnits.toLocaleString('es-CL')} unid.`
                  : ''}
              </strong>
            </div>
            <div>
              <span className="cost-preview-label">Total del pedido</span>
              <strong className="batch-summary-grand-total">
                {formatClp(batchSummary.totalCostClp)}
              </strong>
            </div>
            {batchSummary.marginWarningCount > 0 && (
              <span className="pill pill--danger">
                {batchSummary.marginWarningCount}{' '}
                {batchSummary.marginWarningCount === 1
                  ? 'producto con costo ≥ venta'
                  : 'productos con costo ≥ venta'}
              </span>
            )}
          </div>

          <div className="batch-summary-actions">
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                if (resolvedRows.length >= 2) {
                  setClearConfirmOpen(true);
                } else {
                  setRows([]);
                  setErrorMessage(null);
                }
              }}
              disabled={isSubmitting}
            >
              Limpiar lista
            </button>
            <button
              type="button"
              className="btn btn--success btn--lg"
              onClick={handleRequestSubmit}
              disabled={isSubmitting || !batchSummary.allValid}
            >
              {isSubmitting
                ? 'Guardando pedido…'
                : `Registrar pedido completo (${formatClp(
                    batchSummary.totalCostClp
                  )})`}
            </button>
          </div>
        </div>
      )}

      <ConfirmModal
        open={clearConfirmOpen}
        title="Limpiar lista del pedido"
        message={`¿Seguro que desea borrar las ${resolvedRows.length} líneas del borrador actual? Esta acción no afectará el inventario guardado.`}
        confirmLabel="Sí, limpiar lista"
        tone="danger"
        busy={isSubmitting}
        onConfirm={() => {
          setRows([]);
          setErrorMessage(null);
          setClearConfirmOpen(false);
        }}
        onCancel={() => setClearConfirmOpen(false)}
      />

      <ConfirmModal
        open={pendingConfirm !== null}
        title="Confirmar ingreso de pedido"
        message={
          pendingConfirm
            ? `¿Registrar el ingreso de ${pendingConfirm.itemCount} ${
                pendingConfirm.itemCount === 1 ? 'producto' : 'productos'
              }${
                pendingConfirm.payload.supplierName
                  ? ` de ${pendingConfirm.payload.supplierName}`
                  : ''
              } por un total de ${formatClp(
                pendingConfirm.totalCostClp
              )}? Se actualizará el stock y el costo de los productos marcados en una sola operación.${
                pendingConfirm.marginWarningCount > 0
                  ? ` Atención: ${pendingConfirm.marginWarningCount} ${
                      pendingConfirm.marginWarningCount === 1
                        ? 'producto tiene'
                        : 'productos tienen'
                    } costo igual o mayor al precio de venta actual.`
                  : ''
              }`
            : ''
        }
        confirmLabel="Sí, registrar pedido"
        tone={
          pendingConfirm && pendingConfirm.marginWarningCount > 0
            ? 'warning'
            : 'primary'
        }
        busy={isSubmitting}
        onConfirm={() => void handleConfirmBatch()}
        onCancel={() => {
          if (!isSubmitting) {
            setPendingConfirm(null);
          }
        }}
      />
    </div>
  );
}
