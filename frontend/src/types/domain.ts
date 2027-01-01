export type ProductCategory = string;

export type CategoryIconKey =
  | 'bread'
  | 'produce'
  | 'fruit'
  | 'drink'
  | 'candy'
  | 'groceries'
  | 'toy'
  | 'electronics'
  | 'cosmetics'
  | 'snack'
  | 'cleaning'
  | 'general';

export type CategoryColorToken =
  | 'sky'
  | 'cerulean'
  | 'mint'
  | 'sage'
  | 'amber'
  | 'coral'
  | 'berry'
  | 'lavender'
  | 'slate';

export interface StoreCategory {
  slug: string;
  name: string;
  iconKey: CategoryIconKey;
  colorToken: CategoryColorToken;
  isPerishable: boolean;
  sortOrder: number;
  isSystem: boolean;
  productCount: number;
  archivedProductCount: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface CreateCategoryPayload {
  operatorId: number;
  name: string;
  iconKey: CategoryIconKey;
  colorToken: CategoryColorToken;
  isPerishable: boolean;
  sortOrder?: number;
}

export interface UpdateCategoryPayload {
  operatorId: number;
  name?: string;
  iconKey?: CategoryIconKey;
  colorToken?: CategoryColorToken;
  isPerishable?: boolean;
  sortOrder?: number;
}

export type SelectablePricingMode = 'unit' | 'weight_g' | 'bundle';

export type PricingMode = SelectablePricingMode | 'pan';

export type PaymentMethod = 'cash' | 'transfer' | 'card' | 'fiado' | 'mixed';

export type FiadoPaymentMethod = 'cash' | 'transfer' | 'card';

export interface PaymentBreakdownPayload {
  cashClp?: number;
  transferClp?: number;
  cardClp?: number;
  fiadoClp?: number;
}

export type CashMovementType = 'cash_in' | 'withdrawal' | 'expense';

export type CashMovementCategory =
  | 'sencillo'
  | 'retiro_caja'
  | 'luz_agua_gas'
  | 'arriendo'
  | 'bolsas_insumos'
  | 'aseo'
  | 'flete_pasaje'
  | 'mantencion'
  | 'personal'
  | 'otro';

export type FiadoEntryType = 'charge' | 'payment' | 'adjustment';

export type PurchaseSourceType = 'wholesale' | 'feria' | 'panaderia';

export type MermaReason = 'podrido' | 'vencido' | 'danado' | 'otro';

export interface Operator {
  id: number;
  name: string;
  active: boolean;
  createdAt: string;
}

export interface CreateOperatorPayload {
  operatorId: number;
  name: string;
  pin: string;
}

export interface UpdateOperatorPayload {
  operatorId: number;
  name?: string;
  pin?: string;
}

export interface UpdateOperatorStatusPayload {
  operatorId: number;
  active: boolean;
}

export type FiadoClientType =
  | 'vecino'
  | 'familia'
  | 'adulto_mayor'
  | 'trabajador'
  | 'negocio';

export interface Product {
  id: number;
  name: string;
  barcode: string | null;
  packBarcode?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  salePriceClp: number;
  costClp: number;
  stockAmount: number;
  minStockAmount: number | null;
  supplierName: string | null;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  defaultPackSize: number | null;
  packSalePriceClp?: number | null;
  packLabel?: string | null;
  imageFilename?: string | null;
  imageUrl?: string | null;
  quickAccess: boolean;
  active: boolean;
  usesBreadPricing?: boolean;
  returnableTypeId?: number | null;
  nextExpiryDate?: string | null;
  expiryAlertDays?: number;
  wholesaleMinQty?: number | null;
  wholesalePriceClp?: number | null;
  updatedByOperatorId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPayload {
  name: string;
  barcode: string | null;
  packBarcode?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  salePriceClp: number;
  costClp: number;
  minStockAmount?: number | null;
  initialStockAmount?: number | null;
  supplierName?: string | null;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  defaultPackSize?: number | null;
  packSalePriceClp?: number | null;
  packLabel?: string | null;
  quickAccess: boolean;
  active: boolean;
  usesBreadPricing?: boolean;
  returnableTypeId?: number | null;
  nextExpiryDate?: string | null;
  expiryAlertDays?: number;
  wholesaleMinQty?: number | null;
  wholesalePriceClp?: number | null;
  operatorId?: number | null;
}

export interface SaleRecord {
  id: number;
  productId: number | null;
  isMisc?: boolean;
  productName: string;
  pricingMode: PricingMode;
  unitSalePriceClp: number;
  unitCostClp: number;
  quantity: number | null;
  bonusQuantity?: number;
  grams: number | null;
  soldAsPack?: boolean;
  packCount?: number | null;
  packSizeSnapshot?: number | null;
  totalClp: number;
  totalCostClp: number;
  discountClp?: number;
  discountReason?: string | null;
  returnableDepositClp?: number;
  returnableBottlesReturned?: number;
  returnableBottlesCharged?: number;
  paymentMethod: PaymentMethod;
  cashAmountClp?: number;
  transferAmountClp?: number;
  cardAmountClp?: number;
  fiadoAmountClp?: number;
  operatorId: number | null;
  operatorName: string | null;
  fiadoCustomerId: number | null;
  fiadoCustomerName: string | null;
  checkoutId?: string | null;
  soldAt: string;
  voidedAt?: string | null;
  voidedByOperatorId?: number | null;
  voidedByOperatorName?: string | null;
  voidReason?: string | null;
}

export interface RecentSalesResponse {
  businessDate: string;
  timeZone: string;
  today: {
    salesCount: number;
    checkoutCount?: number;
    voidedCount?: number;
    totalClp: number;
    cashTotalClp: number;
    transferTotalClp?: number;
    cardTotalClp?: number;
    fiadoTotalClp: number;
  };
  sales: SaleRecord[];
}

export interface CheckoutCatalogItemPayload {
  isMisc?: false;
  productId: number;
  quantity?: number;
  grams?: number;
  requestedClp?: number;
  sellAsPack?: boolean;
  missingReturnableBottles?: number;
}

export interface CheckoutMiscItemPayload {
  isMisc: true;
  amountClp: number;
  miscDescription?: string | null;
}

export type CheckoutItemPayload =
  | CheckoutCatalogItemPayload
  | CheckoutMiscItemPayload;

export interface CheckoutPayload {
  operatorId: number;
  paymentMethod: PaymentMethod;
  paymentBreakdown?: PaymentBreakdownPayload | null;
  customerId?: number | null;
  confirmOverLimit?: boolean;
  discountClp?: number;
  discountReason?: string | null;
  items: CheckoutItemPayload[];
}

export interface VoidSalePayload {
  operatorId: number;
  checkoutId?: string | null;
  saleId?: number | null;
  reason: string;
}

export interface VoidSaleResponse {
  voidedSales: SaleRecord[];
  voidedCount: number;
  restoredProductStocks: UpdatedProductStock[];
  fiadoEntry: FiadoLedgerEntry | null;
  customer: FiadoCustomer | null;
  returnableTypes?: ReturnableBottleType[];
}

export interface UpdatedProductStock {
  productId: number;
  stockAmount: number;
}

export interface OverCreditLimitDetails {
  customerId: number;
  customerName: string;
  currentBalanceClp: number;
  creditLimitClp: number;
  cartTotalClp: number;
  projectedBalanceClp: number;
}

export interface FiadoCustomer {
  id: number;
  name: string;
  nicknameOrNote: string | null;
  phone: string | null;
  creditLimitClp: number | null;
  clientType?: FiadoClientType;
  authorizedBuyers?: string | null;
  paymentDayNote?: string | null;
  active: boolean;
  createdAt: string;
  currentBalanceClp: number;
  overCreditLimit: boolean;
  lastPaymentAt: string | null;
  daysSinceLastPayment: number | null;
  oldestUnpaidAt: string | null;
  daysUnpaid: number;
  lastActivityAt: string | null;
  entryCount: number;
}

export interface FiadoCustomerPayload {
  operatorId: number;
  name: string;
  nicknameOrNote: string | null;
  phone: string | null;
  creditLimitClp: number | null;
  clientType?: FiadoClientType;
  authorizedBuyers?: string | null;
  paymentDayNote?: string | null;
  active: boolean;
}

export interface FiadoLedgerSaleSummary {
  productName: string;
  pricingMode: PricingMode;
  quantity: number | null;
  bonusQuantity?: number;
  grams: number | null;
}

export interface FiadoLedgerSaleItem {
  id: number;
  isMisc: boolean;
  productName: string;
  pricingMode: PricingMode;
  quantity: number | null;
  bonusQuantity?: number;
  grams: number | null;
  soldAsPack?: boolean;
  packCount?: number | null;
  packSizeSnapshot?: number | null;
  totalClp: number;
}

export interface FiadoLedgerEntry {
  id: number;
  customerId: number;
  entryType: FiadoEntryType;
  paymentMethod?: FiadoPaymentMethod;
  amountClp: number;
  runningBalanceClp: number;
  saleId: number | null;
  saleSummary: FiadoLedgerSaleSummary | null;
  saleItems?: FiadoLedgerSaleItem[];
  operatorId: number;
  operatorName: string;
  note: string | null;
  createdAt: string;
}

export interface FiadoLedgerResponse {
  customer: FiadoCustomer;
  entries: FiadoLedgerEntry[];
}

export interface CreateFiadoEntryPayload {
  customerId: number;
  operatorId: number;
  entryType: 'payment' | 'adjustment';
  paymentMethod?: FiadoPaymentMethod;
  amountClp: number;
  note: string | null;
}

export interface CreateFiadoEntryResponse {
  entry: FiadoLedgerEntry;
  customer: FiadoCustomer;
}

export interface CheckoutResponse {
  sales: SaleRecord[];
  subtotalClp?: number;
  discountClp?: number;
  totalClp: number;
  itemCount: number;
  fiadoEntry: FiadoLedgerEntry | null;
  customer: FiadoCustomer | null;
  updatedProductStocks: UpdatedProductStock[];
  returnableTypes?: ReturnableBottleType[];
}

export type PurchaseDocumentType = 'factura' | 'guia' | 'boleta' | 'none';
export type PurchasePaymentStatus = 'paid' | 'pending';
export type PurchasePaymentMethod = 'cash' | 'transfer' | 'credit';

export interface PurchaseRecord {
  id: number;
  purchaseBatchId?: string | null;
  productId: number;
  productName: string;
  productCategory: ProductCategory | null;
  pricingMode: PricingMode;
  sourceType: PurchaseSourceType;
  supplierName: string | null;
  documentType?: PurchaseDocumentType;
  invoiceNumber?: string | null;
  invoiceTotalClp?: number | null;
  paymentStatus?: PurchasePaymentStatus;
  paymentMethod?: PurchasePaymentMethod | null;
  paidAt?: string | null;
  paidByOperatorId?: number | null;
  quantity: number | null;
  bonusQuantity?: number;
  grams: number | null;
  totalCostClp: number;
  shippingCostClp?: number;
  computedUnitCostClp: number;
  costUpdated: boolean;
  operatorId: number;
  operatorName: string;
  note: string | null;
  purchasedAt: string;
}

export interface CreatePurchasePayload {
  operatorId: number;
  productId: number;
  sourceType: PurchaseSourceType;
  supplierName: string | null;
  quantity?: number;
  grams?: number;
  totalCostClp: number;
  updateProductCost: boolean;
  note: string | null;
  documentType?: PurchaseDocumentType;
  invoiceNumber?: string | null;
  invoiceTotalClp?: number | null;
  paymentStatus?: PurchasePaymentStatus;
  paymentMethod?: PurchasePaymentMethod | null;
  dueDate?: string | null;
}

export interface CreatePurchaseResponse {
  purchase: PurchaseRecord;
  product: Product;
}

export interface BatchPurchaseItemPayload {
  productId: number;
  packs?: number;
  bonusPacks?: number;
  unitsPerPack?: number;
  packCostClp?: number;
  quantity?: number;
  bonusQuantity?: number;
  grams?: number;
  totalCostClp?: number;
  updateProductCost?: boolean;
  newSalePriceClp?: number | null;
  note?: string | null;
}

export interface BatchReturnableExchangePayload {
  returnableTypeId: number;
  bottlesExchanged: number;
}

export interface CreateBatchPurchasePayload {
  operatorId: number;
  sourceType: PurchaseSourceType;
  supplierName: string | null;
  note: string | null;
  updateProductCost?: boolean;
  documentType?: PurchaseDocumentType;
  invoiceNumber?: string | null;
  invoiceTotalClp?: number | null;
  paymentStatus?: PurchasePaymentStatus;
  paymentMethod?: PurchasePaymentMethod | null;
  dueDate?: string | null;
  items: BatchPurchaseItemPayload[];
  returnableExchanges?: BatchReturnableExchangePayload[];
  shippingCostClp?: number;
  prorateShippingIntoCost?: boolean;
  sourceOrderId?: number | null;
}

export interface CreateBatchPurchaseResponse {
  purchaseBatchId?: string;
  documentType?: PurchaseDocumentType;
  invoiceNumber?: string | null;
  invoiceTotalClp?: number | null;
  paymentStatus?: PurchasePaymentStatus;
  paymentMethod?: PurchasePaymentMethod | null;
  dueDate?: string | null;
  sourceOrderId?: number | null;
  purchases: PurchaseRecord[];
  updatedProducts: Product[];
  totalCostClp: number;
  shippingTotalClp?: number;
  grandTotalClp?: number;
  itemCount: number;
  returnableTypes?: ReturnableBottleType[];
}

export interface SupplierInvoiceSummary {
  batchId: string;
  purchasedAt: string;
  supplierName: string | null;
  sourceType: PurchaseSourceType;
  documentType: PurchaseDocumentType;
  invoiceNumber: string | null;
  invoiceTotalClp: number | null;
  linesTotalClp: number;
  shippingTotalClp: number;
  grandTotalClp: number;
  paymentStatus: PurchasePaymentStatus;
  paymentMethod: PurchasePaymentMethod | null;
  paidAt: string | null;
  dueDate?: string | null;
  isOverdue?: boolean;
  daysUntilDue?: number | null;
  operatorId: number;
  operatorName: string;
  note: string | null;
  itemCount: number;
  totalUnits: number;
  items: PurchaseRecord[];
}

export type SupplierCategory =
  | 'beverages'
  | 'confectionery'
  | 'dairy_cold'
  | 'groceries'
  | 'produce'
  | 'bakery'
  | 'cleaning'
  | 'other';

export type SupplierOrderChannel =
  | 'whatsapp'
  | 'presales'
  | 'web_portal'
  | 'phone'
  | 'in_person';

export type SupplierPaymentTerms =
  | 'cash_on_delivery'
  | 'transfer'
  | 'credit_7d'
  | 'credit_15d'
  | 'credit_30d'
  | 'prepaid';

export type SupplierWeekday =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun';

export interface SupplierProfile {
  id: number;
  name: string;
  category: SupplierCategory;
  orderChannel: SupplierOrderChannel;
  contactName: string | null;
  phone: string | null;
  orderDays: SupplierWeekday[];
  deliveryDays: SupplierWeekday[];
  minOrderClp: number | null;
  paymentTerms: SupplierPaymentTerms;
  defaultSourceType: PurchaseSourceType;
  isPinned: boolean;
  notes: string | null;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SupplierPayload {
  operatorId: number;
  name: string;
  category: SupplierCategory;
  orderChannel: SupplierOrderChannel;
  contactName: string | null;
  phone: string | null;
  orderDays: SupplierWeekday[];
  deliveryDays: SupplierWeekday[];
  minOrderClp: number | null;
  paymentTerms: SupplierPaymentTerms;
  defaultSourceType: PurchaseSourceType;
  isPinned: boolean;
  notes: string | null;
  active?: boolean;
}

export type SupplierOrderStatus =
  | 'draft'
  | 'sent'
  | 'received'
  | 'cancelled';

export interface SupplierOrderItem {
  id: number;
  orderId: number;
  productId: number;
  productName: string;
  pricingMode: PricingMode;
  packsCount: number | null;
  bonusPacks?: number;
  unitsPerPack: number | null;
  requestedQuantity: number | null;
  bonusQuantity?: number;
  requestedGrams: number | null;
  estimatedUnitCostClp: number;
  estimatedLineTotalClp: number;
  note: string | null;
  returnableTypeId: number | null;
}

export interface SupplierOrder {
  id: number;
  supplierId: number | null;
  supplierName: string;
  status: SupplierOrderStatus;
  orderChannel: SupplierOrderChannel;
  expectedDeliveryDate: string | null;
  minOrderClpSnapshot: number | null;
  estimatedTotalClp: number;
  notes: string | null;
  linkedPurchaseBatchId: string | null;
  createdByOperatorId: number;
  createdByOperatorName: string;
  updatedByOperatorId: number;
  updatedByOperatorName: string;
  sentAt: string | null;
  receivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  itemCount: number;
  items: SupplierOrderItem[];
}

export interface SupplierOrderItemPayload {
  productId: number;
  packsCount: number | null;
  bonusPacks?: number;
  unitsPerPack: number | null;
  requestedQuantity: number | null;
  bonusQuantity?: number;
  requestedGrams: number | null;
  estimatedUnitCostClp: number;
  estimatedLineTotalClp: number;
  note: string | null;
}

export interface SupplierOrderPayload {
  operatorId: number;
  supplierId: number | null;
  supplierName: string;
  status: 'draft' | 'sent';
  orderChannel: SupplierOrderChannel;
  expectedDeliveryDate: string | null;
  notes: string | null;
  items: SupplierOrderItemPayload[];
}

export interface SupplierOrderSuggestionItem {
  productId: number;
  productName: string;
  brand: string | null;
  formatLabel: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  supplierName: string | null;
  currentStock: number;
  minStock: number;
  inTransitAmount: number;
  costClp: number;
  salePriceClp: number;
  defaultPackSize: number | null;
  returnableTypeId: number | null;
  avgDailySales: number;
  daysOfCover: number | null;
  needsRestock: boolean;
  isBelowMin: boolean;
  suggestedPacks: number | null;
  suggestedQuantity: number | null;
  suggestedGrams: number | null;
  estimatedCostClp: number;
}

export interface SupplierOrderSuggestionsResponse {
  supplierName: string | null;
  targetDays: number;
  supplier: SupplierProfile | null;
  returnables: ReturnableBottleType[];
  items: SupplierOrderSuggestionItem[];
}

export interface SupplierOverviewCard {
  supplierId?: number | null;
  supplierName: string;
  normalizedKey: string;
  isCoreDistributor: boolean;
  isPinned?: boolean;
  category?: SupplierCategory;
  orderChannel?: SupplierOrderChannel;
  contactName?: string | null;
  phone?: string | null;
  orderDays?: SupplierWeekday[];
  deliveryDays?: SupplierWeekday[];
  isOrderDayToday?: boolean;
  isDeliveryDayToday?: boolean;
  minOrderClp?: number | null;
  paymentTerms?: SupplierPaymentTerms;
  defaultSourceType?: PurchaseSourceType;
  notes?: string | null;
  active?: boolean;
  productsCount: number;
  lowStockCount: number;
  lowStockProductIds: number[];
  activeOrdersCount?: number;
  activeOrdersTotalClp?: number;
  totalEmptyBottles: number;
  completeCrates: number;
  returnablePoolsCount: number;
  returnableSummaryLabel: string | null;
  spend30dClp: number;
  deliveries30dCount: number;
  pendingInvoicesCount: number;
  overdueInvoicesCount?: number;
  pendingAmountClp: number;
  lastPurchaseAt: string | null;
  lastInvoiceNumber: string | null;
  lastDocumentType: PurchaseDocumentType | null;
}

export interface SuppliersOverviewResponse {
  suppliers: SupplierOverviewCard[];
  totals: {
    suppliersCount: number;
    pendingInvoicesCount: number;
    overdueInvoicesCount?: number;
    pendingAmountClp: number;
    activeOrdersCount?: number;
    orderTodayCount?: number;
    deliveryTodayCount?: number;
    lowStockProductsCount: number;
  };
}

export interface MarkInvoicePaidPayload {
  operatorId: number;
  paymentMethod: 'cash' | 'transfer';
}

export interface BulkPriceUpdateItemPayload {
  productId: number;
  salePriceClp: number;
  costClp?: number;
}

export interface BulkPriceUpdatePayload {
  operatorId: number;
  items: BulkPriceUpdateItemPayload[];
}

export interface BulkPriceUpdateResponse {
  updatedCount: number;
  products: Product[];
}

export interface MermaRecord {
  id: number;
  productId: number;
  productName: string;
  productCategory: ProductCategory | null;
  pricingMode: PricingMode;
  quantity: number | null;
  bonusQuantity?: number;
  grams: number | null;
  unitCostClp: number;
  totalCostClp: number;
  reason: MermaReason;
  note: string | null;
  operatorId: number;
  operatorName: string;
  loggedAt: string;
}

export interface CreateMermaPayload {
  operatorId: number;
  productId: number;
  quantity?: number;
  grams?: number;
  reason: MermaReason;
  note: string | null;
}

export interface CreateMermaResponse {
  merma: MermaRecord;
  product: Product;
}

export interface StockAdjustmentRecord {
  id: number;
  productId: number;
  productName?: string | null;
  productCategory?: ProductCategory | null;
  pricingMode: PricingMode;
  previousStockAmount: number;
  deltaAmount: number;
  newStockAmount: number;
  reason: string;
  operatorId: number;
  operatorName: string;
  createdAt: string;
}

export interface CreateStockAdjustmentPayload {
  operatorId: number;
  productId: number;
  newStockAmount: number;
  reason: string;
}

export interface CreateStockAdjustmentResponse {
  adjustment: StockAdjustmentRecord;
  product: Product;
}

export interface CashMovementRecord {
  id: number;
  movementType: CashMovementType;
  category: CashMovementCategory;
  paymentMethod: FiadoPaymentMethod;
  amountClp: number;
  description: string;
  operatorId: number;
  operatorName: string;
  createdAt: string;
  voidedAt: string | null;
  voidedByOperatorId: number | null;
  voidedByOperatorName: string | null;
  voidReason: string | null;
}

export interface CreateCashMovementPayload {
  operatorId: number;
  movementType: CashMovementType;
  category: CashMovementCategory;
  paymentMethod?: FiadoPaymentMethod;
  amountClp: number;
  description: string;
}

export interface ShiftHandoverRecord {
  id: number;
  businessDate: string;
  outgoingOperatorId: number;
  outgoingOperatorName: string;
  incomingOperatorId: number | null;
  incomingOperatorName: string | null;
  expectedCashClp: number;
  countedCashClp: number;
  differenceClp: number;
  note: string | null;
  handedOverAt: string;
}

export interface CreateShiftHandoverPayload {
  operatorId: number;
  incomingOperatorId?: number | null;
  openingCashClp: number;
  countedCashClp: number;
  note?: string | null;
}

export interface CashCloseRecord {
  id: number;
  businessDate: string;
  openingCashClp: number;
  cashSalesClp: number;
  transferSalesClp?: number;
  cardSalesClp?: number;
  fiadoPaymentsClp: number;
  fiadoTransferPaymentsClp?: number;
  cashInClp?: number;
  cashOutClp?: number;
  expensesTotalClp?: number;
  returnableRefundsClp?: number;
  expectedCashClp: number;
  countedCashClp: number;
  differenceClp: number;
  fiadoChargesClp: number;
  mermaLossClp: number;
  note: string | null;
  operatorId: number;
  operatorName: string;
  closedAt: string;
}

export interface PostCloseActivitySummary {
  hasPostCloseMovements: boolean;
  cashSalesCount: number;
  cashSalesClp: number;
  transferSalesClp?: number;
  cardSalesClp?: number;
  fiadoPaymentsCount: number;
  fiadoPaymentsClp: number;
  fiadoChargesCount: number;
  fiadoChargesClp: number;
  movementsCount?: number;
  cashInClp?: number;
  cashOutClp?: number;
  mermaCount: number;
  mermaLossClp: number;
  returnableRefundsCount?: number;
  returnableRefundsClp?: number;
}

export interface CashClosePreviewResponse {
  businessDate: string;
  timeZone: string;
  cashSalesClp: number;
  cashSalesCount: number;
  transferSalesClp?: number;
  cardSalesClp?: number;
  fiadoSalesClp?: number;
  fiadoPaymentsClp: number;
  fiadoPaymentsCount: number;
  fiadoTransferPaymentsClp?: number;
  fiadoTransferPaymentsCount?: number;
  fiadoChargesClp: number;
  fiadoChargesCount: number;
  cashInClp?: number;
  cashWithdrawalsClp?: number;
  cashExpensesClp?: number;
  cashOutClp?: number;
  expensesTotalClp?: number;
  movementsCount?: number;
  mermaLossClp: number;
  mermaCount: number;
  returnableRefundsClp?: number;
  returnableRefundsCount?: number;
  alreadyClosedToday: boolean;
  existingClose: CashCloseRecord | null;
  postCloseActivity?: PostCloseActivitySummary | null;
  todayMovements?: CashMovementRecord[];
  todayHandovers?: ShiftHandoverRecord[];
}

export interface CreateCashClosePayload {
  operatorId: number;
  openingCashClp: number;
  countedCashClp: number;
  note: string | null;
}

export interface CreateCashCloseResponse {
  cashClose: CashCloseRecord;
}

export type AnalyticsDays = 7 | 30 | 90 | 365;

export interface PreviousPeriodComparison {
  startDate: string;
  endDate: string;
  hasData: boolean;
  revenueClp: number;
  trueMarginClp: number;
  mermaLossClp: number;
  checkoutCount: number;
  averageTicketClp: number;
  revenueChangePct: number | null;
  trueMarginChangePct: number | null;
  mermaChangePct: number | null;
  checkoutChangePct: number | null;
}

export interface AnalyticsInsight {
  tone: 'success' | 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
}

export interface AnalyticsTimelineBucket {
  key: string;
  label: string;
  revenueClp: number;
  trueMarginClp: number;
  mermaLossClp: number;
  salesCount: number;
}

export interface AnalyticsTimeline {
  granularity: 'day' | 'week' | 'month';
  buckets: AnalyticsTimelineBucket[];
}

export interface WeekdayPatternEntry {
  weekday: number;
  label: string;
  shortLabel: string;
  daysInSpan: number;
  activeDays: number;
  totalRevenueClp: number;
  avgRevenueClp: number;
  avgSalesCount: number;
}

export interface MarginAlertEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  supplierName: string | null;
  costClp: number;
  salePriceClp: number;
  profitClp: number;
  marginPct: number;
  severity: 'loss' | 'thin';
  suggestedPriceClp: number;
}

export interface MermaCulpritEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  supplierName: string | null;
  mermaCount: number;
  totalQuantity: number;
  totalGrams: number;
  mermaLossClp: number;
  mermaRatePct: number | null;
}

export interface WeeklyDemandEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  supplierName: string | null;
  stockAmount: number;
  avgPerWeek: number;
  suggestedTwiceWeekly: number;
  estimatedDaysOfStock: number | null;
  defaultPackSize: number | null;
  suggestedWeeklyPacks: number | null;
  revenueClp: number;
  mermaRatePct: number;
  highWasteWarning: boolean;
}

