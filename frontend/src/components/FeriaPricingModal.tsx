import {
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { createBatchPurchase } from '../api/inventory';
import { bulkUpdateProductPrices, createProduct } from '../api/products';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  BatchPurchaseItemPayload,
  Operator,
  Product,
  SelectablePricingMode,
} from '../types/domain';
import {
  allocateShippingAcrossLinesClp,
  compareEsCl,
  formatClp,
  formatGramsAsKgInput,
  formatPriceFreshness,
  formatPriceWithUnit,
  formatSignedClp,
  formatStockAmount,
  getCategoryLabel,
  getCategoryMeta,
  isWeightedMode,
  matchesSearchTokens,
  normalizeSearchText,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRICING_UNIT_SHORT,
  roundChileanPrice,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import { CloseIcon, PlusIcon, ScaleIcon } from './Icons';
import { OperatorGateBanner } from './OperatorGateBanner';
import { useToast } from './ToastContext';

export type FeriaModalTab = 'receive' | 'pricelist' | 'calculator';

interface FeriaPricingModalProps {
  open: boolean;
  initialTab?: FeriaModalTab;
  products: Product[];
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onProductsBatchUpdated?: (products: Product[]) => void;
  onProductCreated?: (product: Product) => void;
  onProductsChanged: () => Promise<void>;
  onClose: () => void;
}

interface FeriaDraftRow {
  rowId: number;
  productId: number;
  bundlesInput: string;
  sizePerBundleInput: string;
  totalPaidInput: string;
  newSalePriceInput: string;
}

interface ResolvedFeriaRow {
  row: FeriaDraftRow;
  product: Product;
  weighted: boolean;
  bundles: number;
  sizePerBundleLabel: string;
  totalAmount: number | null; // grams for weighted, integer units/bundles otherwise
  totalPaidClp: number | null;
  shippingShareClp: number;
  directUnitCostClp: number | null;
  mermaAdjustedCostClp: number | null;
  newSalePriceClp: number | null;
  projectedProfitClp: number | null;
  projectedMarginPct: number | null;
  hasAnyPurchaseInput: boolean;
  hasPartialPurchaseInput: boolean;
  validForPurchase: boolean;
  validForPriceOnly: boolean;
}

const FERIA_KG_PRESETS = [10, 15, 18, 20, 25] as const;
const FERIA_UNIT_PRESETS = [10, 12, 20, 24, 50] as const;
const MERMA_CUSHION_OPTIONS = [0, 5, 10, 15, 20] as const;
const MARGIN_SUGGEST_PCTS = [30, 40, 50, 60] as const;
const CALC_MARGIN_PCTS = [25, 30, 40, 50, 60] as const;
const DEFAULT_FERIA_SUPPLIER = 'Feria / Lo Valledor';

const CHILEAN_PRODUCE_STARTERS: ReadonlyArray<{
  label: string;
  name: string;
  category: 'verduras' | 'frutas';
  pricingMode: SelectablePricingMode;
}> = [
  { label: 'Tomates · kg', name: 'Tomates', category: 'verduras', pricingMode: 'weight_g' },
  { label: 'Papas · kg', name: 'Papas', category: 'verduras', pricingMode: 'weight_g' },
  { label: 'Limones · kg', name: 'Limones', category: 'verduras', pricingMode: 'weight_g' },
  { label: 'Cebollas · kg', name: 'Cebollas', category: 'verduras', pricingMode: 'weight_g' },
  { label: 'Paltas · kg', name: 'Paltas', category: 'frutas', pricingMode: 'weight_g' },
  { label: 'Manzanas · kg', name: 'Manzanas', category: 'frutas', pricingMode: 'weight_g' },
  { label: 'Plátanos · kg', name: 'Plátanos', category: 'frutas', pricingMode: 'weight_g' },
  { label: 'Lechuga · unid.', name: 'Lechuga', category: 'verduras', pricingMode: 'unit' },
  { label: 'Cilantro · atado', name: 'Cilantro', category: 'verduras', pricingMode: 'bundle' },
];

function computeMermaAdjustedCost(
  directCostClp: number,
  mermaPct: number
): number {
  if (directCostClp <= 0) {
    return 0;
  }
  const safePct = Math.min(50, Math.max(0, mermaPct));
  if (safePct === 0) {
    return directCostClp;
  }
  return Math.round(directCostClp / (1 - safePct / 100));
}

export function FeriaPricingModal({
  open,
  initialTab = 'receive',
  products,
  activeOperator,
  onRequestOperatorPin,
  onProductsBatchUpdated,
  onProductCreated,
  onProductsChanged,
  onClose,
}: FeriaPricingModalProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess } = useToast();

  const [tab, setTab] = useState<FeriaModalTab>(initialTab);
  const [searchTerm, setSearchTerm] = useState('');
  const [showAllProducts, setShowAllProducts] = useState(false);
  const [rows, setRows] = useState<FeriaDraftRow[]>([]);
  const [shippingInput, setShippingInput] = useState('');
  const [mermaPct, setMermaPct] = useState<number>(10);
  const [tripNote, setTripNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  // Inline quick-create seasonal produce state
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [newProdName, setNewProdName] = useState('');
  const [newProdCategory, setNewProdCategory] = useState<'verduras' | 'frutas'>(
    'verduras'
  );
  const [newProdMode, setNewProdMode] =
    useState<SelectablePricingMode>('weight_g');
  const [newProdPrice, setNewProdPrice] = useState('');
  const [isCreatingProd, setIsCreatingProd] = useState(false);
  const [createProdError, setCreateProdError] = useState<string | null>(null);

  // Tab 3: Quick no-PIN Feria Calculator state
  const [calcMode, setCalcMode] = useState<'weight_g' | 'unit'>('weight_g');
  const [calcBundles, setCalcBundles] = useState('1');
  const [calcSizePerBundle, setCalcSizePerBundle] = useState('18');
  const [calcTotalPaid, setCalcTotalPaid] = useState('');
  const [calcShipping, setCalcShipping] = useState('');
  const [calcMermaPct, setCalcMermaPct] = useState<number>(10);
  const [calcMarginPct, setCalcMarginPct] = useState<number>(40);

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nextRowIdRef = useRef(1);
  const submittingRef = useRef(false);
  const creatingRef = useRef(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (justOpened) {
      setTab(initialTab);
      setFormError(null);
      setCreateProdError(null);
      setSearchTerm('');
      setShowCreateForm(false);
    }
  }, [open, initialTab]);

  // Clean up A4 print class on afterprint and unmount
  useEffect(() => {
    const handleAfterPrint = () => {
      document.body.classList.remove('printing-feria-prices');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => {
      window.removeEventListener('afterprint', handleAfterPrint);
      document.body.classList.remove('printing-feria-prices');
    };
  }, []);

  useModalDialog({
    open,
    busy: isSaving || isCreatingProd,
    onClose,
    dialogRef,
  });

  const activeProducts = useMemo(
    () => products.filter((p) => p.active),
    [products]
  );

  const productById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of activeProducts) {
      map.set(p.id, p);
    }
    return map;
  }, [activeProducts]);

  const produceOnlyProducts = useMemo(
    () =>
      activeProducts
        .filter((product) => {
          const meta = getCategoryMeta(product.category);
          return (
            meta.isPerishable ||
            product.category === 'verduras' ||
            product.category === 'frutas' ||
            isWeightedMode(product.pricingMode)
          );
        })
        .sort((a, b) => compareEsCl(a.name, b.name)),
    [activeProducts]
  );

  const weightedProduceList = useMemo(
    () => produceOnlyProducts.filter((p) => isWeightedMode(p.pricingMode)),
    [produceOnlyProducts]
  );

  const unitProduceList = useMemo(
    () => produceOnlyProducts.filter((p) => !isWeightedMode(p.pricingMode)),
    [produceOnlyProducts]
  );

  const selectableProducts = useMemo(() => {
    const pool = showAllProducts ? activeProducts : produceOnlyProducts;
    const query = normalizeSearchText(searchTerm);
    if (query === '') {
      return pool;
    }
    return pool.filter((product) => {
      const haystack = normalizeSearchText(
        `${product.name} ${getCategoryLabel(product.category)}`
      );
      return matchesSearchTokens(haystack, query);
    });
  }, [activeProducts, produceOnlyProducts, showAllProducts, searchTerm]);

  const addProductRow = useCallback((product: Product) => {
    setRows((prev) => {
      if (prev.some((r) => r.productId === product.id)) {
        return prev;
      }
      const rowId = nextRowIdRef.current++;
      return [
        ...prev,
        {
          rowId,
          productId: product.id,
          bundlesInput: '1',
          sizePerBundleInput: '',
          totalPaidInput: '',
          newSalePriceInput:
            product.salePriceClp > 0 ? String(product.salePriceClp) : '',
        },
      ];
    });
    setFormError(null);
  }, []);

  const handleLoadAllProduce = () => {
    if (produceOnlyProducts.length === 0) {
      return;
    }
    setRows((prev) => {
      const existingIds = new Set(prev.map((r) => r.productId));
      const additions: FeriaDraftRow[] = [];
      for (const product of produceOnlyProducts) {
        if (existingIds.has(product.id)) {
          continue;
        }
        additions.push({
          rowId: nextRowIdRef.current++,
          productId: product.id,
          bundlesInput: '1',
          sizePerBundleInput: '',
          totalPaidInput: '',
          newSalePriceInput:
            product.salePriceClp > 0 ? String(product.salePriceClp) : '',
        });
      }
      return additions.length > 0 ? [...prev, ...additions] : prev;
    });
    setFormError(null);
  };

  const updateRow = useCallback(
    (rowId: number, updater: (prev: FeriaDraftRow) => FeriaDraftRow) => {
      setRows((prev) =>
        prev.map((row) => (row.rowId === rowId ? updater(row) : row))
      );
      setFormError(null);
    },
    []
  );

  const removeRow = useCallback((rowId: number) => {
    setRows((prev) => prev.filter((row) => row.rowId !== rowId));
    setFormError(null);
  }, []);

  const shippingCostClp = parseDigitsToInt(shippingInput) ?? 0;

  const resolvedRows = useMemo<ResolvedFeriaRow[]>(() => {
    const rawLineTotals = rows.map((row) => {
      const paid = parseDigitsToInt(row.totalPaidInput);
      return paid !== null && paid > 0 ? paid : 0;
    });
    const shippingShares = allocateShippingAcrossLinesClp(
      rawLineTotals,
      shippingCostClp
    );

    const out: ResolvedFeriaRow[] = [];
    for (let i = 0; i < rows.length; i += 1) {
      const row = rows[i];
      const product = productById.get(row.productId);
      if (!product) {
        continue;
      }
      const weighted = isWeightedMode(product.pricingMode);
      const bundles = Math.max(1, parseDigitsToInt(row.bundlesInput) ?? 1);

      let totalAmount: number | null = null;
      let sizePerBundleLabel = '';
      if (weighted) {
        const gramsPerBundle = parseWeightInputToGrams(
          row.sizePerBundleInput,
          'kg'
        );
        if (gramsPerBundle !== null && gramsPerBundle > 0) {
          totalAmount = bundles * gramsPerBundle;
          sizePerBundleLabel = `${formatGramsAsKgInput(gramsPerBundle)} kg`;
        }
      } else {
        const unitsPerBundle = parseDigitsToInt(row.sizePerBundleInput);
        if (unitsPerBundle !== null && unitsPerBundle > 0) {
          totalAmount = bundles * unitsPerBundle;
          sizePerBundleLabel = `${unitsPerBundle}`;
        }
      }

      const rawPaid = parseDigitsToInt(row.totalPaidInput);
      const totalPaidClp = rawPaid !== null && rawPaid > 0 ? rawPaid : null;
      const shippingShareClp =
        totalPaidClp !== null ? (shippingShares[i] ?? 0) : 0;

      const hasAnyPurchaseInput =
        row.sizePerBundleInput.trim() !== '' || row.totalPaidInput.trim() !== '';

      let directUnitCostClp: number | null = null;
      if (totalPaidClp !== null && totalAmount !== null && totalAmount > 0) {
        const effectiveTotal = totalPaidClp + shippingShareClp;
        directUnitCostClp = weighted
          ? Math.round((effectiveTotal * 1000) / totalAmount)
          : Math.round(effectiveTotal / totalAmount);
      }

      const mermaAdjustedCostClp =
        directUnitCostClp !== null
          ? computeMermaAdjustedCost(directUnitCostClp, mermaPct)
          : null;

      const parsedSale = parseDigitsToInt(row.newSalePriceInput);
      const newSalePriceClp =
        parsedSale !== null && parsedSale > 0 ? parsedSale : null;

      const costRef =
        mermaAdjustedCostClp !== null && mermaAdjustedCostClp > 0
          ? mermaAdjustedCostClp
          : directUnitCostClp !== null && directUnitCostClp > 0
            ? directUnitCostClp
            : product.costClp > 0
              ? product.costClp
              : null;

      const projectedProfitClp =
        newSalePriceClp !== null && costRef !== null
          ? newSalePriceClp - costRef
          : null;
      const projectedMarginPct =
        newSalePriceClp !== null &&
        projectedProfitClp !== null &&
        newSalePriceClp > 0
          ? Math.round((projectedProfitClp / newSalePriceClp) * 100)
          : null;

      const validForPurchase =
        totalPaidClp !== null &&
        totalAmount !== null &&
        totalAmount > 0 &&
        newSalePriceClp !== null &&
        directUnitCostClp !== null &&
        directUnitCostClp > 0;

      out.push({
        row,
        product,
        weighted,
        bundles,
        sizePerBundleLabel,
        totalAmount,
        totalPaidClp,
        shippingShareClp,
        directUnitCostClp,
        mermaAdjustedCostClp,
        newSalePriceClp,
        projectedProfitClp,
        projectedMarginPct,
        hasAnyPurchaseInput,
        hasPartialPurchaseInput: hasAnyPurchaseInput && !validForPurchase,
        validForPurchase,
        validForPriceOnly: newSalePriceClp !== null,
      });
    }
    return out;
  }, [rows, productById, shippingCostClp, mermaPct]);

  const purchaseReadyRows = useMemo(
    () => resolvedRows.filter((r) => r.validForPurchase),
    [resolvedRows]
  );
  const partialPurchaseRows = useMemo(
    () => resolvedRows.filter((r) => r.hasPartialPurchaseInput),
    [resolvedRows]
  );
  const priceOnlyReadyRows = useMemo(
    () => resolvedRows.filter((r) => r.validForPriceOnly),
    [resolvedRows]
  );

  const subtotalPaidClp = useMemo(
    () => resolvedRows.reduce((sum, r) => sum + (r.totalPaidClp ?? 0), 0),
    [resolvedRows]
  );
  const grandTotalClp = subtotalPaidClp + shippingCostClp;

  const canSavePurchase =
    purchaseReadyRows.length > 0 && partialPurchaseRows.length === 0;
  const canSavePricesOnly = priceOnlyReadyRows.length > 0;

  const handleQuickCreateProduce = async (event: FormEvent) => {
    event.preventDefault();
    if (creatingRef.current) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para crear una nueva verdura o fruta.'
      );
      return;
    }
    const trimmedName = newProdName.trim();
    if (trimmedName === '') {
      setCreateProdError('Escriba el nombre de la verdura o fruta.');
      return;
    }
    const initialPrice = parseDigitsToInt(newProdPrice);
    if (initialPrice === null || initialPrice <= 0) {
      setCreateProdError('Ingrese un precio de venta inicial mayor a $0.');
      return;
    }

    creatingRef.current = true;
    setIsCreatingProd(true);
    setCreateProdError(null);
    try {
      const created = await createProduct({
        name: trimmedName,
        barcode: null,
        category: newProdCategory,
        pricingMode: newProdMode,
        salePriceClp: initialPrice,
        costClp: 0,
        supplierName: DEFAULT_FERIA_SUPPLIER,
        quickAccess: true,
        active: true,
        operatorId: activeOperator.id,
      });
      onProductCreated?.(created);
      addProductRow(created);
      setNewProdName('');
      setNewProdPrice('');
      setShowCreateForm(false);
      toastSuccess(
        'Producto agregado',
        `${created.name} (${formatPriceWithUnit(created.salePriceClp, created.pricingMode)})`
      );
      await onProductsChanged();
    } catch (error) {
      setCreateProdError(
        error instanceof Error
          ? error.message
          : 'No se pudo crear el producto.'
      );
    } finally {
      creatingRef.current = false;
      setIsCreatingProd(false);
    }
  };

  const handleSavePurchaseAndPrices = async () => {
    if (submittingRef.current) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para registrar la compra de Feria y actualizar precios.'
      );
      return;
    }
    if (partialPurchaseRows.length > 0) {
      setFormError(
        `Complete los campos faltantes en: ${partialPurchaseRows
          .map((r) => r.product.name)
          .join(', ')} (o deje vacíos los bultos/pagado en filas que no compró hoy).`
      );
      return;
    }
    if (purchaseReadyRows.length === 0) {
      setFormError(
        'Complete kg/unidades por bulto, total pagado ($) y precio de venta en al menos un producto.'
      );
      return;
    }

    const items: BatchPurchaseItemPayload[] = purchaseReadyRows.map(
      (entry) => ({
        productId: entry.product.id,
        ...(entry.weighted
          ? { grams: entry.totalAmount! }
          : { quantity: entry.totalAmount! }),
        totalCostClp: entry.totalPaidClp!,
        updateProductCost: true,
        newSalePriceClp:
          entry.newSalePriceClp !== entry.product.salePriceClp
            ? entry.newSalePriceClp
            : null,
        note:
          entry.bundles > 1
            ? `${entry.bundles} bultos × ${entry.sizePerBundleLabel}`
            : null,
      })
    );

    // Also update prices for any extra rows where the owner only changed sale price (no purchase)
    const priceOnlyExtras = resolvedRows.filter(
      (entry) =>
        !entry.hasAnyPurchaseInput &&
        entry.validForPriceOnly &&
        entry.newSalePriceClp !== entry.product.salePriceClp
    );

    submittingRef.current = true;
    setIsSaving(true);
    setFormError(null);
    try {
      const response = await createBatchPurchase({
        operatorId: activeOperator.id,
        sourceType: 'feria',
        supplierName: DEFAULT_FERIA_SUPPLIER,
        documentType: 'none',
        paymentStatus: 'paid',
        paymentMethod: 'cash',
        updateProductCost: true,
        shippingCostClp,
        prorateShippingIntoCost: shippingCostClp > 0,
        note: tripNote.trim() || 'Compra de Feria',
        items,
      });
      let mergedUpdated = response.updatedProducts;
      if (priceOnlyExtras.length > 0) {
        const extraRes = await bulkUpdateProductPrices({
          operatorId: activeOperator.id,
          items: priceOnlyExtras.map((entry) => ({
            productId: entry.product.id,
            salePriceClp: entry.newSalePriceClp!,
          })),
        });
        mergedUpdated = [...mergedUpdated, ...extraRes.products];
      }
      onProductsBatchUpdated?.(mergedUpdated);
      toastSuccess(
        'Compra de Feria guardada',
        `${response.itemCount} compras · Total ${formatClp(response.grandTotalClp ?? response.totalCostClp)}${
          priceOnlyExtras.length > 0
            ? ` (+${priceOnlyExtras.length} precios actualizados)`
            : ''
        }`
      );
      setRows([]);
      setShippingInput('');
      setTripNote('');
      await onProductsChanged();
      onClose();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar la compra de Feria.'
      );
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSavePricesOnly = async () => {
    if (submittingRef.current) {
      return;
    }
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para actualizar los precios de Feria.'
      );
      return;
    }
    if (priceOnlyReadyRows.length === 0) {
      setFormError(
        'Ingrese un precio de venta válido en al menos una fila antes de actualizar.'
      );
      return;
    }

    submittingRef.current = true;
    setIsSaving(true);
    setFormError(null);
    try {
      const response = await bulkUpdateProductPrices({
        operatorId: activeOperator.id,
        items: priceOnlyReadyRows.map((entry) => ({
          productId: entry.product.id,
          salePriceClp: entry.newSalePriceClp!,
          ...(entry.directUnitCostClp !== null && entry.directUnitCostClp > 0
            ? { costClp: entry.directUnitCostClp }
            : {}),
        })),
      });
      onProductsBatchUpdated?.(response.products);
      toastSuccess(
        'Precios actualizados',
        `${response.updatedCount} ${response.updatedCount === 1 ? 'producto actualizado' : 'productos actualizados'} (sin sumar stock)`
      );
      setRows([]);
      setShippingInput('');
      setTripNote('');
      await onProductsChanged();
      onClose();
    } catch (error) {
      setFormError(
        error instanceof Error
          ? error.message
          : 'No se pudieron actualizar los precios.'
      );
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handlePrintPriceList = () => {
    document.body.classList.add('printing-feria-prices');
    window.print();
    window.setTimeout(() => {
      document.body.classList.remove('printing-feria-prices');
    }, 600);
  };

  // Tab 3: Quick scratchpad Feria calculator readout
  const calcResult = useMemo(() => {
    const bundles = Math.max(1, parseDigitsToInt(calcBundles) ?? 1);
    const totalPaid = parseDigitsToInt(calcTotalPaid) ?? 0;
    const ship = parseDigitsToInt(calcShipping) ?? 0;
    const grandTotal = totalPaid + ship;

    let totalUnitsOrGrams = 0;
    if (calcMode === 'weight_g') {
      const gPerBundle = parseWeightInputToGrams(calcSizePerBundle, 'kg') ?? 0;
      totalUnitsOrGrams = bundles * gPerBundle;
    } else {
      const uPerBundle = parseDigitsToInt(calcSizePerBundle) ?? 0;
      totalUnitsOrGrams = bundles * uPerBundle;
    }

    if (totalPaid <= 0 || totalUnitsOrGrams <= 0) {
      return null;
    }

    const directUnitCost =
      calcMode === 'weight_g'
        ? Math.round((grandTotal * 1000) / totalUnitsOrGrams)
        : Math.round(grandTotal / totalUnitsOrGrams);
    const breakEvenWithMerma = computeMermaAdjustedCost(
      directUnitCost,
      calcMermaPct
    );
    const suggestedPrice = roundChileanPrice(
      breakEvenWithMerma * (1 + calcMarginPct / 100)
    );
    const profitPerUnit = suggestedPrice - breakEvenWithMerma;
    const sellableQty =
      calcMode === 'weight_g'
        ? (totalUnitsOrGrams / 1000) * (1 - calcMermaPct / 100)
        : totalUnitsOrGrams * (1 - calcMermaPct / 100);
    const estimatedRevenue = Math.round(sellableQty * suggestedPrice);
    const estimatedTotalProfit = estimatedRevenue - grandTotal;

    return {
      grandTotal,
      totalLabel:
        calcMode === 'weight_g'
          ? `${formatGramsAsKgInput(totalUnitsOrGrams)} kg`
          : `${totalUnitsOrGrams} unid.`,
      directUnitCost,
      breakEvenWithMerma,
      suggestedPrice,
      profitPerUnit,
      estimatedRevenue,
      estimatedTotalProfit,
    };
  }, [
    calcMode,
    calcBundles,
    calcSizePerBundle,
    calcTotalPaid,
    calcShipping,
    calcMermaPct,
    calcMarginPct,
  ]);

  const todayDisplayDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('es-CL', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
        timeZone: storeConfig.store.timeZone || 'America/Santiago',
      }).format(new Date());
    } catch {
      return '';
    }
  }, [storeConfig.store.timeZone]);

  if (!open) {
    return null;
  }

  return (
    <div
      className="modal-backdrop feria-modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSaving && !isCreatingProd) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide feria-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="feria-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header no-print">
          <div className="calculator-panel-title-left">
            <span className="scale-bridge-icon-badge" aria-hidden="true">
              <ScaleIcon size={20} />
            </span>
            <div>
              <h2 id="feria-modal-title" className="modal-title">
                Feria · Costos y precios de Verdulería
              </h2>
              <p className="panel-subtitle">
                Fije los precios del día tras ir a la Feria para que sus
                métricas y cualquier trabajador tengan siempre el valor exacto.
              </p>
            </div>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
            disabled={isSaving || isCreatingProd}
          >
            <CloseIcon size={16} />
            <span>Cerrar</span>
          </button>
        </div>

        <div
          className="inventory-subtabs feria-modal-tabs no-print"
          role="tablist"
          aria-label="Herramientas de Feria"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'receive'}
            className={`subtab-btn ${tab === 'receive' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('receive');
              setFormError(null);
            }}
          >
            Llegué de la Feria
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'pricelist'}
            className={`subtab-btn ${tab === 'pricelist' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('pricelist');
              setFormError(null);
            }}
          >
            Lista de precios hoy (A4)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'calculator'}
            className={`subtab-btn ${tab === 'calculator' ? 'subtab-btn--active' : ''}`}
            onClick={() => {
              setTab('calculator');
              setFormError(null);
            }}
          >
            Calculadora rápida
          </button>
        </div>

        {tab === 'receive' ? (
          <div className="feria-modal-body no-print">
            {!activeOperator && (
              <OperatorGateBanner
                message="Ingrese su PIN para registrar compras de Feria o cambiar precios."
                onRequestPin={() =>
                  onRequestOperatorPin(
                    'Active su PIN de operador para guardar costos y precios de Feria.'
                  )
                }
              />
            )}

            {formError && (
              <div className="alert alert--error" role="alert">
                {formError}
              </div>
            )}

            {/* Global trip controls: flete + merma cushion + note */}
            <div className="feria-trip-bar">
              <div className="field">
                <label htmlFor="feria-shipping-input" className="field-label">
                  Flete / bencina / pasaje ($, opcional)
                </label>
                <input
                  id="feria-shipping-input"
                  type="text"
                  inputMode="numeric"
                  maxLength={8}
                  className="input input--compact input--numeric"
                  value={shippingInput}
                  onChange={(event) =>
                    setShippingInput(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 8)
                    )
                  }
                  placeholder="Ej: 4000"
                  disabled={isSaving}
                />
              </div>

              <div className="field">
                <span className="field-label">
                  Colchón de merma (para sugerir venta)
                </span>
                <div className="preset-row">
                  {MERMA_CUSHION_OPTIONS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`chip-btn chip-btn--sm tabular-nums ${
                        mermaPct === pct ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setMermaPct(pct)}
                      disabled={isSaving}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="feria-trip-note" className="field-label">
                  Nota (opcional)
                </label>
                <input
                  id="feria-trip-note"
                  type="text"
                  className="input input--compact"
                  maxLength={120}
                  value={tripNote}
                  onChange={(event) => setTripNote(event.target.value)}
                  placeholder="Ej: Lo Valledor martes"
                  disabled={isSaving}
                />
              </div>
            </div>

            {/* Product picker + 1-click Load All + inline quick-create seasonal produce */}
            <div className="feria-picker-section">
              <div className="feria-picker-header">
                <input
                  type="search"
                  className="input input--compact"
                  style={{ flex: '1 1 200px' }}
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Buscar verdura o fruta…"
                  disabled={isSaving}
                />
                {produceOnlyProducts.length > 0 && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={handleLoadAllProduce}
                    disabled={isSaving}
                  >
                    Cargar toda mi verdulería ({produceOnlyProducts.length})
                  </button>
                )}
                <label className="checkbox-row checkbox-row--inline">
                  <input
                    type="checkbox"
                    checked={showAllProducts}
                    onChange={(event) =>
                      setShowAllProducts(event.target.checked)
                    }
                    disabled={isSaving}
                  />
                  <span>Todo el catálogo</span>
                </label>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => setShowCreateForm((prev) => !prev)}
                  disabled={isSaving}
                >
                  <PlusIcon size={14} />
                  <span>
                    {showCreateForm
                      ? 'Cerrar nueva verdura'
                      : 'Nueva verdura / fruta'}
                  </span>
                </button>
              </div>

              {showCreateForm && (
                <form
                  className="feria-quick-create-card"
                  onSubmit={(event) => void handleQuickCreateProduce(event)}
                >
                  <div className="feria-starters-row">
                    <span className="field-hint" style={{ fontWeight: 700 }}>
                      Atajos rápidos:
                    </span>
                    {CHILEAN_PRODUCE_STARTERS.map((starter) => (
                      <button
                        key={starter.label}
                        type="button"
                        className="chip-btn chip-btn--sm"
                        onClick={() => {
                          setNewProdName(starter.name);
                          setNewProdCategory(starter.category);
                          setNewProdMode(starter.pricingMode);
                          setCreateProdError(null);
                        }}
                        disabled={isCreatingProd}
                      >
                        {starter.label}
                      </button>
                    ))}
                  </div>
                  <div className="form-grid-4">
                    <div className="field">
                      <label htmlFor="feria-new-name" className="field-label">
                        Nombre
                      </label>
                      <input
                        id="feria-new-name"
                        type="text"
                        className="input input--compact"
                        value={newProdName}
                        onChange={(e) => setNewProdName(e.target.value)}
                        placeholder="Ej: Paltas Hass"
                        maxLength={120}
                        disabled={isCreatingProd}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="feria-new-cat" className="field-label">
                        Categoría
                      </label>
                      <select
                        id="feria-new-cat"
                        className="input input--compact"
                        value={newProdCategory}
                        onChange={(e) =>
                          setNewProdCategory(
                            e.target.value as 'verduras' | 'frutas'
                          )
                        }
                        disabled={isCreatingProd}
                      >
                        <option value="verduras">Verduras</option>
                        <option value="frutas">Frutas</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="feria-new-mode" className="field-label">
                        Se vende
                      </label>
                      <select
                        id="feria-new-mode"
                        className="input input--compact"
                        value={newProdMode}
                        onChange={(e) =>
                          setNewProdMode(
                            e.target.value as SelectablePricingMode
                          )
                        }
                        disabled={isCreatingProd}
                      >
                        <option value="weight_g">Por kilo (kg)</option>
                        <option value="unit">Por unidad (c/u)</option>
                        <option value="bundle">Por atado</option>
                      </select>
                    </div>
                    <div className="field">
                      <label htmlFor="feria-new-price" className="field-label">
                        Precio inicial ($)
                      </label>
                      <input
                        id="feria-new-price"
                        type="text"
                        inputMode="numeric"
                        maxLength={8}
                        className="input input--compact input--numeric"
                        value={newProdPrice}
                        onChange={(e) =>
                          setNewProdPrice(
                            e.target.value.replace(/[^\d]/g, '').slice(0, 8)
                          )
                        }
                        placeholder="Ej: 3500"
                        disabled={isCreatingProd}
                      />
                    </div>
                  </div>
                  {createProdError && (
                    <span className="inline-error" role="alert">
                      {createProdError}
                    </span>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      className="btn btn--primary btn--sm"
                      disabled={isCreatingProd}
                    >
                      {isCreatingProd
                        ? 'Creando…'
                        : 'Crear y agregar a la lista'}
                    </button>
                  </div>
                </form>
              )}

              <div className="feria-picker-chips">
                {selectableProducts.length === 0 ? (
                  <span className="field-hint">
                    {showAllProducts
                      ? 'Sin productos que coincidan.'
                      : 'No hay verduras o frutas cargadas aún. Use «Nueva verdura / fruta» arriba.'}
                  </span>
                ) : (
                  selectableProducts.slice(0, 28).map((product) => {
                    const alreadyAdded = rows.some(
                      (r) => r.productId === product.id
                    );
                    const weighted = isWeightedMode(product.pricingMode);
                    const fresh = formatPriceFreshness(product.updatedAt);
                    return (
                      <button
                        key={product.id}
                        type="button"
                        className={`chip-btn chip-btn--sm tabular-nums ${
                          alreadyAdded ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => addProductRow(product)}
                        disabled={isSaving || alreadyAdded}
                      >
                        <span>{alreadyAdded ? '✓' : '+'}</span>
                        <span>{product.name}</span>
                        <span style={{ opacity: 0.72 }}>
                          ({weighted ? 'kg' : PRICING_UNIT_SHORT[product.pricingMode]})
                        </span>
                        {fresh.label && (
                          <span
                            className={`scale-fresh-pill ${
                              fresh.isToday
                                ? 'scale-fresh-pill--today'
                                : fresh.isStale
                                  ? 'scale-fresh-pill--stale'
                                  : ''
                            }`}
                          >
                            {fresh.label}
                          </span>
                        )}
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Active Feria draft rows */}
            <div className="feria-rows-list">
              {resolvedRows.length === 0 ? (
                <div className="empty-inline">
                  Toque <strong>Cargar toda mi verdulería</strong> o elija arriba
                  las verduras o frutas que trajo de la Feria para calcular
                  costos reales y fijar precios.
                </div>
              ) : (
                resolvedRows.map((entry) => {
                  const { row, product, weighted } = entry;
                  const unitLabel = PRICING_UNIT_SHORT[product.pricingMode];
                  const sizePresets = weighted
                    ? FERIA_KG_PRESETS
                    : FERIA_UNIT_PRESETS;
                  const fresh = formatPriceFreshness(product.updatedAt);
                  const suggestBase =
                    entry.mermaAdjustedCostClp && entry.mermaAdjustedCostClp > 0
                      ? entry.mermaAdjustedCostClp
                      : entry.directUnitCostClp && entry.directUnitCostClp > 0
                        ? entry.directUnitCostClp
                        : null;

                  return (
                    <div
                      key={row.rowId}
                      className={`feria-row-card ${
                        entry.hasPartialPurchaseInput
                          ? 'feria-row-card--partial'
                          : ''
                      }`}
                    >
                      <div className="feria-row-top">
                        <div>
                          <div className="cell-badges">
                            <strong>{product.name}</strong>
                            <span
                              className={`pill pill--xs ${
                                weighted ? 'pill--neutral' : 'pill--info'
                              }`}
                            >
                              {weighted
                                ? 'Por kilo'
                                : product.pricingMode === 'bundle'
                                  ? 'Por atado'
                                  : 'Por unidad'}
                            </span>
                            {fresh.label && (
                              <span
                                className={`scale-fresh-pill ${
                                  fresh.isToday
                                    ? 'scale-fresh-pill--today'
                                    : fresh.isStale
                                      ? 'scale-fresh-pill--stale'
                                      : ''
                                }`}
                              >
                                Precio: {fresh.label}
                              </span>
                            )}
                            {entry.shippingShareClp > 0 && (
                              <span className="pill pill--info pill--xs tabular-nums">
                                Flete +{formatClp(entry.shippingShareClp)}
                              </span>
                            )}
                          </div>
                          <span className="cell-subtext tabular-nums">
                            Stock:{' '}
                            {formatStockAmount(
                              product.stockAmount,
                              product.pricingMode
                            )}{' '}
                            · Costo actual:{' '}
                            {formatPriceWithUnit(
                              product.costClp,
                              product.pricingMode
                            )}{' '}
                            · Venta actual:{' '}
                            {formatPriceWithUnit(
                              product.salePriceClp,
                              product.pricingMode
                            )}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="cart-remove-btn"
                          onClick={() => removeRow(row.rowId)}
                          disabled={isSaving}
                          aria-label={`Quitar ${product.name}`}
                        >
                          <CloseIcon size={15} />
                        </button>
                      </div>

                      <div className="feria-row-inputs">
                        <div className="field">
                          <label
                            htmlFor={`feria-bundles-${row.rowId}`}
                            className="field-label"
                          >
                            Bultos / cajas
                          </label>
                          <input
                            id={`feria-bundles-${row.rowId}`}
                            type="text"
                            inputMode="numeric"
                            maxLength={4}
                            className="input input--compact input--numeric"
                            value={row.bundlesInput}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                bundlesInput: e.target.value
                                  .replace(/[^\d]/g, '')
                                  .slice(0, 4),
                              }))
                            }
                            placeholder="1"
                            disabled={isSaving}
                          />
                        </div>

                        <div className="field">
                          <label
                            htmlFor={`feria-size-${row.rowId}`}
                            className="field-label"
                          >
                            {weighted
                              ? 'Kg por bulto'
                              : product.pricingMode === 'bundle'
                                ? 'Atados por bulto'
                                : 'Unid. por bulto'}
                          </label>
                          <input
                            id={`feria-size-${row.rowId}`}
                            type="text"
                            inputMode={weighted ? 'decimal' : 'numeric'}
                            maxLength={7}
                            className="input input--compact input--numeric"
                            value={row.sizePerBundleInput}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                sizePerBundleInput: weighted
                                  ? e.target.value
                                      .replace(/[^\d.,]/g, '')
                                      .slice(0, 7)
                                  : e.target.value
                                      .replace(/[^\d]/g, '')
                                      .slice(0, 6),
                              }))
                            }
                            placeholder={weighted ? 'Ej: 18' : 'Ej: 24'}
                            disabled={isSaving}
                          />
                          <div className="preset-row" style={{ marginTop: 4 }}>
                            {sizePresets.map((val) => (
                              <button
                                key={val}
                                type="button"
                                className={`chip-btn chip-btn--sm tabular-nums ${
                                  row.sizePerBundleInput === String(val)
                                    ? 'chip-btn--active'
                                    : ''
                                }`}
                                onClick={() =>
                                  updateRow(row.rowId, (prev) => ({
                                    ...prev,
                                    sizePerBundleInput: String(val),
                                  }))
                                }
                                disabled={isSaving}
                              >
                                {weighted ? `${val}kg` : `×${val}`}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="field">
                          <label
                            htmlFor={`feria-paid-${row.rowId}`}
                            className="field-label"
                          >
                            Total pagado ($)
                          </label>
                          <input
                            id={`feria-paid-${row.rowId}`}
                            type="text"
                            inputMode="numeric"
                            maxLength={9}
                            className="input input--compact input--numeric"
                            value={row.totalPaidInput}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                totalPaidInput: e.target.value
                                  .replace(/[^\d]/g, '')
                                  .slice(0, 9),
                              }))
                            }
                            placeholder="Ej: 16000"
                            disabled={isSaving}
                          />
                        </div>

                        <div className="field">
                          <label
                            htmlFor={`feria-sale-${row.rowId}`}
                            className="field-label"
                          >
                            Nuevo precio venta ($/{unitLabel})
                          </label>
                          <input
                            id={`feria-sale-${row.rowId}`}
                            type="text"
                            inputMode="numeric"
                            maxLength={9}
                            className="input input--compact input--numeric"
                            value={row.newSalePriceInput}
                            onChange={(e) =>
                              updateRow(row.rowId, (prev) => ({
                                ...prev,
                                newSalePriceInput: e.target.value
                                  .replace(/[^\d]/g, '')
                                  .slice(0, 9),
                              }))
                            }
                            placeholder={String(product.salePriceClp)}
                            disabled={isSaving}
                          />
                        </div>
                      </div>

                      <div className="feria-row-footer tabular-nums">
                        <div className="feria-row-metrics">
                          <span>
                            Ingresa:{' '}
                            <strong>
                              {entry.totalAmount !== null
                                ? `+${formatStockAmount(entry.totalAmount, product.pricingMode)}`
                                : '—'}
                            </strong>
                          </span>
                          <span>
                            Costo real:{' '}
                            <strong>
                              {entry.directUnitCostClp !== null
                                ? `${formatClp(entry.directUnitCostClp)}/${unitLabel}`
                                : '—'}
                            </strong>
                          </span>
                          {mermaPct > 0 && entry.mermaAdjustedCostClp !== null && (
                            <span>
                              Ref. c/merma {mermaPct}%:{' '}
                              <strong>
                                {formatClp(entry.mermaAdjustedCostClp)}/
                                {unitLabel}
                              </strong>
                            </span>
                          )}
                          {entry.projectedProfitClp !== null &&
                            entry.projectedMarginPct !== null && (
                              <span
                                className={`pill pill--xs ${
                                  entry.projectedProfitClp <= 0
                                    ? 'pill--danger'
                                    : entry.projectedMarginPct < 15
                                      ? 'pill--warning'
                                      : 'pill--success'
                                }`}
                              >
                                Margen: {formatSignedClp(entry.projectedProfitClp)}{' '}
                                ({entry.projectedMarginPct}%)
                              </span>
                            )}
                        </div>

                        {suggestBase !== null && (
                          <div className="preset-row">
                            {MARGIN_SUGGEST_PCTS.map((pct) => {
                              const suggested = roundChileanPrice(
                                suggestBase * (1 + pct / 100)
                              );
                              return (
                                <button
                                  key={pct}
                                  type="button"
                                  className="chip-btn chip-btn--sm tabular-nums"
                                  onClick={() =>
                                    updateRow(row.rowId, (prev) => ({
                                      ...prev,
                                      newSalePriceInput: String(suggested),
                                    }))
                                  }
                                  disabled={isSaving}
                                >
                                  +{pct}% ({formatClp(suggested)})
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="feria-modal-footer">
              <div className="feria-total-summary tabular-nums">
                <span>
                  Mercadería: <strong>{formatClp(subtotalPaidClp)}</strong>
                </span>
                {shippingCostClp > 0 && (
                  <span>
                    Flete: <strong>{formatClp(shippingCostClp)}</strong>
                  </span>
                )}
                <span className="feria-grand-total">
                  Total Feria: <strong>{formatClp(grandTotalClp)}</strong>
                </span>
              </div>

              <div className="feria-footer-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => void handleSavePricesOnly()}
                  disabled={isSaving || !canSavePricesOnly}
                  title="Actualiza el precio y costo referencial sin sumar stock"
                >
                  Solo actualizar precios ({priceOnlyReadyRows.length})
                </button>
                <button
                  type="button"
                  className="btn btn--success"
                  onClick={() => void handleSavePurchaseAndPrices()}
                  disabled={isSaving || !canSavePurchase}
                >
                  {isSaving
                    ? 'Guardando…'
                    : `Guardar compra (${purchaseReadyRows.length}) y precios`}
                </button>
              </div>
            </div>
          </div>
        ) : tab === 'pricelist' ? (
          /* TAB 2: PRINTABLE A4 DAILY PRODUCE PRICE SHEET (NO COSTS/MARGINS — SAFE FOR WORKERS & CUSTOMERS) */
          <div className="feria-pricelist-tab">
            <div className="feria-a4-sheet">
              <div className="feria-a4-header">
                <span className="bread-a4-store">{storeConfig.store.name}</span>
                <h3 className="feria-a4-title">
                  PRECIOS DE VERDULERÍA Y FRUTERÍA
                </h3>
                {todayDisplayDate && (
                  <p className="feria-a4-date">
                    Actualizado al {todayDisplayDate}
                  </p>
                )}
              </div>

              {produceOnlyProducts.length === 0 ? (
                <p className="empty-inline">
                  Aún no hay verduras o frutas activas en el catálogo.
                </p>
              ) : (
                <>
                  {weightedProduceList.length > 0 && (
                    <div className="feria-a4-section">
                      <h4 className="feria-a4-section-title">
                        Por kilo ($/kg — para marcar en balanza física)
                      </h4>
                      <div className="feria-a4-grid">
                        {weightedProduceList.map((prod) => {
                          const fresh = formatPriceFreshness(prod.updatedAt);
                          return (
                            <div key={prod.id} className="feria-a4-card">
                              <div className="feria-a4-card-top">
                                <span className="feria-a4-name">
                                  {prod.name}
                                </span>
                                {fresh.label && (
                                  <span
                                    className={`scale-fresh-pill no-print ${
                                      fresh.isToday
                                        ? 'scale-fresh-pill--today'
                                        : fresh.isStale
                                          ? 'scale-fresh-pill--stale'
                                          : ''
                                    }`}
                                  >
                                    {fresh.label}
                                  </span>
                                )}
                              </div>
                              <strong className="feria-a4-price tabular-nums">
                                {formatClp(prod.salePriceClp)}
                                <span> / kg</span>
                              </strong>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {unitProduceList.length > 0 && (
                    <div className="feria-a4-section">
                      <h4 className="feria-a4-section-title">
                        Por unidad y atado
                      </h4>
                      <div className="feria-a4-grid">
                        {unitProduceList.map((prod) => {
                          const fresh = formatPriceFreshness(prod.updatedAt);
                          return (
                            <div key={prod.id} className="feria-a4-card">
                              <div className="feria-a4-card-top">
                                <span className="feria-a4-name">
                                  {prod.name}
                                </span>
                                {fresh.label && (
                                  <span
                                    className={`scale-fresh-pill no-print ${
                                      fresh.isToday
                                        ? 'scale-fresh-pill--today'
                                        : fresh.isStale
                                          ? 'scale-fresh-pill--stale'
                                          : ''
                                    }`}
                                  >
                                    {fresh.label}
                                  </span>
                                )}
                              </div>
                              <strong className="feria-a4-price tabular-nums">
                                {formatClp(prod.salePriceClp)}
                                <span>
                                  {' '}
                                  / {PRICING_UNIT_SHORT[prod.pricingMode]}
                                </span>
                              </strong>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="feria-modal-footer no-print">
              <span className="field-hint">
                Esta hoja muestra solo precios de venta (sin costos ni
                márgenes), ideal para dejar junto a la balanza física.
              </span>
              <button
                type="button"
                className="btn btn--primary"
                onClick={handlePrintPriceList}
                disabled={produceOnlyProducts.length === 0}
              >
                Imprimir lista de precios (A4)
              </button>
            </div>
          </div>
        ) : (
          /* TAB 3: QUICK NO-PIN FERIA CALCULATOR */
          <div className="feria-calc-body no-print">
            <div
              className="segmented-control"
              role="tablist"
              aria-label="Tipo de compra en Feria"
            >
              <button
                type="button"
                role="tab"
                aria-selected={calcMode === 'weight_g'}
                className={`segmented-btn ${
                  calcMode === 'weight_g' ? 'segmented-btn--active' : ''
                }`}
                onClick={() => {
                  setCalcMode('weight_g');
                  setCalcSizePerBundle('18');
                }}
              >
                Por kilo (caja / saco / malla)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={calcMode === 'unit'}
                className={`segmented-btn ${
                  calcMode === 'unit' ? 'segmented-btn--active' : ''
                }`}
                onClick={() => {
                  setCalcMode('unit');
                  setCalcSizePerBundle('24');
                }}
              >
                Por unidad / atado
              </button>
            </div>

            <div className="feria-trip-bar">
              <div className="field">
                <label htmlFor="fcalc-bundles" className="field-label">
                  Bultos / cajas
                </label>
                <input
                  id="fcalc-bundles"
                  type="text"
                  inputMode="numeric"
                  className="input input--lg input--numeric"
                  value={calcBundles}
                  onChange={(e) =>
                    setCalcBundles(
                      e.target.value.replace(/[^\d]/g, '').slice(0, 4)
                    )
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="fcalc-size" className="field-label">
                  {calcMode === 'weight_g'
                    ? 'Kg por bulto'
                    : 'Unidades / atados por bulto'}
                </label>
                <input
                  id="fcalc-size"
                  type="text"
                  inputMode={calcMode === 'weight_g' ? 'decimal' : 'numeric'}
                  className="input input--lg input--numeric"
                  value={calcSizePerBundle}
                  onChange={(e) =>
                    setCalcSizePerBundle(
                      calcMode === 'weight_g'
                        ? e.target.value.replace(/[^\d.,]/g, '').slice(0, 7)
                        : e.target.value.replace(/[^\d]/g, '').slice(0, 6)
                    )
                  }
                />
                <div className="preset-row">
                  {(calcMode === 'weight_g'
                    ? FERIA_KG_PRESETS
                    : FERIA_UNIT_PRESETS
                  ).map((val) => (
                    <button
                      key={val}
                      type="button"
                      className={`chip-btn chip-btn--sm tabular-nums ${
                        calcSizePerBundle === String(val)
                          ? 'chip-btn--active'
                          : ''
                      }`}
                      onClick={() => setCalcSizePerBundle(String(val))}
                    >
                      {calcMode === 'weight_g' ? `${val} kg` : `×${val}`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <label htmlFor="fcalc-paid" className="field-label">
                  Total pagado ($)
                </label>
                <input
                  id="fcalc-paid"
                  type="text"
                  inputMode="numeric"
                  className="input input--lg input--numeric"
                  value={calcTotalPaid}
                  onChange={(e) =>
                    setCalcTotalPaid(
                      e.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  placeholder="Ej: 16000"
                />
              </div>

              <div className="field">
                <label htmlFor="fcalc-ship" className="field-label">
                  Flete / pasaje ($, opc.)
                </label>
                <input
                  id="fcalc-ship"
                  type="text"
                  inputMode="numeric"
                  className="input input--lg input--numeric"
                  value={calcShipping}
                  onChange={(e) =>
                    setCalcShipping(
                      e.target.value.replace(/[^\d]/g, '').slice(0, 8)
                    )
                  }
                  placeholder="Ej: 0"
                />
              </div>
            </div>

            <div className="form-grid-2">
              <div className="field">
                <span className="field-label">Merma esperada</span>
                <div className="preset-row">
                  {MERMA_CUSHION_OPTIONS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`chip-btn chip-btn--sm tabular-nums ${
                        calcMermaPct === pct ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setCalcMermaPct(pct)}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
              </div>

              <div className="field">
                <span className="field-label">Margen deseado</span>
                <div className="preset-row">
                  {CALC_MARGIN_PCTS.map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className={`chip-btn chip-btn--sm tabular-nums ${
                        calcMarginPct === pct ? 'chip-btn--active' : ''
                      }`}
                      onClick={() => setCalcMarginPct(pct)}
                    >
                      +{pct}%
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {calcResult ? (
              <div className="feria-calc-readout tabular-nums">
                <div className="feria-calc-hero">
                  <span className="scale-instrument-label">
                    Precio de venta sugerido (
                    {calcMode === 'weight_g' ? 'kg' : 'c/u'})
                  </span>
                  <strong className="scale-instrument-value">
                    {formatClp(calcResult.suggestedPrice)}
                  </strong>
                  <span className="feria-calc-sub">
                    Total comprado: {calcResult.totalLabel} · Inversión:{' '}
                    {formatClp(calcResult.grandTotal)}
                  </span>
                </div>

                <div className="feria-calc-stats">
                  <div className="feria-calc-stat">
                    <span>Costo real directo</span>
                    <strong>
                      {formatClp(calcResult.directUnitCost)}/
                      {calcMode === 'weight_g' ? 'kg' : 'c/u'}
                    </strong>
                  </div>
                  <div className="feria-calc-stat">
                    <span>Equilibrio c/merma {calcMermaPct}%</span>
                    <strong>
                      {formatClp(calcResult.breakEvenWithMerma)}/
                      {calcMode === 'weight_g' ? 'kg' : 'c/u'}
                    </strong>
                  </div>
                  <div className="feria-calc-stat">
                    <span>
                      Ganancia por {calcMode === 'weight_g' ? 'kilo' : 'unidad'}
                    </span>
                    <strong className="text-success-strong">
                      +{formatClp(calcResult.profitPerUnit)}
                    </strong>
                  </div>
                  <div className="feria-calc-stat">
                    <span>Ganancia total bulto</span>
                    <strong className="text-success-strong">
                      {formatSignedClp(calcResult.estimatedTotalProfit)}
                    </strong>
                  </div>
                </div>
              </div>
            ) : (
              <p className="empty-inline">
                Ingrese los kg o unidades por bulto y el total pagado para ver
                el costo real y el precio sugerido.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
