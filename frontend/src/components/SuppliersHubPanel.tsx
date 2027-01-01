import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fetchSupplierInvoices,
  fetchSuppliersOverview,
  markSupplierInvoicePaid,
} from '../api/inventory';
import { createSupplier, updateSupplier } from '../api/suppliers';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  Operator,
  Product,
  PurchaseDocumentType,
  PurchasePaymentStatus,
  SupplierCategory,
  SupplierInvoiceSummary,
  SupplierOverviewCard,
  SupplierPayload,
  SupplierProfile,
  SuppliersOverviewResponse,
} from '../types/domain';
import {
  formatChileShortDateTime,
  formatClp,
  formatStockAmount,
  isWeightedMode,
  normalizeSearchText,
  normalizeSupplierKey,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';
import type { BatchInitialDraftItem } from './BatchPurchasePanel';
import { EmptyState } from './EmptyState';
import { PencilIcon, PlusIcon, ReceiptIcon, SearchIcon } from './Icons';
import {
  formatSupplierDaysShort,
  SUPPLIER_CATEGORY_LABELS,
  SUPPLIER_CATEGORY_LIST,
  SUPPLIER_CHANNEL_LABELS,
  SUPPLIER_PAYMENT_TERMS_LABELS,
  SupplierFormModal,
} from './SupplierFormModal';
import { useToast } from './ToastContext';

interface SuppliersHubPanelProps {
  activeProducts: Product[];
  activeOperator: Operator | null;
  onRequestOperatorPin: (reason?: string) => void;
  onStartNewOrder: (
    supplierName: string | null,
    lowStockProductIds?: number[]
  ) => void;
  onStartNewInvoice: (
    supplierName: string | null,
    lowStockProductIds?: number[],
    items?: BatchInitialDraftItem[]
  ) => void;
  onOpenReturnables: () => void;
  onOpenBreadModal: () => void;
  onOpenFeriaModal?: () => void;
  refreshToken: number;
}

const DOCUMENT_TYPE_LABELS: Record<PurchaseDocumentType, string> = {
  factura: 'Factura',
  guia: 'Guía',
  boleta: 'Boleta',
  none: 'Sin doc.',
};

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  cash: 'Efectivo',
  transfer: 'Transferencia',
  credit: 'Por pagar',
};

type SupplierQuickFilter =
  | 'all'
  | 'order_today'
  | 'delivery_today'
  | 'low_stock'
  | 'pending_payment'
  | 'in_transit';