export interface WeeklyDemandGuide {
  effectiveSpanDays: number;
  feria: WeeklyDemandEntry[];
  general: WeeklyDemandEntry[];
}

export interface CategoryMarginEntry {
  category: ProductCategory;
  categoryName?: string;
  isProduce: boolean;
  salesCount: number;
  mermaCount: number;
  revenueClp: number;
  costOfGoodsClp: number;
  mermaLossClp: number;
  grossMarginClp: number;
  trueMarginClp: number;
  trueMarginPct: number | null;
  zeroCostSalesCount: number;
  zeroCostRevenueClp: number;
  catalogZeroCostSalesCount: number;
  catalogZeroCostRevenueClp: number;
  miscSalesCount: number;
  miscRevenueClp: number;
  zeroCostMermaCount: number;
  operatingExpensesClp?: number;
  netProfitClp?: number;
}

export interface MarginTotals {
  salesCount: number;
  mermaCount: number;
  revenueClp: number;
  costOfGoodsClp: number;
  mermaLossClp: number;
  grossMarginClp: number;
  trueMarginClp: number;
  trueMarginPct: number | null;
  zeroCostSalesCount: number;
  zeroCostRevenueClp: number;
  catalogZeroCostSalesCount: number;
  catalogZeroCostRevenueClp: number;
  miscSalesCount: number;
  miscRevenueClp: number;
  zeroCostMermaCount: number;
  operatingExpensesClp?: number;
  netProfitClp?: number;
}

