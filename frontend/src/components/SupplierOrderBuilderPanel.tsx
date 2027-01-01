import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  createSupplierOrder,
  deleteSupplierOrder,
  fetchSupplierOrders,
  fetchSupplierOrderSuggestions,
  patchSupplierOrderStatus,
  updateSupplierOrder,
} from '../api/supplierOrders';
import { isAbortError } from '../api/client';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  Operator,
  Product,
  ReturnableBottleType,
  SupplierOrder,
  SupplierOrderChannel,
  SupplierOrderItemPayload,
  SupplierOrderStatus,
  SupplierOrderSuggestionsResponse,
} from '../types/domain';
import {
  formatChileShortDateTime,
  formatClp,
  formatStockAmount,
  isWeightedMode,
  normalizeSupplierKey,
  parseDigitsToInt,
  SUPPLIER_BONUS_PRESETS,
} from '../utils/format';
import type { BatchInitialDraftItem } from './BatchPurchasePanel';
import { ConfirmModal } from './ConfirmModal';
import { EmptyState } from './EmptyState';
import { CopyIcon, PlusIcon, ReceiptIcon, TrashIcon } from './Icons';
import {
  SUPPLIER_CHANNEL_LABELS,
} from './SupplierFormModal';
import {
  buildBarcodeLookupMap,
  findProductByBarcode,
} from '../utils/barcode';
import { playScannerTone } from '../utils/scannerAudio';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
import { useToast } from './ToastContext';

interface SupplierOrderBuilderPanelProps {
  activeProducts: Product[];
  activeOperator: Operator | null;
  isActive?: boolean;
  initialSupplierName?: string | null;
  initialProductIds?: number[] | null;
  draftSignalId?: number | null;
  onConsumeDraftSignal?: () => void;
  onRequestOperatorPin: (reason?: string) => void;
  onReceiveOrderIntoInvoice: (
    order: SupplierOrder,
    items: BatchInitialDraftItem[]
  ) => void;
  onOrdersChanged?: () => void;
}

interface OrderDraftLine {
  rowId: number;
  productId: number;
  productName: string;
  pricingMode: Product['pricingMode'];
  currentStock: number;
  inTransitAmount: number;
  avgDailySales: number;
  packsInput: string;
  bonusPacksInput: string;
  unitsPerPackInput: string;
  kgInput: string;
  unitCostClp: number;
  note: string;
  returnableTypeId: number | null;
}

const ORDER_STATUS_META: Record<
  SupplierOrderStatus,
  { label: string; pillClass: string }
> = {
  draft: { label: 'Borrador', pillClass: 'pill--neutral' },
  sent: { label: 'En camino', pillClass: 'pill--warning' },
  received: { label: 'Recibido', pillClass: 'pill--success' },
  cancelled: { label: 'Cancelado', pillClass: 'pill--muted' },
};

function getNextDateForWeekdays(weekdays: readonly string[]): string {
  if (!weekdays || weekdays.length === 0) return '';
  const map: Record<string, number> = {
    sun: 0,
    mon: 1,
    tue: 2,
    wed: 3,
    thu: 4,
    fri: 5,
    sat: 6,
  };
  const targetDays = new Set(weekdays.map((d) => map[d]).filter((n) => n !== undefined));
  if (targetDays.size === 0) return '';
  const now = new Date();
  for (let i = 1; i <= 7; i += 1) {
    const candidate = new Date(
      Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + i)
    );
    if (targetDays.has(candidate.getUTCDay())) {
      return `${String(candidate.getUTCFullYear()).padStart(4, '0')}-${String(
        candidate.getUTCMonth() + 1
      ).padStart(2, '0')}-${String(candidate.getUTCDate()).padStart(2, '0')}`;
    }
  }
  return '';
}

