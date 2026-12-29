export type ProductCategory =
  | 'abarrotes'
  | 'verduras'
  | 'frutas'
  | 'pan'
  | 'bebidas'
  | 'confites'
  | 'otros';

export type PricingMode = 'unit' | 'weight_g' | 'bundle' | 'pan';

export type PaymentMethod = 'cash' | 'fiado';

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

export interface Product {
  id: number;
  name: string;
  barcode: string | null;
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
  imageFilename?: string | null;
  imageUrl?: string | null;
  quickAccess: boolean;
  active: boolean;
  updatedByOperatorId: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProductPayload {
  name: string;
  barcode: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  salePriceClp: number;
  costClp: number;
  minStockAmount?: number | null;
  supplierName?: string | null;
  brand?: string | null;
  formatLabel?: string | null;
  productGroup?: string | null;
  defaultPackSize?: number | null;
  quickAccess: boolean;
  active: boolean;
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
  grams: number | null;
  totalClp: number;
  totalCostClp: number;
  paymentMethod: PaymentMethod;
  operatorId: number | null;
  operatorName: string | null;
  fiadoCustomerId: number | null;
  fiadoCustomerName: string | null;
  checkoutId?: string | null;
  soldAt: string;
}

export interface RecentSalesResponse {
  businessDate: string;
  timeZone: string;
  today: {
    salesCount: number;
    checkoutCount?: number;
    totalClp: number;
    cashTotalClp: number;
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
  customerId?: number | null;
  confirmOverLimit?: boolean;
  items: CheckoutItemPayload[];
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
  active: boolean;
}

export interface FiadoLedgerSaleSummary {
  productName: string;
  pricingMode: PricingMode;
  quantity: number | null;
  grams: number | null;
}

export interface FiadoLedgerSaleItem {
  id: number;
  isMisc: boolean;
  productName: string;
  pricingMode: PricingMode;
  quantity: number | null;
  grams: number | null;
  totalClp: number;
}

export interface FiadoLedgerEntry {
  id: number;
  customerId: number;
  entryType: FiadoEntryType;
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
  amountClp: number;
  note: string | null;
}

export interface CreateFiadoEntryResponse {
  entry: FiadoLedgerEntry;
  customer: FiadoCustomer;
}

export interface CheckoutResponse {
  sales: SaleRecord[];
  totalClp: number;
  itemCount: number;
  fiadoEntry: FiadoLedgerEntry | null;
  customer: FiadoCustomer | null;
  updatedProductStocks: UpdatedProductStock[];
}

export interface PurchaseRecord {
  id: number;
  productId: number;
  productName: string;
  productCategory: ProductCategory | null;
  pricingMode: PricingMode;
  sourceType: PurchaseSourceType;
  supplierName: string | null;
  quantity: number | null;
  grams: number | null;
  totalCostClp: number;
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
}

export interface CreatePurchaseResponse {
  purchase: PurchaseRecord;
  product: Product;
}

export interface BatchPurchaseItemPayload {
  productId: number;
  packs?: number;
  unitsPerPack?: number;
  packCostClp?: number;
  quantity?: number;
  grams?: number;
  totalCostClp?: number;
  updateProductCost?: boolean;
  note?: string | null;
}

export interface CreateBatchPurchasePayload {
  operatorId: number;
  sourceType: PurchaseSourceType;
  supplierName: string | null;
  note: string | null;
  updateProductCost?: boolean;
  items: BatchPurchaseItemPayload[];
}

export interface CreateBatchPurchaseResponse {
  purchases: PurchaseRecord[];
  updatedProducts: Product[];
  totalCostClp: number;
  itemCount: number;
}

export interface MermaRecord {
  id: number;
  productId: number;
  productName: string;
  productCategory: ProductCategory | null;
  pricingMode: PricingMode;
  quantity: number | null;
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

export interface CashCloseRecord {
  id: number;
  businessDate: string;
  openingCashClp: number;
  cashSalesClp: number;
  fiadoPaymentsClp: number;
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
  fiadoPaymentsCount: number;
  fiadoPaymentsClp: number;
  fiadoChargesCount: number;
  fiadoChargesClp: number;
  mermaCount: number;
  mermaLossClp: number;
}

export interface CashClosePreviewResponse {
  businessDate: string;
  timeZone: string;
  cashSalesClp: number;
  cashSalesCount: number;
  fiadoPaymentsClp: number;
  fiadoPaymentsCount: number;
  fiadoChargesClp: number;
  fiadoChargesCount: number;
  mermaLossClp: number;
  mermaCount: number;
  alreadyClosedToday: boolean;
  existingClose: CashCloseRecord | null;
  postCloseActivity?: PostCloseActivitySummary | null;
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

export interface StoreConfig {
  store: {
    name: string;
    subtitle: string;
    locale: string;
    timeZone: string;
    currencyCode: string;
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
  updatedAt: string | null;
  updatedByOperatorName: string | null;
}

export interface UpdateStoreSettingsPayload {
  operatorId: number;
  storeName?: string;
  storeSubtitle?: string;
  lowStockUnit?: number;
  lowStockGrams?: number;
  fiadoPaymentPresets?: number[];
  fiadoSummaryTemplate?: string;
}