export interface TopSellerEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  salesCount: number;
  totalRevenueClp: number;
  trueProfitClp?: number;
  trueMarginPct?: number | null;
  hasZeroCostSales?: boolean;
  totalQuantity: number;
  totalGrams: number;
}

export interface PeakHourBucket {
  hour: number;
  label: string;
  salesCount: number;
  totalClp: number;
}

export interface PaymentAndTicketSummary {
  totalRevenueClp: number;
  cashRevenueClp: number;
  transferRevenueClp?: number;
  cardRevenueClp?: number;
  fiadoRevenueClp: number;
  cashPct: number | null;
  fiadoPct: number | null;
  checkoutCount: number;
  cashCheckoutCount: number;
  fiadoCheckoutCount: number;
  lineItemsCount: number;
  averageTicketClp: number;
}

export interface SupplierPerformanceEntry {
  supplierName: string | null;
  productCount: number;
  salesCount: number;
  unitsSold: number;
  gramsSold: number;
  revenueClp: number;
  costOfGoodsClp: number;
  mermaCount: number;
  mermaLossClp: number;
  grossMarginClp: number;
  trueMarginClp: number;
  trueMarginPct: number | null;
  zeroCostSalesCount: number;
}

export interface AttributePerformanceEntry {
  label: string;
  productCount: number;
  salesCount: number;
  unitsSold: number;
  gramsSold: number;
  revenueClp: number;
  costOfGoodsClp: number;
  mermaCount: number;
  mermaLossClp: number;
  grossMarginClp: number;
  trueMarginClp: number;
  trueMarginPct: number | null;
  zeroCostSalesCount: number;
}