export function SupplierOrderBuilderPanel({
  activeProducts,
  activeOperator,
  isActive = true,
  initialSupplierName = null,
  initialProductIds = null,
  draftSignalId = null,
  onConsumeDraftSignal,
  onRequestOperatorPin,
  onReceiveOrderIntoInvoice,
  onOrdersChanged,
}: SupplierOrderBuilderPanelProps) {
  const { config: storeConfig } = useAppConfig();
  const { toastSuccess, toastWarning, toastError } = useToast();

  const suppliers = storeConfig.suppliers ?? [];
  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of activeProducts) map.set(p.id, p);
    return map;
  }, [activeProducts]);

  const barcodeMap = useMemo(
    () => buildBarcodeLookupMap(activeProducts),
    [activeProducts]
  );

  const returnableMap = useMemo(() => {
    const map = new Map<number, ReturnableBottleType>();
    for (const rt of storeConfig.returnableTypes) map.set(rt.id, rt);
    return map;
  }, [storeConfig.returnableTypes]);

  const [selectedSupplier, setSelectedSupplier] = useState<string>('');
  const [targetDays, setTargetDays] = useState<0 | 7 | 14>(7);
  const [editingOrderId, setEditingOrderId] = useState<number | null>(null);
  const [orderChannel, setOrderChannel] =
    useState<SupplierOrderChannel>('whatsapp');
  const [expectedDate, setExpectedDate] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [draftLines, setDraftLines] = useState<OrderDraftLine[]>([]);
  const [extraProductId, setExtraProductId] = useState('');

  const [suggestions, setSuggestions] =
    useState<SupplierOrderSuggestionsResponse | null>(null);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);

  const [orders, setOrders] = useState<SupplierOrder[]>([]);
  const [orderStatusFilter, setOrderStatusFilter] = useState<
    SupplierOrderStatus | ''
  >('');
  const [isLoadingOrders, setIsLoadingOrders] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [busyOrderId, setBusyOrderId] = useState<number | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<SupplierOrder | null>(
    null
  );
  const [scanSupplierNotice, setScanSupplierNotice] = useState<{
    product: Product;
    code: string;
  } | null>(null);

  const rowSeqRef = useRef(1);
  const lastSignalRef = useRef<number | null>(null);
  const savingRef = useRef(false);
  const ordersCtrlRef = useRef<AbortController | null>(null);
  const sugCtrlRef = useRef<AbortController | null>(null);

  const activeSupplierProfile = useMemo(() => {
    const key = normalizeSupplierKey(selectedSupplier);
    if (!key) return null;
    return (
      suppliers.find((s) => normalizeSupplierKey(s.name) === key) ?? null
    );
  }, [suppliers, selectedSupplier]);

  const loadOrders = useCallback(async () => {
    ordersCtrlRef.current?.abort();
    const controller = new AbortController();
    ordersCtrlRef.current = controller;
    setIsLoadingOrders(true);
    try {
      const list = await fetchSupplierOrders({
        status: orderStatusFilter,
        limit: 40,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setOrders(list);
      }
    } catch (error) {
      if (!controller.signal.aborted && !isAbortError(error)) {
        toastError(
          'Error al cargar pedidos',
          error instanceof Error ? error.message : 'Intente nuevamente.'
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingOrders(false);
      }
    }
  }, [orderStatusFilter, toastError]);

  useEffect(() => {
    void loadOrders();
    return () => ordersCtrlRef.current?.abort();
  }, [loadOrders]);

  const loadSuggestionsFor = useCallback(
    async (supplierName: string, days: 0 | 7 | 14, autoPopulateIds?: number[]) => {
      if (!supplierName.trim()) {
        setSuggestions(null);
        return;
      }
      sugCtrlRef.current?.abort();
      const controller = new AbortController();
      sugCtrlRef.current = controller;
      setIsLoadingSuggestions(true);
      try {
        const res = await fetchSupplierOrderSuggestions({
          supplier: supplierName.trim(),
          targetDays: days,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setSuggestions(res);
        if (res.supplier) {
          setOrderChannel(res.supplier.orderChannel);
          const nextDel = getNextDateForWeekdays(res.supplier.deliveryDays);
          if (nextDel) {
            setExpectedDate((prev) => prev || nextDel);
          }
        }
        if (autoPopulateIds && autoPopulateIds.length > 0) {
          const idSet = new Set(autoPopulateIds);
          const picked = res.items.filter((it) => idSet.has(it.productId));
          const nextLines: OrderDraftLine[] = picked.map((it) => {
            const weighted = isWeightedMode(it.pricingMode);
            const unitsPerPack = it.defaultPackSize && it.defaultPackSize > 1 ? it.defaultPackSize : 1;
            return {
              rowId: rowSeqRef.current++,
              productId: it.productId,
              productName: it.productName,
              pricingMode: it.pricingMode,
              currentStock: it.currentStock,
              inTransitAmount: it.inTransitAmount,
              avgDailySales: it.avgDailySales,
              packsInput: weighted ? '1' : String(it.suggestedPacks ?? 1),
              bonusPacksInput: '0',
              unitsPerPackInput: weighted ? '1' : String(unitsPerPack),
              kgInput: weighted
                ? String((it.suggestedGrams ?? 1000) / 1000).replace('.', ',')
                : '',
              unitCostClp: it.costClp,
              note: '',
              returnableTypeId: it.returnableTypeId,
            };
          });
          setDraftLines(nextLines);
        }
      } catch (error) {
        if (!controller.signal.aborted && !isAbortError(error)) {
          toastWarning(
            'Sin sugerencias disponibles',
            error instanceof Error ? error.message : 'Intente nuevamente.'
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingSuggestions(false);
        }
      }
    },
    [toastWarning]
  );

  useEffect(() => {
    if (!draftSignalId || lastSignalRef.current === draftSignalId) {
      return;
    }
    lastSignalRef.current = draftSignalId;
    const nextSup = initialSupplierName?.trim() ?? '';
    setEditingOrderId(null);
    setSelectedSupplier(nextSup);
    setExpectedDate('');
    setOrderNotes('');
    if (nextSup) {
      void loadSuggestionsFor(
        nextSup,
        targetDays,
        initialProductIds && initialProductIds.length > 0
          ? initialProductIds
          : undefined
      );
    } else if (initialProductIds && initialProductIds.length > 0) {
      const nextLines: OrderDraftLine[] = [];
      for (const pid of initialProductIds) {
        const p = productMap.get(pid);
        if (!p) continue;
        const weighted = isWeightedMode(p.pricingMode);
        const packSize = p.defaultPackSize && p.defaultPackSize > 1 ? p.defaultPackSize : 1;
        nextLines.push({
          rowId: rowSeqRef.current++,
          productId: p.id,
          productName: p.name,
          pricingMode: p.pricingMode,
          currentStock: p.stockAmount,
          inTransitAmount: 0,
          avgDailySales: 0,
          packsInput: '1',
          bonusPacksInput: '0',
          unitsPerPackInput: String(packSize),
          kgInput: weighted ? '1' : '',
          unitCostClp: p.costClp,
          note: '',
          returnableTypeId: p.returnableTypeId ?? null,
        });
      }
      setDraftLines(nextLines);
    }
    onConsumeDraftSignal?.();
  }, [
    draftSignalId,
    initialSupplierName,
    initialProductIds,
    onConsumeDraftSignal,
    loadSuggestionsFor,
    targetDays,
    productMap,
  ]);

  const handleChooseSupplier = (supName: string) => {
    setEditingOrderId(null);
    setSelectedSupplier(supName);
    setExpectedDate('');
    setDraftLines([]);
    if (supName.trim()) {
      void loadSuggestionsFor(supName, targetDays);
    } else {
      setSuggestions(null);
    }
  };

  const handleLoadSmartSuggestions = () => {
    if (!suggestions) {
      if (selectedSupplier.trim()) {
        void loadSuggestionsFor(selectedSupplier, targetDays);
      }
      return;
    }
    const needing = suggestions.items.filter((it) => it.needsRestock);
    if (needing.length === 0) {
      toastWarning(
        'Stock suficiente',
        `Ningún producto de ${selectedSupplier} necesita reposición para ${
          targetDays === 0 ? 'stock mínimo' : `${targetDays} días`
        }.`
      );
      return;
    }
    const nextLines: OrderDraftLine[] = needing.map((it) => {
      const weighted = isWeightedMode(it.pricingMode);
      const packSize = it.defaultPackSize && it.defaultPackSize > 1 ? it.defaultPackSize : 1;
      return {
        rowId: rowSeqRef.current++,
        productId: it.productId,
        productName: it.productName,
        pricingMode: it.pricingMode,
        currentStock: it.currentStock,
        inTransitAmount: it.inTransitAmount,
        avgDailySales: it.avgDailySales,
        packsInput: weighted ? '1' : String(it.suggestedPacks ?? 1),
        bonusPacksInput: '0',
        unitsPerPackInput: weighted ? '1' : String(packSize),
        kgInput: weighted
          ? String((it.suggestedGrams ?? 1000) / 1000).replace('.', ',')
          : '',
        unitCostClp: it.costClp,
        note: '',
        returnableTypeId: it.returnableTypeId,
      };
    });
    setDraftLines(nextLines);
    toastSuccess(
      'Sugerencia cargada',
      `${nextLines.length} ${
        nextLines.length === 1 ? 'producto sugerido' : 'productos sugeridos'
      } según stock y ventas recientes.`
    );
  };

  const appendOrIncrementScannedProduct = useCallback(
    (product: Product) => {
      const existing = draftLines.find((l) => l.productId === product.id);
      const weighted = isWeightedMode(product.pricingMode);
      if (existing) {
        if (!weighted) {
          const nextPacks = Math.min(
            999,
            Math.max(1, (parseDigitsToInt(existing.packsInput) ?? 0) + 1)
          );
          setDraftLines((prev) =>
            prev.map((l) =>
              l.rowId === existing.rowId
                ? { ...l, packsInput: String(nextPacks) }
                : l
            )
          );
          playScannerTone('scan_increment');
          toastSuccess('+1 pack en pedido', `${product.name} (${nextPacks} packs)`);
        } else {
          playScannerTone('scan_ok');
          toastWarning('Ya está en el pedido', product.name);
        }
        return;
      }

      const packSize =
        product.defaultPackSize && product.defaultPackSize > 1
          ? product.defaultPackSize
          : 1;
      setDraftLines((prev) => [
        ...prev,
        {
          rowId: rowSeqRef.current++,
          productId: product.id,
          productName: product.name,
          pricingMode: product.pricingMode,
          currentStock: product.stockAmount,
          inTransitAmount: 0,
          avgDailySales: 0,
          packsInput: '1',
          bonusPacksInput: '0',
          unitsPerPackInput: String(packSize),
          kgInput: weighted ? '1' : '',
          unitCostClp: product.costClp,
          note: '',
          returnableTypeId: product.returnableTypeId ?? null,
        },
      ]);
      playScannerTone('scan_ok');
      toastSuccess('Agregado al pedido', product.name);
    },
    [draftLines, toastSuccess, toastWarning]
  );

  useBarcodeScanner({
    enabled: isActive && !isSaving && deletingOrder === null,
    onScan: (scannedCode) => {
      const matched = findProductByBarcode(barcodeMap, scannedCode);
      if (!matched) {
        playScannerTone('scan_not_found');
        toastWarning(
          'Código no encontrado',
          `El código ${scannedCode} no existe en el catálogo activo.`
        );
        return;
      }

      const currentSupKey = normalizeSupplierKey(selectedSupplier);
      const productSupKey = matched.supplierName
        ? normalizeSupplierKey(matched.supplierName)
        : '';

      if (!currentSupKey && matched.supplierName) {
        setScanSupplierNotice(null);
        setSelectedSupplier(matched.supplierName);
        void loadSuggestionsFor(matched.supplierName, targetDays);
        appendOrIncrementScannedProduct(matched);
        return;
      }

      if (currentSupKey && productSupKey && productSupKey !== currentSupKey) {
        playScannerTone('scan_not_found');
        setScanSupplierNotice({ product: matched, code: scannedCode });
        return;
      }

      setScanSupplierNotice(null);
      appendOrIncrementScannedProduct(matched);
    },
  });

  const handleAddExtraProduct = (productIdStr: string) => {
    if (!productIdStr) return;
    const pid = Number(productIdStr);
    const p = productMap.get(pid);
    if (!p) return;
    if (draftLines.some((l) => l.productId === pid)) {
      toastWarning('Ya está en la lista', p.name);
      setExtraProductId('');
      return;
    }
    const weighted = isWeightedMode(p.pricingMode);
    const packSize = p.defaultPackSize && p.defaultPackSize > 1 ? p.defaultPackSize : 1;
    setDraftLines((prev) => [
      ...prev,
      {
        rowId: rowSeqRef.current++,
        productId: p.id,
        productName: p.name,
        pricingMode: p.pricingMode,
        currentStock: p.stockAmount,
        inTransitAmount: 0,
        avgDailySales: 0,
        packsInput: '1',
        bonusPacksInput: '0',
        unitsPerPackInput: String(packSize),
        kgInput: weighted ? '1' : '',
        unitCostClp: p.costClp,
        note: '',
        returnableTypeId: p.returnableTypeId ?? null,
      },
    ]);
    setExtraProductId('');
  };

  const computedDraftLines = useMemo(() => {
    return draftLines.map((line) => {
      const weighted = isWeightedMode(line.pricingMode);
      if (weighted) {
        const cleaned = line.kgInput.replace(',', '.').trim();
        const kgNum = Number.parseFloat(cleaned);
        const grams =
          Number.isFinite(kgNum) && kgNum > 0 ? Math.round(kgNum * 1000) : 0;
        const lineTotal =
          line.unitCostClp > 0 ? Math.round((grams / 1000) * line.unitCostClp) : 0;
        return {
          line,
          weighted: true,
          packs: null,
          bonusPacks: 0,
          unitsPerPack: null,
          quantity: null,
          bonusQuantity: 0,
          grams,
          lineTotal,
          effectiveUnitCostClp: line.unitCostClp,
          valid: grams > 0,
        };
      }
      const packs = Math.max(0, parseDigitsToInt(line.packsInput) ?? 0);
      const bonusPacks = Math.max(
        0,
        parseDigitsToInt(line.bonusPacksInput) ?? 0
      );
      const unitsPerPack = Math.max(
        1,
        parseDigitsToInt(line.unitsPerPackInput) ?? 1
      );
      const quantity = packs * unitsPerPack;
      const bonusQuantity = bonusPacks * unitsPerPack;
      const totalIncoming = quantity + bonusQuantity;
      const lineTotal = line.unitCostClp > 0 ? quantity * line.unitCostClp : 0;
      const effectiveUnitCostClp =
        totalIncoming > 0 && lineTotal > 0
          ? Math.round(lineTotal / totalIncoming)
          : line.unitCostClp;
      return {
        line,
        weighted: false,
        packs,
        bonusPacks,
        unitsPerPack,
        quantity,
        bonusQuantity,
        grams: null,
        lineTotal,
        effectiveUnitCostClp,
        valid: totalIncoming > 0,
      };
    });
  }, [draftLines]);

  const estimatedTotalClp = useMemo(
    () => computedDraftLines.reduce((sum, r) => sum + r.lineTotal, 0),
    [computedDraftLines]
  );

  const returnableShortfalls = useMemo(() => {
    const orderedByType = new Map<number, number>();
    for (const row of computedDraftLines) {
      if (row.weighted || !row.line.returnableTypeId || !row.quantity) continue;
      orderedByType.set(
        row.line.returnableTypeId,
        (orderedByType.get(row.line.returnableTypeId) ?? 0) + row.quantity
      );
    }
    const list: Array<{
      type: ReturnableBottleType;
      ordered: number;
      shortfall: number;
    }> = [];
    for (const [typeId, ordered] of orderedByType.entries()) {
      const type = returnableMap.get(typeId);
      if (!type) continue;
      const shortfall = Math.max(0, ordered - type.emptyBottlesCount);
      list.push({ type, ordered, shortfall });
    }
    return list;
  }, [computedDraftLines, returnableMap]);

  const minOrderClp = activeSupplierProfile?.minOrderClp ?? null;
  const minProgressPct =
    minOrderClp && minOrderClp > 0
      ? Math.min(100, Math.round((estimatedTotalClp / minOrderClp) * 100))
      : 100;
  const belowMinOrder =
    minOrderClp !== null && minOrderClp > 0 && estimatedTotalClp < minOrderClp;

  const buildWhatsappText = (
    supName: string,
    lines: Array<{
      name: string;
      weighted: boolean;
      packs: number | null;
      bonusPacks: number;
      unitsPerPack: number | null;
      quantity: number | null;
      bonusQuantity: number;
      grams: number | null;
      note: string | null;
    }>,
    notesText: string | null
  ): string => {
    const header = `Hola${
      activeSupplierProfile?.contactName && supName === selectedSupplier
        ? ` ${activeSupplierProfile.contactName}`
        : ''
    }, le envío el pedido de ${storeConfig.store.name} para ${supName}:`;
    const bodyLines = lines.map((l) => {
      if (l.weighted) {
        const kg = l.grams ? `${(l.grams / 1000).toString().replace('.', ',')} kg` : '';
        return `- ${kg} ${l.name}${l.note ? ` (${l.note})` : ''}`;
      }
      if (l.packs !== null && l.unitsPerPack && l.unitsPerPack > 1) {
        const bonusTxt =
          l.bonusPacks > 0
            ? l.packs > 0
              ? ` + ${l.bonusPacks} bonif. (promo ${l.packs}+${l.bonusPacks} → ${l.packs + l.bonusPacks} packs)`
              : ` (${l.bonusPacks} bonif. / regalía)`
            : '';
        return `- ${l.packs} pack${l.packs === 1 ? '' : 's'} ×${l.unitsPerPack} ${l.name}${bonusTxt} (${(l.quantity ?? 0) + l.bonusQuantity} u.)${l.note ? ` (${l.note})` : ''}`;
      }
      const bonusUnitTxt =
        l.bonusQuantity > 0
          ? ` + ${l.bonusQuantity} bonif. (${l.quantity ?? 0}+${l.bonusQuantity})`
          : '';
      return `- ${l.quantity ?? 0} u.${bonusUnitTxt} ${l.name}${l.note ? ` (${l.note})` : ''}`;
    });
    const footer = notesText ? `\nNota: ${notesText}` : '';
    return `${header}\n${bodyLines.join('\n')}${footer}`;
  };

  const handleCopyDraftWhatsapp = async () => {
    const supName = selectedSupplier.trim() || 'Proveedor';
    const validRows = computedDraftLines.filter((r) => r.valid);
    if (validRows.length === 0) {
      toastWarning('Lista vacía', 'Agregue al menos un producto al pedido.');
      return;
    }
    const text = buildWhatsappText(
      supName,
      validRows.map((r) => ({
        name: r.line.productName,
        weighted: r.weighted,
        packs: r.packs,
        bonusPacks: r.bonusPacks,
        unitsPerPack: r.unitsPerPack,
        quantity: r.quantity,
        bonusQuantity: r.bonusQuantity,
        grams: r.grams,
        note: r.line.note.trim() || null,
      })),
      orderNotes.trim() || null
    );
    try {
      await navigator.clipboard.writeText(text);
      toastSuccess(
        'Pedido copiado',
        'Listo para pegar en WhatsApp o correo del proveedor.'
      );
    } catch {
      toastWarning(
        'No se pudo copiar',
        'Su navegador bloqueó el acceso al portapapeles.'
      );
    }
  };

  const handleSaveOrder = async (targetStatus: 'draft' | 'sent') => {
    if (savingRef.current) return;
    if (!activeOperator) {
      onRequestOperatorPin('Ingrese su PIN para guardar o enviar pedidos.');
      return;
    }
    const supName = selectedSupplier.trim();
    if (!supName) {
      toastWarning('Falta proveedor', 'Elija o escriba el nombre del proveedor.');
      return;
    }
    const validRows = computedDraftLines.filter((r) => r.valid);
    if (validRows.length === 0) {
      toastWarning('Pedido vacío', 'Agregue al menos un producto con cantidad válida.');
      return;
    }

    const items: SupplierOrderItemPayload[] = validRows.map((r) => ({
      productId: r.line.productId,
      packsCount: r.weighted ? null : r.packs,
      bonusPacks: r.weighted ? 0 : r.bonusPacks,
      unitsPerPack: r.weighted ? null : r.unitsPerPack,
      requestedQuantity: r.weighted ? null : r.quantity,
      bonusQuantity: r.weighted ? 0 : r.bonusQuantity,
      requestedGrams: r.weighted ? r.grams : null,
      estimatedUnitCostClp: r.line.unitCostClp,
      estimatedLineTotalClp: r.lineTotal,
      note: r.line.note.trim() || null,
    }));

    savingRef.current = true;
    setIsSaving(true);
    try {
      if (editingOrderId !== null) {
        await updateSupplierOrder(editingOrderId, {
          operatorId: activeOperator.id,
          supplierId: activeSupplierProfile?.id ?? null,
          supplierName: supName,
          status: targetStatus,
          orderChannel,
          expectedDeliveryDate: expectedDate || null,
          notes: orderNotes.trim() || null,
          items,
        });
        toastSuccess(
          targetStatus === 'sent' ? 'Pedido en camino' : 'Borrador actualizado',
          `${supName} · ${validRows.length} ítems`
        );
      } else {
        await createSupplierOrder({
          operatorId: activeOperator.id,
          supplierId: activeSupplierProfile?.id ?? null,
          supplierName: supName,
          status: targetStatus,
          orderChannel,
          expectedDeliveryDate: expectedDate || null,
          notes: orderNotes.trim() || null,
          items,
        });
        toastSuccess(
          targetStatus === 'sent' ? 'Pedido marcado enviado' : 'Borrador guardado',
          `${supName} · ${validRows.length} ítems`
        );
      }
      setEditingOrderId(null);
      setDraftLines([]);
      setOrderNotes('');
      await loadOrders();
      onOrdersChanged?.();
    } catch (error) {
      toastError(
        'No se pudo guardar el pedido',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleLoadOrderForEdit = (order: SupplierOrder) => {
    setEditingOrderId(order.id);
    setSelectedSupplier(order.supplierName);
    setOrderChannel(order.orderChannel);
    setExpectedDate(order.expectedDeliveryDate ?? '');
    setOrderNotes(order.notes ?? '');
    setDraftLines(
      order.items.map((it) => {
        const p = productMap.get(it.productId);
        const weighted = isWeightedMode(it.pricingMode);
        return {
          rowId: rowSeqRef.current++,
          productId: it.productId,
          productName: it.productName,
          pricingMode: it.pricingMode,
          currentStock: p?.stockAmount ?? 0,
          inTransitAmount: 0,
          avgDailySales: 0,
          packsInput: weighted ? '1' : String(it.packsCount ?? it.requestedQuantity ?? 1),
          bonusPacksInput: weighted ? '0' : String(it.bonusPacks ?? 0),
          unitsPerPackInput: weighted ? '1' : String(it.unitsPerPack ?? 1),
          kgInput: weighted
            ? String((it.requestedGrams ?? 1000) / 1000).replace('.', ',')
            : '',
          unitCostClp: it.estimatedUnitCostClp,
          note: it.note ?? '',
          returnableTypeId: it.returnableTypeId,
        };
      })
    );
    void loadSuggestionsFor(order.supplierName, targetDays);
  };

  const handleReceiveOrder = (order: SupplierOrder) => {
    const items: BatchInitialDraftItem[] = order.items.map((it) => {
      if (isWeightedMode(it.pricingMode)) {
        return {
          productId: it.productId,
          weightInput: it.requestedGrams
            ? String(it.requestedGrams / 1000).replace('.', ',')
            : '',
          costInput:
            it.estimatedLineTotalClp > 0 ? String(it.estimatedLineTotalClp) : '',
          costInputMode: 'total',
          note: it.note ?? undefined,
        };
      }
      const packs = it.packsCount ?? it.requestedQuantity ?? 1;
      const bonusPacks = it.bonusPacks ?? 0;
      const unitsPerPack = it.unitsPerPack ?? 1;
      return {
        productId: it.productId,
        packs,
        bonusPacks,
        unitsPerPack,
        costInputMode: unitsPerPack > 1 ? 'pack' : 'total',
        costInput:
          it.estimatedLineTotalClp > 0 && packs > 0
            ? String(
                unitsPerPack > 1
                  ? Math.max(1, Math.round(it.estimatedLineTotalClp / packs))
                  : it.estimatedLineTotalClp
              )
            : '',
        note: it.note ?? undefined,
      };
    });
    onReceiveOrderIntoInvoice(order, items);
  };

  const handleCancelOrder = async (order: SupplierOrder) => {
    if (!activeOperator) {
      onRequestOperatorPin('Ingrese su PIN para cancelar este pedido.');
      return;
    }
    setBusyOrderId(order.id);
    try {
      await patchSupplierOrderStatus(order.id, {
        operatorId: activeOperator.id,
        status: 'cancelled',
      });
      toastSuccess('Pedido cancelado', order.supplierName);
      await loadOrders();
      onOrdersChanged?.();
    } catch (error) {
      toastError(
        'No se pudo cancelar',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmDeleteOrder = async () => {
    if (!deletingOrder || !activeOperator) return;
    setBusyOrderId(deletingOrder.id);
    try {
      await deleteSupplierOrder(deletingOrder.id, {
        operatorId: activeOperator.id,
      });
      toastSuccess('Pedido eliminado', deletingOrder.supplierName);
      setDeletingOrder(null);
      await loadOrders();
      onOrdersChanged?.();
    } catch (error) {
      toastError(
        'No se pudo eliminar',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
    } finally {
      setBusyOrderId(null);
    }
  };

  const pinnedSuppliers = suppliers.filter((s) => s.isPinned).slice(0, 8);

  return (
    <div className="sheet-band form-stack">
      <div className="sheet-section-header sheet-section-header--tight">
        <div>
          <h3 className="panel-heading">
            {editingOrderId
              ? `Editando pedido #${editingOrderId}`
              : 'Armar pedido inteligente'}
          </h3>
          <p className="panel-subtitle">
            Calcule qué pedir según stock mínimo y ventas de los últimos 14
            días, valide el pedido mínimo CLP y envíe por WhatsApp antes de que
            llegue el camión.{' '}
            <strong>Lector USB activo: escanee productos para sumar packs.</strong>
          </p>
        </div>
        <div className="order-builder-top-actions no-print">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => window.print()}
            disabled={draftLines.length === 0}
          >
            Imprimir lista
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => void handleCopyDraftWhatsapp()}
            disabled={draftLines.length === 0}
          >
            <CopyIcon size={14} />
            <span>Copiar WhatsApp</span>
          </button>
        </div>
      </div>

      {scanSupplierNotice && (
        <div
          className="scanner-quick-banner scanner-quick-banner--warning no-print"
          role="status"
        >
          <div className="scanner-quick-banner-main">
            <span className="pill pill--mono">{scanSupplierNotice.code}</span>
            <strong>{scanSupplierNotice.product.name}</strong>
            <span>
              pertenece a{' '}
              <strong>{scanSupplierNotice.product.supplierName}</strong> (no a{' '}
              {selectedSupplier}).
            </span>
          </div>
          <div className="alert-action-group">
            <button
              type="button"
              className="btn btn--primary btn--sm"
              onClick={() => {
                const prod = scanSupplierNotice.product;
                setScanSupplierNotice(null);
                appendOrIncrementScannedProduct(prod);
              }}
            >
              Agregar igual a este pedido
            </button>
            {scanSupplierNotice.product.supplierName && (
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => {
                  const prod = scanSupplierNotice.product;
                  const targetSup = prod.supplierName!;
                  setScanSupplierNotice(null);
                  handleChooseSupplier(targetSup);
                  window.setTimeout(() => {
                    appendOrIncrementScannedProduct(prod);
                  }, 15);
                }}
              >
                Cambiar a {scanSupplierNotice.product.supplierName}
              </button>
            )}
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => setScanSupplierNotice(null)}
            >
              Cerrar
            </button>
          </div>
        </div>
      )}

      {/* Step 1: Choose supplier & suggestion horizon */}
      <div className="batch-setup-band">
        {pinnedSuppliers.length > 0 && (
          <div className="preset-row">
            {pinnedSuppliers.map((sup) => (
              <button
                key={sup.id}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  normalizeSupplierKey(selectedSupplier) ===
                  normalizeSupplierKey(sup.name)
                    ? 'chip-btn--active'
                    : ''
                }`}
                onClick={() => handleChooseSupplier(sup.name)}
              >
                {sup.name}
              </button>
            ))}
          </div>
        )}

        <div className="cal-form-row-3">
          <div className="field">
            <label htmlFor="ord-supplier-select" className="field-label">
              Proveedor
            </label>
            <select
              id="ord-supplier-select"
              className="input"
              value={selectedSupplier}
              onChange={(e) => handleChooseSupplier(e.target.value)}
            >
              <option value="">— Elegir proveedor —</option>
              {suppliers.map((sup) => (
                <option key={sup.id} value={sup.name}>
                  {sup.name}
                  {sup.minOrderClp ? ` (Mín. ${formatClp(sup.minOrderClp)})` : ''}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="ord-horizon" className="field-label">
              Cobertura sugerida
            </label>
            <select
              id="ord-horizon"
              className="input"
              value={String(targetDays)}
              onChange={(e) => {
                const nextDays = Number(e.target.value) as 0 | 7 | 14;
                setTargetDays(nextDays);
                if (selectedSupplier.trim()) {
                  void loadSuggestionsFor(selectedSupplier, nextDays);
                }
              }}
            >
              <option value="0">Solo productos bajo mínimo</option>
              <option value="7">Cubrir 7 días de ventas</option>
              <option value="14">Cubrir 14 días de ventas</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="ord-expected-date" className="field-label">
              Entrega esperada (opc.)
            </label>
            <input
              id="ord-expected-date"
              type="date"
              className="input"
              value={expectedDate}
              onChange={(e) => setExpectedDate(e.target.value)}
            />
          </div>
        </div>

        <div className="cal-form-row-2">
          <div className="field">
            <label htmlFor="ord-channel" className="field-label">
              Canal de pedido
            </label>
            <select
              id="ord-channel"
              className="input"
              value={orderChannel}
              onChange={(e) =>
                setOrderChannel(e.target.value as SupplierOrderChannel)
              }
            >
              {Object.entries(SUPPLIER_CHANNEL_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="ord-extra-product" className="field-label">
              Agregar otro producto
            </label>
            <div className="ord-add-inline">
              <select
                id="ord-extra-product"
                className="input"
                value={extraProductId}
                onChange={(e) => handleAddExtraProduct(e.target.value)}
              >
                <option value="">— Elegir del catálogo —</option>
                {activeProducts.map((p) => (
                  <option key={p.id} value={String(p.id)}>
                    {p.name}
                    {p.supplierName ? ` · ${p.supplierName}` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn--secondary"
                disabled={!selectedSupplier.trim() || isLoadingSuggestions}
                onClick={handleLoadSmartSuggestions}
              >
                <PlusIcon size={15} />
                <span>
                  {isLoadingSuggestions ? 'Calculando…' : 'Cargar sugerencia'}
                </span>
              </button>
            </div>
          </div>
        </div>

        <div className="field">
          <label htmlFor="ord-notes" className="field-label">
            Notas del pedido (opcional)
          </label>
          <input
            id="ord-notes"
            type="text"
            maxLength={500}
            className="input"
            value={orderNotes}
            onChange={(e) => setOrderNotes(e.target.value)}
            placeholder="Ej: Dejar con don Pedro, confirmar promo 2×1 o traer envases vacíos."
          />
        </div>
      </div>

      {/* Minimum Order CLP Progress Bar */}
      {minOrderClp !== null && minOrderClp > 0 && draftLines.length > 0 && (
        <div
          className={`ord-min-bar ${
            belowMinOrder ? 'ord-min-bar--warn' : 'ord-min-bar--ok'
          }`}
        >
          <div className="ord-min-bar-head tabular-nums">
            <span>
              Pedido mínimo {activeSupplierProfile?.name}:{' '}
              <strong>{formatClp(minOrderClp)}</strong>
            </span>
            <strong>
              {belowMinOrder
                ? `Faltan ${formatClp(minOrderClp - estimatedTotalClp)}`
                : `✓ Mínimo cumplido (${formatClp(estimatedTotalClp)})`}
            </strong>
          </div>
          <div className="ord-min-track">
            <div
              className="ord-min-fill"
              style={{ width: `${minProgressPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Returnable Bottle Shortfalls */}
      {returnableShortfalls.some((s) => s.shortfall > 0) && (
        <div className="alert alert--warning alert--compact" role="status">
          {returnableShortfalls
            .filter((s) => s.shortfall > 0)
            .map(
              (s) =>
                `Ojo: pides ${s.ordered} bot. de ${s.type.name} y tienes ${s.type.emptyBottlesCount} vacías (faltan ${s.shortfall} envases).`
            )
            .join(' ')}
        </div>
      )}

      {/* Draft Lines Table */}
      {draftLines.length > 0 && (
        <div className="table-scroll">
          <table className="catalog-table catalog-table--compact">
            <thead>
              <tr>
                <th>Producto</th>
                <th>Stock / En camino</th>
                <th className="col-num">Cantidad a pedir</th>
                <th className="col-num">Costo est.</th>
                <th>Nota</th>
                <th className="col-actions no-print"></th>
              </tr>
            </thead>
            <tbody>
              {computedDraftLines.map((row) => {
                const { line } = row;
                return (
                  <tr key={line.rowId}>
                    <td>
                      <strong>{line.productName}</strong>
                      {line.avgDailySales > 0 && (
                        <div className="cell-subtext tabular-nums">
                          Rotación: ~{line.avgDailySales}/día
                        </div>
                      )}
                    </td>
                    <td className="tabular-nums">
                      <span>{formatStockAmount(line.currentStock, line.pricingMode)}</span>
                      {line.inTransitAmount > 0 && (
                        <div className="cell-subtext">
                          +{formatStockAmount(line.inTransitAmount, line.pricingMode)} en camino
                        </div>
                      )}
                    </td>
                    <td className="col-num">
                      {row.weighted ? (
                        <div className="ord-qty-inline">
                          <input
                            type="text"
                            inputMode="decimal"
                            className="input input--compact input--numeric"
                            style={{ width: 80 }}
                            value={line.kgInput}
                            onChange={(e) =>
                              setDraftLines((prev) =>
                                prev.map((it) =>
                                  it.rowId === line.rowId
                                    ? { ...it, kgInput: e.target.value }
                                    : it
                                )
                              )
                            }
                          />
                          <span>kg</span>
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 5 }}>
                          <div className="ord-qty-inline">
                            <input
                              type="text"
                              inputMode="numeric"
                              className="input input--compact input--numeric"
                              style={{ width: 58 }}
                              title="Packs pagados"
                              value={line.packsInput}
                              onChange={(e) =>
                                setDraftLines((prev) =>
                                  prev.map((it) =>
                                    it.rowId === line.rowId
                                      ? {
                                          ...it,
                                          packsInput: e.target.value.replace(/[^\d]/g, ''),
                                        }
                                      : it
                                  )
                                )
                              }
                            />
                            <span title="Packs bonificados gratis">+</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="input input--compact input--numeric"
                              style={{ width: 48 }}
                              title="Bonificación (ej: 1 para 10+1, 2 para 10+2)"
                              value={line.bonusPacksInput}
                              onChange={(e) =>
                                setDraftLines((prev) =>
                                  prev.map((it) =>
                                    it.rowId === line.rowId
                                      ? {
                                          ...it,
                                          bonusPacksInput: e.target.value.replace(/[^\d]/g, ''),
                                        }
                                      : it
                                  )
                                )
                              }
                            />
                            <span>×</span>
                            <input
                              type="text"
                              inputMode="numeric"
                              className="input input--compact input--numeric"
                              style={{ width: 56 }}
                              title="Unidades por pack"
                              value={line.unitsPerPackInput}
                              onChange={(e) =>
                                setDraftLines((prev) =>
                                  prev.map((it) =>
                                    it.rowId === line.rowId
                                      ? {
                                          ...it,
                                          unitsPerPackInput: e.target.value.replace(/[^\d]/g, ''),
                                        }
                                      : it
                                  )
                                )
                              }
                            />
                            <span className="cell-subtext tabular-nums">
                              ({(row.quantity ?? 0) + row.bonusQuantity} u.)
                            </span>
                          </div>
                          <div className="preset-row" style={{ justifyContent: 'flex-end', gap: 4 }}>
                            {SUPPLIER_BONUS_PRESETS.map((preset) => (
                              <button
                                key={preset.label}
                                type="button"
                                className={`chip-btn chip-btn--sm ${
                                  row.packs === preset.paid &&
                                  row.bonusPacks === preset.bonus
                                    ? 'chip-btn--active'
                                    : ''
                                }`}
                                style={{ minHeight: 24, padding: '0 6px', fontSize: '0.72rem' }}
                                onClick={() =>
                                  setDraftLines((prev) =>
                                    prev.map((it) =>
                                      it.rowId === line.rowId
                                        ? {
                                            ...it,
                                            packsInput: String(preset.paid),
                                            bonusPacksInput: String(preset.bonus),
                                          }
                                        : it
                                    )
                                  )
                                }
                              >
                                {preset.label}
                              </button>
                            ))}
                          </div>
                          {row.bonusPacks > 0 && row.lineTotal > 0 && (
                            <span className="pill pill--success tabular-nums" style={{ fontSize: '0.72rem' }}>
                              {row.packs}+{row.bonusPacks} → {(row.packs ?? 0) + row.bonusPacks} packs · Real ~{formatClp(row.effectiveUnitCostClp)} c/u
                            </span>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="col-num tabular-nums">
                      <strong>{formatClp(row.lineTotal)}</strong>
                    </td>
                    <td>
                      <input
                        type="text"
                        maxLength={240}
                        className="input input--compact"
                        style={{ width: '100%', minWidth: 110 }}
                        value={line.note}
                        placeholder="Opc."
                        onChange={(e) =>
                          setDraftLines((prev) =>
                            prev.map((it) =>
                              it.rowId === line.rowId
                                ? { ...it, note: e.target.value }
                                : it
                            )
                          )
                        }
                      />
                    </td>
                    <td className="col-actions no-print">
                      <button
                        type="button"
                        className="icon-btn icon-btn--ghost cal-delete-btn"
                        aria-label={`Quitar ${line.productName}`}
                        onClick={() =>
                          setDraftLines((prev) =>
                            prev.filter((it) => it.rowId !== line.rowId)
                          )
                        }
                      >
                        <TrashIcon size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="ord-submit-bar no-print">
            <div>
              <span className="cell-subtext">Total estimado del pedido</span>
              <strong className="ord-total-est tabular-nums">
                {formatClp(estimatedTotalClp)}
              </strong>
            </div>
            <div className="invoice-card-buttons">
              {editingOrderId !== null && (
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setEditingOrderId(null);
                    setDraftLines([]);
                    setOrderNotes('');
                  }}
                >
                  Cancelar edición
                </button>
              )}
              <button
                type="button"
                className="btn btn--secondary"
                disabled={isSaving}
                onClick={() => void handleSaveOrder('draft')}
              >
                Guardar borrador
              </button>
              <button
                type="button"
                className="btn btn--primary"
                disabled={isSaving}
                onClick={() => void handleSaveOrder('sent')}
              >
                {isSaving ? 'Guardando…' : 'Marcar como enviado'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Active & Historical Orders */}
      <div className="ord-history-section no-print">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Pedidos enviados y borradores</h3>
            <p className="panel-subtitle">
              Cuando llegue el camión, presione <strong>Recibir en factura</strong>{' '}
              para pasar todo con 1 clic y sumar el stock real.
            </p>
          </div>
          <div className="filter-pills" role="group" aria-label="Filtrar pedidos">
            {(
              [
                ['', 'Todos'],
                ['sent', 'En camino'],
                ['draft', 'Borradores'],
                ['received', 'Recibidos'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val || 'all'}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  orderStatusFilter === val ? 'chip-btn--active' : ''
                }`}
                onClick={() => setOrderStatusFilter(val)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {isLoadingOrders && orders.length === 0 ? (
          <p className="empty-inline">Cargando pedidos…</p>
        ) : orders.length === 0 ? (
          <EmptyState
            icon={<ReceiptIcon size={20} />}
            title="Sin pedidos registrados"
            description="Elija un proveedor arriba, cargue la sugerencia inteligente y guarde su primer pedido."
            compact
          />
        ) : (
          <div className="invoice-list">
            {orders.map((order) => {
              const meta = ORDER_STATUS_META[order.status];
              const isBusy = busyOrderId === order.id;
              return (
                <article key={order.id} className="invoice-card">
                  <div className="invoice-card-main">
                    <div className="invoice-card-info">
                      <div className="invoice-card-title-row">
                        <strong className="invoice-card-supplier">
                          {order.supplierName}
                        </strong>
                        <span className={`pill ${meta.pillClass}`}>
                          {meta.label}
                        </span>
                        <span className="pill pill--neutral">
                          {SUPPLIER_CHANNEL_LABELS[order.orderChannel]}
                        </span>
                        {order.expectedDeliveryDate && (
                          <span className="pill pill--info tabular-nums">
                            Llega: {order.expectedDeliveryDate}
                          </span>
                        )}
                      </div>
                      <span className="cell-subtext tabular-nums">
                        Pedido #{order.id} · {order.itemCount}{' '}
                        {order.itemCount === 1 ? 'ítem' : 'ítems'} ·{' '}
                        {formatChileShortDateTime(order.updatedAt)} ·{' '}
                        {order.updatedByOperatorName}
                        {order.notes ? ` · ${order.notes}` : ''}
                      </span>
                    </div>

                    <div className="invoice-card-right">
                      <strong className="invoice-card-total tabular-nums">
                        {formatClp(order.estimatedTotalClp)}
                      </strong>
                      <div className="invoice-card-buttons">
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={async () => {
                            const txt = buildWhatsappText(
                              order.supplierName,
                              order.items.map((it) => ({
                                name: it.productName,
                                weighted: isWeightedMode(it.pricingMode),
                                packs: it.packsCount,
                                bonusPacks: it.bonusPacks ?? 0,
                                unitsPerPack: it.unitsPerPack,
                                quantity: it.requestedQuantity,
                                bonusQuantity: it.bonusQuantity ?? 0,
                                grams: it.requestedGrams,
                                note: it.note,
                              })),
                              order.notes
                            );
                            try {
                              await navigator.clipboard.writeText(txt);
                              toastSuccess('Copiado para WhatsApp');
                            } catch {
                              toastWarning('No se pudo copiar.');
                            }
                          }}
                        >
                          WhatsApp
                        </button>
                        {(order.status === 'draft' || order.status === 'sent') && (
                          <>
                            <button
                              type="button"
                              className="btn btn--success btn--sm"
                              disabled={isBusy}
                              onClick={() => handleReceiveOrder(order)}
                            >
                              Recibir en factura
                            </button>
                            <button
                              type="button"
                              className="btn btn--secondary btn--sm"
                              disabled={isBusy}
                              onClick={() => handleLoadOrderForEdit(order)}
                            >
                              Editar
                            </button>
                            <button
                              type="button"
                              className="btn btn--ghost btn--sm"
                              disabled={isBusy}
                              onClick={() => void handleCancelOrder(order)}
                            >
                              Cancelar
                            </button>
                          </>
                        )}
                        {(order.status === 'draft' ||
                          order.status === 'cancelled') && (
                          <button
                            type="button"
                            className="icon-btn icon-btn--ghost cal-delete-btn"
                            disabled={isBusy}
                            aria-label={`Eliminar pedido #${order.id}`}
                            onClick={() => {
                              if (!activeOperator) {
                                onRequestOperatorPin(
                                  'Ingrese su PIN para eliminar pedidos.'
                                );
                                return;
                              }
                              setDeletingOrder(order);
                            }}
                          >
                            <TrashIcon size={14} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      <ConfirmModal
        open={deletingOrder !== null}
        title="Eliminar pedido"
        message={
          deletingOrder
            ? `¿Seguro que desea eliminar el pedido #${deletingOrder.id} de ${deletingOrder.supplierName}?`
            : '¿Seguro que desea eliminar este pedido?'
        }
        confirmLabel="Sí, eliminar"
        tone="danger"
        busy={busyOrderId !== null}
        onConfirm={() => void handleConfirmDeleteOrder()}
        onCancel={() => setDeletingOrder(null)}
      />
    </div>
  );
}