export function SuppliersHubPanel({
  activeProducts,
  activeOperator,
  onRequestOperatorPin,
  onStartNewOrder,
  onStartNewInvoice,
  onOpenReturnables,
  onOpenBreadModal,
  onOpenFeriaModal,
  refreshToken,
}: SuppliersHubPanelProps) {
  const { config: storeConfig, setSuppliers } = useAppConfig();
  const { toastSuccess, toastWarning, toastError } = useToast();

  const [overview, setOverview] = useState<SuppliersOverviewResponse | null>(
    null
  );
  const [invoices, setInvoices] = useState<SupplierInvoiceSummary[]>([]);
  const [isLoadingOverview, setIsLoadingOverview] = useState(true);
  const [isLoadingInvoices, setIsLoadingInvoices] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [supplierSearch, setSupplierSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<SupplierCategory | 'all'>(
    'all'
  );
  const [quickFilter, setQuickFilter] = useState<SupplierQuickFilter>('all');

  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<SupplierProfile | null>(
    null
  );
  const [isSavingSupplier, setIsSavingSupplier] = useState(false);

  const [invoiceQuery, setInvoiceQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<PurchasePaymentStatus | ''>(
    ''
  );
  const [supplierFilter, setSupplierFilter] = useState('');
  const [expandedBatchId, setExpandedBatchId] = useState<string | null>(null);

  const [payTarget, setPayTarget] = useState<SupplierInvoiceSummary | null>(
    null
  );
  const [payMethod, setPayMethod] = useState<'cash' | 'transfer'>('transfer');
  const [isPaying, setIsPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);

  const payDialogRef = useRef<HTMLDivElement | null>(null);
  const overviewCtrlRef = useRef<AbortController | null>(null);
  const invoicesCtrlRef = useRef<AbortController | null>(null);
  const payingRef = useRef(false);

  const loadOverview = useCallback(async () => {
    overviewCtrlRef.current?.abort();
    const controller = new AbortController();
    overviewCtrlRef.current = controller;
    setIsLoadingOverview(true);
    try {
      const data = await fetchSuppliersOverview(controller.signal);
      if (!controller.signal.aborted) {
        setOverview(data);
        setErrorMessage(null);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Error al cargar resumen de proveedores:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el resumen de proveedores.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingOverview(false);
      }
    }
  }, []);

  const loadInvoices = useCallback(async () => {
    invoicesCtrlRef.current?.abort();
    const controller = new AbortController();
    invoicesCtrlRef.current = controller;
    setIsLoadingInvoices(true);
    try {
      const data = await fetchSupplierInvoices({
        limit: 40,
        supplier: supplierFilter,
        q: invoiceQuery.trim(),
        paymentStatus: statusFilter,
        signal: controller.signal,
      });
      if (!controller.signal.aborted) {
        setInvoices(data);
      }
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error('Error al cargar facturas:', error);
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo cargar el historial de facturas.'
      );
    } finally {
      if (!controller.signal.aborted) {
        setIsLoadingInvoices(false);
      }
    }
  }, [supplierFilter, invoiceQuery, statusFilter]);

  useEffect(() => {
    void loadOverview();
    return () => overviewCtrlRef.current?.abort();
  }, [loadOverview, refreshToken]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadInvoices();
    }, 150);
    return () => {
      window.clearTimeout(timer);
      invoicesCtrlRef.current?.abort();
    };
  }, [loadInvoices, refreshToken]);

  useModalDialog({
    open: payTarget !== null,
    busy: isPaying,
    onClose: () => setPayTarget(null),
    dialogRef: payDialogRef,
  });

  useEffect(() => {
    if (!activeOperator && !payingRef.current) {
      setPayTarget(null);
    }
  }, [activeOperator]);

  const filteredSuppliers = useMemo(() => {
    const list = overview?.suppliers ?? [];
    const q = normalizeSearchText(supplierSearch);
    return list.filter((card) => {
      if (categoryFilter !== 'all' && card.category !== categoryFilter) {
        return false;
      }
      if (quickFilter === 'order_today' && !card.isOrderDayToday) return false;
      if (quickFilter === 'delivery_today' && !card.isDeliveryDayToday)
        return false;
      if (quickFilter === 'low_stock' && card.lowStockCount <= 0) return false;
      if (
        quickFilter === 'pending_payment' &&
        card.pendingInvoicesCount <= 0
      )
        return false;
      if (
        quickFilter === 'in_transit' &&
        (card.activeOrdersCount ?? 0) <= 0
      )
        return false;
      if (q !== '') {
        const hay = normalizeSearchText(
          [
            card.supplierName,
            card.contactName ?? '',
            card.phone ?? '',
            card.notes ?? '',
            card.category ? SUPPLIER_CATEGORY_LABELS[card.category] : '',
          ].join(' ')
        );
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview?.suppliers, supplierSearch, categoryFilter, quickFilter]);

  const handleOpenCreateSupplier = () => {
    if (!activeOperator) {
      onRequestOperatorPin('Ingrese su PIN para registrar un nuevo proveedor.');
      return;
    }
    setEditingSupplier(null);
    setSupplierModalOpen(true);
  };

  const handleOpenEditSupplier = (card: SupplierOverviewCard) => {
    if (!activeOperator) {
      onRequestOperatorPin('Ingrese su PIN para editar la ficha del proveedor.');
      return;
    }
    const existingProfile =
      (storeConfig.suppliers ?? []).find(
        (s) =>
          (card.supplierId && s.id === card.supplierId) ||
          normalizeSupplierKey(s.name) === card.normalizedKey
      ) ?? null;

    setEditingSupplier(
      existingProfile ?? {
        id: card.supplierId ?? 0,
        name: card.supplierName,
        category: card.category ?? 'groceries',
        orderChannel: card.orderChannel ?? 'whatsapp',
        contactName: card.contactName ?? null,
        phone: card.phone ?? null,
        orderDays: card.orderDays ?? [],
        deliveryDays: card.deliveryDays ?? [],
        minOrderClp: card.minOrderClp ?? null,
        paymentTerms: card.paymentTerms ?? 'cash_on_delivery',
        defaultSourceType: card.defaultSourceType ?? 'wholesale',
        isPinned: Boolean(card.isPinned),
        notes: card.notes ?? null,
        active: true,
        createdAt: '',
        updatedAt: '',
      }
    );
    setSupplierModalOpen(true);
  };

  const handleSaveSupplier = async (
    payload: Omit<SupplierPayload, 'operatorId'>,
    editingId: number | null
  ) => {
    if (!activeOperator) {
      throw new Error('Debe activar su PIN de operador.');
    }
    setIsSavingSupplier(true);
    try {
      const fullPayload: SupplierPayload = {
        ...payload,
        operatorId: activeOperator.id,
      };
      if (editingId && editingId > 0) {
        const res = await updateSupplier(editingId, fullPayload);
        const nextList = (storeConfig.suppliers ?? []).map((s) =>
          s.id === res.supplier.id ? res.supplier : s
        );
        setSuppliers(nextList);
        toastSuccess(
          'Proveedor actualizado',
          res.renamedFrom
            ? `Renombrado desde "${res.renamedFrom}" a "${res.supplier.name}"`
            : res.supplier.name
        );
      } else {
        const res = await createSupplier(fullPayload);
        setSuppliers([...(storeConfig.suppliers ?? []), res.supplier]);
        toastSuccess('Proveedor agregado', res.supplier.name);
      }
      setSupplierModalOpen(false);
      setEditingSupplier(null);
      await Promise.all([loadOverview(), loadInvoices()]);
    } catch (error) {
      toastError(
        'Error al guardar proveedor',
        error instanceof Error ? error.message : 'Intente nuevamente.'
      );
      throw error;
    } finally {
      setIsSavingSupplier(false);
    }
  };

  const handleOpenPayModal = (invoice: SupplierInvoiceSummary) => {
    if (!activeOperator) {
      onRequestOperatorPin(
        'Ingrese su PIN para marcar esta factura como pagada.'
      );
      return;
    }
    setPayError(null);
    setPayMethod('transfer');
    setPayTarget(invoice);
  };

  const handleConfirmPay = async () => {
    if (!payTarget || payingRef.current) return;
    if (!activeOperator) {
      setPayTarget(null);
      onRequestOperatorPin(
        'Ingrese su PIN para marcar esta factura como pagada.'
      );
      return;
    }
    payingRef.current = true;
    setIsPaying(true);
    setPayError(null);
    try {
      const res = await markSupplierInvoicePaid(payTarget.batchId, {
        operatorId: activeOperator.id,
        paymentMethod: payMethod,
      });
      toastSuccess(
        'Factura marcada pagada',
        `${
          res.invoice.invoiceNumber
            ? `N° ${res.invoice.invoiceNumber}`
            : res.invoice.supplierName ?? 'Compra'
        } · ${PAYMENT_METHOD_LABELS[payMethod]}`
      );
      setPayTarget(null);
      await Promise.all([loadOverview(), loadInvoices()]);
    } catch (error) {
      setPayError(
        error instanceof Error
          ? error.message
          : 'No se pudo marcar la factura como pagada.'
      );
    } finally {
      payingRef.current = false;
      setIsPaying(false);
    }
  };

  const handleFilterBySupplier = (supplierName: string) => {
    setSupplierFilter((prev) =>
      normalizeSupplierKey(prev) === normalizeSupplierKey(supplierName)
        ? ''
        : supplierName
    );
    const el = document.getElementById('suppliers-invoices-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleRepeatInvoice = (invoice: SupplierInvoiceSummary) => {
    const activeById = new Map<number, Product>();
    for (const p of activeProducts) {
      activeById.set(p.id, p);
    }
    const items: BatchInitialDraftItem[] = [];
    for (const entry of invoice.items) {
      const product = activeById.get(entry.productId);
      if (!product) continue;
      if (isWeightedMode(product.pricingMode)) {
        const kgStr =
          entry.grams && entry.grams > 0
            ? String(entry.grams / 1000).replace('.', ',')
            : '';
        items.push({
          productId: product.id,
          weightInput: kgStr,
          costInput: String(entry.totalCostClp),
          costInputMode: 'total',
        });
      } else {
        const packSize = product.defaultPackSize ?? 1;
        const qty = entry.quantity ?? 1;
        if (packSize > 1 && qty >= packSize && qty % packSize === 0) {
          const packs = qty / packSize;
          items.push({
            productId: product.id,
            packs,
            unitsPerPack: packSize,
            costInputMode: 'pack',
            costInput: String(Math.max(1, Math.round(entry.totalCostClp / packs))),
          });
        } else {
          items.push({
            productId: product.id,
            packs: qty,
            unitsPerPack: 1,
            costInputMode: 'total',
            costInput: String(entry.totalCostClp),
          });
        }
      }
    }
    if (items.length === 0) {
      toastWarning(
        'Sin productos activos',
        'Ningún producto de esta factura sigue activo en el catálogo.'
      );
      return;
    }
    onStartNewInvoice(
      invoice.supplierName,
      items.map((i) => i.productId),
      items
    );
  };

  const renderSupplierCard = (card: SupplierOverviewCard) => {
    const isBreadSupplier = card.normalizedKey === 'panaderia';
    const isFeriaSupplier =
      card.defaultSourceType === 'feria' ||
      card.normalizedKey.includes('feria') ||
      card.normalizedKey.includes('valledor') ||
      card.normalizedKey.includes('vega');
    const isFiltered =
      normalizeSupplierKey(supplierFilter) === card.normalizedKey;

    return (
      <article
        key={card.normalizedKey}
        className={`supplier-card ${
          card.isPinned ? 'supplier-card--core' : ''
        } ${isFiltered ? 'supplier-card--active' : ''}`}
      >
        <div className="supplier-card-header">
          <div>
            <div className="sup-card-title-line">
              <h4 className="supplier-card-title">{card.supplierName}</h4>
              {card.category && (
                <span className="pill pill--neutral">
                  {SUPPLIER_CATEGORY_LABELS[card.category]}
                </span>
              )}
            </div>
            <span className="cell-subtext tabular-nums">
              {card.productsCount}{' '}
              {card.productsCount === 1 ? 'producto' : 'productos'}
              {card.orderChannel
                ? ` · ${SUPPLIER_CHANNEL_LABELS[card.orderChannel]}`
                : ''}
              {card.contactName ? ` · ${card.contactName}` : ''}
            </span>
          </div>

          <div className="sup-card-badges">
            {card.isOrderDayToday && (
              <span className="pill pill--gold">Pide hoy</span>
            )}
            {card.isDeliveryDayToday && (
              <span className="pill pill--success">Llega hoy</span>
            )}
            {(card.activeOrdersCount ?? 0) > 0 && (
              <span className="pill pill--info tabular-nums">
                {card.activeOrdersCount} en camino
              </span>
            )}
            {(card.overdueInvoicesCount ?? 0) > 0 && (
              <span className="pill pill--danger tabular-nums">
                {card.overdueInvoicesCount} vencida(s)
              </span>
            )}
            {card.pendingInvoicesCount > 0 && (
              <span className="pill pill--warning tabular-nums">
                Por pagar: {formatClp(card.pendingAmountClp)}
              </span>
            )}
          </div>
        </div>

        <div className="supplier-card-stats tabular-nums">
          <div className="supplier-stat">
            <span className="supplier-stat-label">Por reponer</span>
            <strong
              className={`supplier-stat-value ${
                card.lowStockCount > 0 ? 'text-warning-strong' : ''
              }`}
            >
              {card.lowStockCount}
            </strong>
          </div>
          <div className="supplier-stat">
            <span className="supplier-stat-label">Compras 30d</span>
            <strong className="supplier-stat-value">
              {formatClp(card.spend30dClp)}
            </strong>
          </div>
        </div>

        <div className="sup-card-criteria">
          <span>
            Pedido:{' '}
            <strong>{formatSupplierDaysShort(card.orderDays)}</strong>
          </span>
          <span>
            Reparto:{' '}
            <strong>{formatSupplierDaysShort(card.deliveryDays)}</strong>
          </span>
          {card.minOrderClp !== null && card.minOrderClp !== undefined && (
            <span className="tabular-nums">
              Mínimo: <strong>{formatClp(card.minOrderClp)}</strong>
            </span>
          )}
          {card.paymentTerms && (
            <span>
              Pago:{' '}
              <strong>
                {SUPPLIER_PAYMENT_TERMS_LABELS[card.paymentTerms]}
              </strong>
            </span>
          )}
        </div>

        {card.returnableSummaryLabel && (
          <div className="supplier-meta-line">
            <span>Envases vacíos: </span>
            <strong className="tabular-nums">
              {card.returnableSummaryLabel}
            </strong>
          </div>
        )}

        <div className="supplier-meta-line">
          {card.lastPurchaseAt ? (
            <>
              <span>Última factura: </span>
              <strong className="tabular-nums">
                {card.lastInvoiceNumber
                  ? `${DOCUMENT_TYPE_LABELS[card.lastDocumentType ?? 'none']} #${card.lastInvoiceNumber} · `
                  : ''}
                {formatChileShortDateTime(card.lastPurchaseAt)}
              </strong>
            </>
          ) : (
            <span className="cell-subtext">Sin facturas registradas aún</span>
          )}
        </div>

        <div className="supplier-card-actions">
          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() =>
              onStartNewOrder(
                card.supplierName,
                card.lowStockProductIds.length > 0
                  ? card.lowStockProductIds
                  : undefined
              )
            }
          >
            Armar pedido
            {card.lowStockCount > 0 ? ` (${card.lowStockCount})` : ''}
          </button>

          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => onStartNewInvoice(card.supplierName)}
          >
            Recibir factura
          </button>

          <button
            type="button"
            className={`btn btn--sm ${
              isFiltered ? 'btn--secondary' : 'btn--ghost'
            }`}
            onClick={() => handleFilterBySupplier(card.supplierName)}
          >
            {isFiltered ? 'Viendo facturas' : 'Ver facturas'}
          </button>

          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => handleOpenEditSupplier(card)}
            title="Editar días, pedido mínimo, contacto y pago"
          >
            <PencilIcon size={13} />
            <span>Ficha</span>
          </button>

          {card.returnablePoolsCount > 0 && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onOpenReturnables}
            >
              Envases
            </button>
          )}

          {isBreadSupplier && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onOpenBreadModal}
            >
              Precio / A4
            </button>
          )}

          {isFeriaSupplier && onOpenFeriaModal && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={onOpenFeriaModal}
            >
              Feria / Precios
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <>
      <div
        className="metric-strip metric-strip--4"
        aria-label="Resumen de proveedores y facturas"
      >
        <div className="metric-cell metric-cell--brand">
          <span className="kpi-label">Proveedores activos</span>
          <strong className="kpi-value tabular-nums">
            {overview ? overview.totals.suppliersCount : '—'}
          </strong>
          <span className="kpi-card-hint tabular-nums">
            {overview?.totals.orderTodayCount ?? 0} piden hoy ·{' '}
            {overview?.totals.deliveryTodayCount ?? 0} llegan hoy
          </span>
        </div>

        <button
          type="button"
          className={`metric-cell metric-cell--interactive ${
            (overview?.totals.pendingInvoicesCount ?? 0) > 0
              ? 'metric-cell--warning'
              : 'metric-cell--success'
          }`}
          onClick={() =>
            setStatusFilter((prev) => (prev === 'pending' ? '' : 'pending'))
          }
        >
          <span className="kpi-label">Facturas por pagar</span>
          <strong className="kpi-value tabular-nums">
            {formatClp(overview?.totals.pendingAmountClp ?? 0)}
          </strong>
          <span className="kpi-card-hint tabular-nums">
            {overview?.totals.pendingInvoicesCount ?? 0} pendientes
            {(overview?.totals.overdueInvoicesCount ?? 0) > 0
              ? ` · ${overview?.totals.overdueInvoicesCount} vencida(s)`
              : ''}
          </span>
        </button>

        <button
          type="button"
          className="metric-cell metric-cell--interactive"
          onClick={() =>
            setQuickFilter((prev) =>
              prev === 'in_transit' ? 'all' : 'in_transit'
            )
          }
        >
          <span className="kpi-label">Pedidos en camino</span>
          <strong className="kpi-value tabular-nums">
            {overview?.totals.activeOrdersCount ?? 0}
          </strong>
          <span className="kpi-card-hint">Enviados esperando camión</span>
        </button>

        <button
          type="button"
          className="metric-cell metric-cell--interactive"
          onClick={() =>
            setQuickFilter((prev) =>
              prev === 'low_stock' ? 'all' : 'low_stock'
            )
          }
        >
          <span className="kpi-label">Productos por reponer</span>
          <strong className="kpi-value tabular-nums">
            {overview?.totals.lowStockProductsCount ?? 0}
          </strong>
          <span className="kpi-card-hint">Stock igual o bajo mínimo</span>
        </button>
      </div>

      {errorMessage && (
        <div className="sheet-alert-wrap">
          <div className="alert alert--error" role="alert">
            {errorMessage}
          </div>
        </div>
      )}

      <div className="sheet-band">
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Directorio de proveedores</h3>
            <p className="panel-subtitle">
              Administre sus distribuidores de bebidas, confites, lácteos,
              abarrotes, feria, panadería y aseo con sus criterios reales de
              pedido.
            </p>
          </div>
          <div className="invoice-card-buttons">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={handleOpenCreateSupplier}
            >
              <PlusIcon size={15} />
              <span>Nuevo proveedor</span>
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => onStartNewInvoice(null)}
            >
              <PlusIcon size={15} />
              <span>Recibir factura</span>
            </button>
          </div>
        </div>

        <div className="sup-toolbar">
          <div className="cal-search-wrap">
            <SearchIcon size={15} />
            <input
              type="text"
              className="cal-search-input"
              value={supplierSearch}
              onChange={(e) => setSupplierSearch(e.target.value)}
              placeholder="Buscar proveedor, contacto o rubro…"
              aria-label="Buscar proveedor"
            />
          </div>

          <select
            className="input sup-cat-select"
            value={categoryFilter}
            aria-label="Filtrar por rubro"
            onChange={(e) =>
              setCategoryFilter(e.target.value as SupplierCategory | 'all')
            }
          >
            <option value="all">Todos los rubros</option>
            {SUPPLIER_CATEGORY_LIST.map((cat) => (
              <option key={cat} value={cat}>
                {SUPPLIER_CATEGORY_LABELS[cat]}
              </option>
            ))}
          </select>

          <div className="filter-pills" role="group" aria-label="Filtros rápidos">
            {(
              [
                ['all', 'Todos'],
                ['order_today', 'Pedir hoy'],
                ['delivery_today', 'Llega hoy'],
                ['low_stock', 'Con faltantes'],
                ['pending_payment', 'Por pagar'],
                ['in_transit', 'En camino'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={`chip-btn chip-btn--sm ${
                  quickFilter === value ? 'chip-btn--active' : ''
                }`}
                onClick={() => setQuickFilter(value)}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {isLoadingOverview && !overview ? (
          <p className="empty-inline">Cargando proveedores…</p>
        ) : filteredSuppliers.length === 0 ? (
          <EmptyState
            icon={<ReceiptIcon size={20} />}
            title="Sin proveedores en este filtro"
            description="Pruebe limpiando los filtros o cree un nuevo proveedor con sus días de pedido y reparto."
            actionLabel="Mostrar todos"
            actionTone="secondary"
            onAction={() => {
              setSupplierSearch('');
              setCategoryFilter('all');
              setQuickFilter('all');
            }}
            compact
          />
        ) : (
          <div className="suppliers-grid">
            {filteredSuppliers.map(renderSupplierCard)}
          </div>
        )}
      </div>

      <div
        id="suppliers-invoices-section"
        className="sheet-band"
        aria-label="Historial de facturas y compras"
      >
        <div className="sheet-section-header sheet-section-header--tight">
          <div>
            <h3 className="panel-heading">Facturas, guías y compras</h3>
            <p className="panel-subtitle">
              Busque por N° de factura, proveedor o producto.
            </p>
          </div>
        </div>

        <div className="filter-band-row">
          <input
            type="search"
            className="input catalog-search"
            value={invoiceQuery}
            onChange={(event) => setInvoiceQuery(event.target.value)}
            placeholder="Buscar por N° de factura, proveedor o producto…"
            aria-label="Buscar facturas"
          />

          <div className="filter-pills" role="group" aria-label="Estado de pago">
            <button
              type="button"
              className={`chip-btn ${statusFilter === '' ? 'chip-btn--active' : ''}`}
              onClick={() => setStatusFilter('')}
            >
              Todas
            </button>
            <button
              type="button"
              className={`chip-btn ${statusFilter === 'pending' ? 'chip-btn--active' : ''}`}
              onClick={() => setStatusFilter('pending')}
            >
              Por pagar
            </button>
            <button
              type="button"
              className={`chip-btn ${statusFilter === 'paid' ? 'chip-btn--active' : ''}`}
              onClick={() => setStatusFilter('paid')}
            >
              Pagadas
            </button>
          </div>

          {supplierFilter && (
            <button
              type="button"
              className="chip-btn chip-btn--active"
              onClick={() => setSupplierFilter('')}
            >
              Proveedor: {supplierFilter} ×
            </button>
          )}
        </div>

        {isLoadingInvoices && invoices.length === 0 ? (
          <p className="empty-inline">Cargando facturas…</p>
        ) : invoices.length === 0 ? (
          <EmptyState
            icon={<ReceiptIcon size={22} />}
            title="Sin facturas que mostrar"
            description="Cada factura, guía o compra que reciba quedará ordenada aquí con su N° de documento y fecha de vencimiento."
            actionLabel="Recibir primera factura"
            onAction={() =>
              onStartNewInvoice(supplierFilter !== '' ? supplierFilter : null)
            }
            compact
          />
        ) : (
          <div className="invoice-list">
            {invoices.map((invoice) => {
              const isExpanded = expandedBatchId === invoice.batchId;
              const effectiveGrandTotal =
                invoice.grandTotalClp ?? invoice.linesTotalClp;
              const shippingTotal = invoice.shippingTotalClp ?? 0;
              const diffClp =
                invoice.invoiceTotalClp !== null
                  ? effectiveGrandTotal - invoice.invoiceTotalClp
                  : 0;
              const hasDiff =
                invoice.invoiceTotalClp !== null && diffClp !== 0;

              return (
                <article
                  key={invoice.batchId}
                  className={`invoice-card ${
                    invoice.isOverdue
                      ? 'invoice-card--overdue'
                      : invoice.paymentStatus === 'pending'
                        ? 'invoice-card--pending'
                        : ''
                  }`}
                >
                  <div className="invoice-card-main">
                    <div className="invoice-card-info">
                      <div className="invoice-card-title-row">
                        <strong className="invoice-card-supplier">
                          {invoice.supplierName ?? 'Sin proveedor'}
                        </strong>
                        {invoice.invoiceNumber ? (
                          <span className="pill pill--mono">
                            {DOCUMENT_TYPE_LABELS[invoice.documentType]}{' '}
                            #{invoice.invoiceNumber}
                          </span>
                        ) : invoice.documentType !== 'none' ? (
                          <span className="pill pill--neutral">
                            {DOCUMENT_TYPE_LABELS[invoice.documentType]}
                          </span>
                        ) : null}
                        <span
                          className={`pill ${
                            invoice.isOverdue
                              ? 'pill--danger'
                              : invoice.paymentStatus === 'pending'
                                ? 'pill--warning'
                                : 'pill--success'
                          }`}
                        >
                          {invoice.isOverdue
                            ? 'Vencida'
                            : invoice.paymentStatus === 'pending'
                              ? 'Por pagar'
                              : invoice.paymentMethod
                                ? `Pagada · ${PAYMENT_METHOD_LABELS[invoice.paymentMethod] ?? invoice.paymentMethod}`
                                : 'Pagada'}
                        </span>
                        {invoice.paymentStatus === 'pending' &&
                          invoice.dueDate && (
                            <span
                              className={`pill tabular-nums ${
                                invoice.isOverdue
                                  ? 'pill--danger'
                                  : 'pill--info'
                              }`}
                            >
                              Vence: {invoice.dueDate}
                            </span>
                          )}
                        {shippingTotal > 0 && (
                          <span className="pill pill--info tabular-nums">
                            Despacho: {formatClp(shippingTotal)}
                          </span>
                        )}
                        {hasDiff && (
                          <span className="pill pill--danger tabular-nums">
                            Dif. papel: {diffClp > 0 ? '+' : ''}
                            {formatClp(diffClp)}
                          </span>
                        )}
                      </div>
                      <span className="cell-subtext tabular-nums">
                        {formatChileShortDateTime(invoice.purchasedAt)} ·{' '}
                        {invoice.itemCount}{' '}
                        {invoice.itemCount === 1 ? 'producto' : 'productos'} ·{' '}
                        {invoice.operatorName}
                        {invoice.note ? ` · ${invoice.note}` : ''}
                      </span>
                    </div>

                    <div className="invoice-card-right">
                      <strong className="invoice-card-total tabular-nums">
                        {formatClp(effectiveGrandTotal)}
                      </strong>
                      <div className="invoice-card-buttons">
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={() => handleRepeatInvoice(invoice)}
                        >
                          Repetir en factura
                        </button>
                        {invoice.paymentStatus === 'pending' && (
                          <button
                            type="button"
                            className="btn btn--success btn--sm"
                            onClick={() => handleOpenPayModal(invoice)}
                          >
                            Marcar pagada
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() =>
                            setExpandedBatchId((prev) =>
                              prev === invoice.batchId ? null : invoice.batchId
                            )
                          }
                        >
                          {isExpanded ? 'Ocultar ▴' : 'Ver detalle ▾'}
                        </button>
                      </div>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="invoice-card-detail">
                      <table className="catalog-table catalog-table--compact">
                        <thead>
                          <tr>
                            <th>Producto</th>
                            <th className="col-num">Cantidad</th>
                            <th className="col-num">Costo unit.</th>
                            <th className="col-num">Total línea</th>
                          </tr>
                        </thead>
                        <tbody>
                          {invoice.items.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.productName}</strong>
                                {item.note && (
                                  <div className="cell-subtext">{item.note}</div>
                                )}
                              </td>
                              <td className="col-num tabular-nums">
                                {formatStockAmount(
                                  item.grams ?? item.quantity ?? 0,
                                  item.pricingMode
                                )}
                              </td>
                              <td className="col-num tabular-nums">
                                {formatClp(item.computedUnitCostClp)}
                              </td>
                              <td className="col-num tabular-nums">
                                <strong>{formatClp(item.totalCostClp)}</strong>
                                {(item.shippingCostClp ?? 0) > 0 && (
                                  <div className="cell-subtext">
                                    +{formatClp(item.shippingCostClp ?? 0)} flete
                                  </div>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        {shippingTotal > 0 && (
                          <tfoot>
                            <tr className="table-totals-row">
                              <td colSpan={3}>
                                <strong>
                                  Despacho / flete (Total factura:{' '}
                                  {formatClp(effectiveGrandTotal)})
                                </strong>
                              </td>
                              <td className="col-num tabular-nums">
                                <strong>{formatClp(shippingTotal)}</strong>
                              </td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>

      <SupplierFormModal
        open={supplierModalOpen}
        editingSupplier={editingSupplier}
        busy={isSavingSupplier}
        onSave={handleSaveSupplier}
        onClose={() => {
          if (!isSavingSupplier) {
            setSupplierModalOpen(false);
            setEditingSupplier(null);
          }
        }}
      />

      {payTarget && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={() => {
            if (!isPaying) setPayTarget(null);
          }}
        >
          <div
            ref={payDialogRef}
            className="modal-card modal-card--narrow"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mark-invoice-paid-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="mark-invoice-paid-title" className="modal-title">
                Marcar factura pagada
              </h2>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setPayTarget(null)}
                disabled={isPaying}
              >
                Cerrar
              </button>
            </div>

            <div className="form-stack">
              {payError && (
                <div className="alert alert--error" role="alert">
                  {payError}
                </div>
              )}

              <p className="panel-subtitle">
                <strong>{payTarget.supplierName ?? 'Proveedor'}</strong>
                {payTarget.invoiceNumber
                  ? ` · ${DOCUMENT_TYPE_LABELS[payTarget.documentType]} #${payTarget.invoiceNumber}`
                  : ''}
                {' · '}
                <strong className="tabular-nums">
                  {formatClp(payTarget.grandTotalClp ?? payTarget.linesTotalClp)}
                </strong>
              </p>

              <div className="field">
                <span className="field-label">¿Cómo se pagó?</span>
                <div className="segmented-control">
                  <button
                    type="button"
                    className={`segmented-btn ${
                      payMethod === 'transfer' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setPayMethod('transfer')}
                    disabled={isPaying}
                  >
                    Transferencia
                  </button>
                  <button
                    type="button"
                    className={`segmented-btn ${
                      payMethod === 'cash' ? 'segmented-btn--active' : ''
                    }`}
                    onClick={() => setPayMethod('cash')}
                    disabled={isPaying}
                  >
                    Efectivo
                  </button>
                </div>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => setPayTarget(null)}
                  disabled={isPaying}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  className="btn btn--success"
                  onClick={() => void handleConfirmPay()}
                  disabled={isPaying}
                >
                  {isPaying ? 'Guardando…' : 'Confirmar pago'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