export interface RestockProductEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  stockAmount: number;
  effectiveMinStockAmount: number;
  isDefaultMinStock: boolean;
  defaultPackSize: number | null;
  suggestedPacks: number | null;
  status: 'negative' | 'empty' | 'low';
}

export interface RestockSupplierGroup {
  supplierName: string | null;
  itemCount: number;
  urgentCount: number;
  items: RestockProductEntry[];
}

export interface PriceCreepEntry {
  productId: number;
  productName: string;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  category: ProductCategory;
  supplierName: string | null;
  pricingMode: PricingMode;
  currentSalePriceClp: number | null;
  productActive: boolean;
  purchaseCount: number;
  earliestUnitCostClp: number;
  earliestPurchasedAt: string;
  earliestSourceType: PurchaseSourceType;
  earliestSupplierName: string | null;
  latestUnitCostClp: number;
  latestPurchasedAt: string;
  latestSourceType: PurchaseSourceType;
  latestSupplierName: string | null;
  changeClp: number;
  changePct: number | null;
}

export interface FiadoHealthOverLimitEntry {
  id: number;
  name: string;
  currentBalanceClp: number;
  creditLimitClp: number | null;
  daysUnpaid: number;
  active: boolean;
}

export interface FiadoHealthOldestNeighbor {
  id: number;
  name: string;
  currentBalanceClp: number;
  daysUnpaid: number;
  active: boolean;
}

export interface FiadoHealthSummary {
  totalReceivableClp: number;
  neighborsWithDebtCount: number;
  neighborsOverLimitCount: number;
  neighborsOverLimit: FiadoHealthOverLimitEntry[];
  oldestUnpaidDebtDays: number;
  oldestUnpaidNeighbor: FiadoHealthOldestNeighbor | null;
}

export interface InventoryCashCategoryEntry {
  category: ProductCategory;
  productCount: number;
  stockValueClp: number;
  retailValueClp: number;
  sharePct: number | null;
}

export interface InventoryCashProductEntry {
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: PricingMode;
  supplierName: string | null;
  stockAmount: number;
  costClp: number;
  salePriceClp: number;
  stockValueClp: number;
  retailValueClp: number;
  salesCount: number;
  soldAmount: number;
  revenueClp: number;
  turnoverRatio: number;
  estimatedDaysOfStock: number | null;
}

export interface InventoryCashSummary {
  totalStockValueClp: number;
  totalRetailValueClp: number;
  productsWithPositiveStockCount: number;
  positiveStockZeroCostCount: number;
  byCategory: InventoryCashCategoryEntry[];
  topTiedUpCash: InventoryCashProductEntry[];
  slowMovers: InventoryCashProductEntry[];
  fastMovers: InventoryCashProductEntry[];
}

export interface StoreAnalyticsResponse {
  days: AnalyticsDays;
  timeZone: string;
  startDate: string;
  endDate: string;
  effectiveSpanDays?: number;
  previousPeriod?: PreviousPeriodComparison;
  insights?: AnalyticsInsight[];
  timeline?: AnalyticsTimeline;
  weekdayPattern?: WeekdayPatternEntry[];
  busiestWeekday?: WeekdayPatternEntry | null;
  paymentSummary: PaymentAndTicketSummary;
  marginByCategory: CategoryMarginEntry[];
  marginTotals: MarginTotals;
  operatingExpensesClp?: number;
  netProfitClp?: number;
  marginAlerts?: MarginAlertEntry[];
  mermaCulprits?: MermaCulpritEntry[];
  weeklyDemandGuide?: WeeklyDemandGuide;
  supplierPerformance: SupplierPerformanceEntry[];
  brandPerformance?: AttributePerformanceEntry[];
  groupPerformance?: AttributePerformanceEntry[];
  restockBySupplier: RestockSupplierGroup[];
  restockTotalProducts: number;
  topSellers: {
    byRevenue: TopSellerEntry[];
    byProfit?: TopSellerEntry[];
    byUnits: TopSellerEntry[];
    byWeight: TopSellerEntry[];
  };
  peakHours: PeakHourBucket[];
  busiestHour: PeakHourBucket | null;
  priceCreep: PriceCreepEntry[];
  singlePurchaseProductCount: number;
  inventoryCash?: InventoryCashSummary;
  fiadoHealth: FiadoHealthSummary;
}

export interface BackupFileInfo {
  filename: string;
  kind?: 'manual' | 'auto';
  sizeBytes: number;
  createdAt: string;
}

export interface StorageHealthStats {
  dbSizeBytes: number;
  productsWithImageCount: number;
  productImagesCount: number;
  productImagesTotalBytes: number;
  missingImageFilesCount: number;
  manualBackupsCount: number;
  autoBackupsCount: number;
  latestAutoBackupAt: string | null;
}

export interface BackupsListResponse {
  backups: BackupFileInfo[];
  storage?: StorageHealthStats;
}

export interface CreateBackupResponse {
  backup: BackupFileInfo;
  operatorId: number;
  operatorName: string;
}

export type StoreLogoSize = 'compact' | 'normal' | 'large';

export interface StoreConfig {
  store: {
    name: string;
    subtitle: string;
    locale: string;
    timeZone: string;
    currencyCode: string;
    logoUrl: string | null;
    logoSize: StoreLogoSize;
    logoShowTitle: boolean;
  };
  thresholds: {
    lowStockUnit: number;
    lowStockGrams: number;
  };
  limits: {
    maxClpAmount: number;
    maxCartItems: number;
    maxLineQuantity: number;
    maxMiscDescriptionLength: number;
    maxGrams: number;
    maxBulkGrams: number;
    maxBulkQuantity: number;
    maxBatchPurchaseItems: number;
    pinLength: number;
    maxCustomerNameLength: number;
    maxCustomerNoteLength: number;
    maxCustomerPhoneLength: number;
    maxLedgerNoteLength: number;
    maxFiadoSummaryTemplateLength: number;
    maxFiadoPaymentPresets: number;
  };
  rounding: {
    minCoinClp: number;
    roundUpThreshold: number;
    gramsPerKilo: number;
  };
  presets: {
    gramPresets: number[];
    reverseClpPresets: number[];
    billPresets: number[];
    miscAmountPresets: number[];
    miscTagPresets: string[];
    paymentPresets: number[];
    supplierPresets: string[];
    productGroupPresets?: string[];
    formatPresets?: string[];
    packSizePresets: number[];
    stockAdjustmentReasons: string[];
  };
  fiado: {
    summaryTemplate: string;
  };
  categories: StoreCategory[];
  breadPricing: BreadPricingConfig;
  returnableTypes: ReturnableBottleType[];
  suppliers?: SupplierProfile[];
  updatedAt: string | null;
  updatedByOperatorName: string | null;
}

export type BreadCostBasis = 'unit' | 'dozen' | 'kg';

export type BreadDeliveryMode = 'kg' | 'dozen' | 'unit';

export interface BreadPricingConfig {
  salePriceUnitClp: number;
  dozenSalePriceClp: number;
  costBasis: BreadCostBasis;
  costInputClp: number;
  unitsPerKg: number;
  computedUnitCostClp: number;
  effectiveDate: string;
}

export interface BreadPriceHistoryEntry {
  id: number;
  effectiveDate: string;
  salePriceUnitClp: number;
  costBasis: BreadCostBasis;
  costInputClp: number;
  unitsPerKg: number;
  computedUnitCostClp: number;
  updatedProductsCount: number;
  note: string | null;
  operatorId: number;
  operatorName: string;
  createdAt: string;
}

export interface BreadPricingOverviewResponse {
  config: BreadPricingConfig;
  breadProducts: Product[];
  history: BreadPriceHistoryEntry[];
}

export interface UpdateBreadPricingPayload {
  operatorId: number;
  salePriceUnitClp: number;
  costBasis: BreadCostBasis;
  costInputClp: number;
  unitsPerKg: number;
  effectiveDate: string;
  productIds?: number[];
  note: string | null;
}

export interface UpdateBreadPricingResponse
  extends BreadPricingOverviewResponse {
  updatedProducts: Product[];
}

export interface BreadDeliveryPayload {
  operatorId: number;
  supplierName: string | null;
  inputMode: BreadDeliveryMode;
  unitsPerKg: number;
  rawWeightGrams?: number | null;
  dozensCount?: number | null;
  totalCostClp: number;
  updateProductCost: boolean;
  note: string | null;
  allocations: Array<{ productId: number; units: number }>;
}

export interface BreadDeliveryResponse {
  purchases: PurchaseRecord[];
  updatedProducts: Product[];
  totalUnits: number;
  totalCostClp: number;
  computedUnitCostClp: number;
}

export interface UpdateStoreSettingsPayload {
  operatorId: number;
  storeName?: string;
  storeSubtitle?: string;
  logoSize?: StoreLogoSize;
  logoShowTitle?: boolean;
  lowStockUnit?: number;
  lowStockGrams?: number;
  fiadoPaymentPresets?: number[];
  fiadoSummaryTemplate?: string;
}

export interface BootstrapResponse {
  status: 'ok';
  timestamp: string;
  database: {
    connected: boolean;
    journalMode: string;
    foreignKeys: boolean;
  };
  config: StoreConfig;
  products: Product[];
  recentSales: RecentSalesResponse;
  operators: Operator[];
  fiadoCustomers: FiadoCustomer[];
  calendarAlert?: CalendarAlertSummary;
}

export type ReturnableEntryType =
  | 'sale_return'
  | 'sale_deposit_charged'
  | 'customer_return'
  | 'supplier_exchange'
  | 'bodega_adjustment';

export interface ReturnableBottleType {
  id: number;
  name: string;
  supplierName: string | null;
  containerLabel: string;
  bottlesPerCrate: number;
  depositClp: number;
  emptyBottlesCount: number;
  fullBottlesInStore: number;
  completeCrates: number;
  looseBottles: number;
  totalFleetBottles: number;
  linkedProductsCount: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReturnableLedgerEntry {
  id: number;
  returnableTypeId: number;
  returnableTypeName: string;
  entryType: ReturnableEntryType;
  deltaBottles: number;
  newEmptyCount: number;
  depositClp: number;
  note: string | null;
  checkoutId: string | null;
  operatorId: number;
  operatorName: string;
  createdAt: string;
}

export interface ReturnablesOverviewResponse {
  types: ReturnableBottleType[];
  ledger: ReturnableLedgerEntry[];
}

export interface ReturnableTypePayload {
  operatorId: number;
  name: string;
  supplierName: string | null;
  containerLabel: string;
  bottlesPerCrate: number;
  depositClp: number;
  initialEmptyBottles?: number;
}

export interface ReturnableMovementPayload {
  operatorId: number;
  returnableTypeId: number;
  action: 'supplier_exchange' | 'customer_return' | 'bodega_adjustment';
  bottlesCount?: number;
  targetEmptyCount?: number;
  refundDeposit?: boolean;
  note: string | null;
}

export type CalendarEventType =
  | 'supplier_delivery'
  | 'payment_due'
  | 'fiado_followup'
  | 'store_task'
  | 'note'
  | 'holiday';

export type CalendarEventPriority = 'normal' | 'important';
export type CalendarEventStatus = 'pending' | 'completed';
export type CalendarRecurrence = 'none' | 'weekly' | 'biweekly' | 'monthly';

export interface CalendarEvent {
  id: number;
  title: string;
  eventDate: string;
  eventTime: string | null;
  eventType: CalendarEventType;
  priority: CalendarEventPriority;
  status: CalendarEventStatus;
  notes: string | null;
  amountClp: number | null;
  supplierName: string | null;
  fiadoCustomerId: number | null;
  fiadoCustomerName: string | null;
  fiadoCustomerActive: boolean | null;
  fiadoCustomerBalanceClp: number | null;
  recurrence: CalendarRecurrence;
  recurrenceUntil: string | null;
  completedAt: string | null;
  completedByOperatorId: number | null;
  completedByOperatorName: string | null;
  createdByOperatorId: number;
  createdByOperatorName: string;
  updatedByOperatorId: number;
  updatedByOperatorName: string;
  createdAt: string;
  updatedAt: string;
}

export interface CalendarDayNote {
  noteDate: string;
  content: string;
  updatedByOperatorId: number;
  updatedByOperatorName: string;
  updatedAt: string;
}

export interface CalendarDayActivity {
  salesCount: number;
  salesTotalClp: number;
  cashClosed: boolean;
  cashDifferenceClp: number | null;
  purchasesCount: number;
  purchasesTotalClp: number;
  unpaidInvoicesCount: number;
  mermaCount: number;
  mermaLossClp: number;
}

export interface CalendarAlertSummary {
  todayDate: string;
  dueTodayCount: number;
  overdueCount: number;
  expiringSoonCount?: number;
  totalAttentionCount: number;
}

export interface ExpiringProductAlert {
  productId: number;
  productName: string;
  category: ProductCategory;
  pricingMode: PricingMode;
  stockAmount: number;
  nextExpiryDate: string;
  expiryAlertDays: number;
  daysUntilExpiry: number;
  status: 'expired' | 'soon' | 'upcoming';
}

export interface TodayPulseResponse {
  businessDate: string;
  weekdayLabel: string;
  today: {
    totalClp: number;
    checkoutCount: number;
    avgTicketClp: number;
    voidedCount: number;
    cashSalesClp: number;
    transferSalesClp: number;
    cardSalesClp: number;
    fiadoSalesClp: number;
    fiadoCashPaymentsClp: number;
    fiadoTransferPaymentsClp: number;
    cashInClp: number;
    cashOutClp: number;
    expensesTotalClp: number;
    returnableRefundsClp: number;
    liveDrawerNetDeltaClp: number;
    closedToday: boolean;
    latestHandover: {
      id: number;
      countedCashClp: number;
      differenceClp: number;
      handedOverAt: string;
    } | null;
  };
  weekdayBaseline: {
    weekdayLabel: string;
    avgWeekdayRevenueClp: number | null;
    sampleDaysCount: number;
    deltaPct: number | null;
  };
  commitments: {
    dueInvoices: Array<{
      supplierName: string;
      invoiceNumber: string | null;
      dueDate: string;
      amountClp: number;
      isOverdue: boolean;
    }>;
    expectedDeliveries: Array<{
      orderId: number;
      supplierName: string;
      expectedDate: string;
      estimatedTotalClp: number;
      status: string;
    }>;
    calendarTasks: Array<{
      id: number;
      title: string;
      eventDate: string;
      eventTime: string | null;
      eventType: string;
      priority: string;
      isOverdue: boolean;
    }>;
    expiringProducts: ExpiringProductAlert[];
    totalCount: number;
  };
  imminentStockouts: Array<{
    productId: number;
    productName: string;
    pricingMode: PricingMode;
    stockAmount: number;
    avgDailySold: number;
    daysOfCover: number;
    supplierName: string | null;
  }>;
  deadStock: {
    itemCount: number;
    totalTiedCapitalClp: number;
    items: Array<{
      productId: number;
      productName: string;
      pricingMode: PricingMode;
      stockAmount: number;
      tiedCapitalClp: number;
      ageDays: number;
    }>;
  };
  monthSnapshot: {
    monthStartDate: string;
    monthRevenueClp: number;
    monthEstimatedGrossProfitClp: number;
    monthMermaLossClp: number;
    monthExpensesClp: number;
    monthNetProfitClp: number;
  };
}

export interface CalendarDueInvoice {
  batchId: string;
  supplierName: string | null;
  documentType: string;
  invoiceNumber: string | null;
  dueDate: string;
  totalClp: number;
  isOverdue: boolean;
}

export interface CalendarExpectedDelivery {
  orderId: number;
  supplierName: string;
  expectedDeliveryDate: string;
  itemCount: number;
  estimatedTotalClp: number;
  isOverdue: boolean;
}

export interface CalendarMonthSummary {
  totalEvents: number;
  pendingCount: number;
  completedCount: number;
  importantCount: number;
  dueTodayCount: number;
  overdueCount: number;
  scheduledPaymentsClp: number;
  dayNotesCount: number;
  dueInvoicesCount?: number;
  expectedDeliveriesCount?: number;
  expiringSoonCount?: number;
}

export interface CalendarMonthResponse {
  month: string;
  monthStart: string;
  monthEnd: string;
  todayDate: string;
  events: CalendarEvent[];
  overdueEvents: CalendarEvent[];
  dayNotes: CalendarDayNote[];
  activityByDate: Record<string, CalendarDayActivity>;
  dueInvoices?: CalendarDueInvoice[];
  expectedDeliveries?: CalendarExpectedDelivery[];
  expiringProducts?: ExpiringProductAlert[];
  summary: CalendarMonthSummary;
  alertSummary: CalendarAlertSummary;
}

export interface CalendarEventPayload {
  operatorId: number;
  title: string;
  eventDate: string;
  eventTime: string | null;
  eventType: CalendarEventType;
  priority: CalendarEventPriority;
  notes: string | null;
  amountClp: number | null;
  supplierName: string | null;
  fiadoCustomerId: number | null;
  recurrence: CalendarRecurrence;
  recurrenceUntil: string | null;
}
