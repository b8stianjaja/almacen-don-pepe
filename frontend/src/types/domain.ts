export type ProductCategory =
  | 'abarrotes'
  | 'verduras'
  | 'frutas'
  | 'pan'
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
  soldAt: string;
}

export interface RecentSalesResponse {
  businessDate: string;
  timeZone: string;
  today: {
    salesCount: number;
    totalClp: number;
    cashTotalClp: number;
    fiadoTotalClp: number;
  };
  sales: SaleRecord[];
}

export interface CreateCatalogSalePayload {
  isMisc?: false;
  operatorId: number;
  productId: number;
  paymentMethod: PaymentMethod;
  customerId?: number | null;
  quantity?: number;
  grams?: number;
  requestedClp?: number;
}

export interface CreateMiscSalePayload {
  isMisc: true;
  operatorId: number;
  amountClp: number;
  miscDescription?: string | null;
  paymentMethod: PaymentMethod;
  customerId?: number | null;
}

export type CreateSalePayload = CreateCatalogSalePayload | CreateMiscSalePayload;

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

export interface FiadoLedgerEntry {
  id: number;
  customerId: number;
  entryType: FiadoEntryType;
  amountClp: number;
  runningBalanceClp: number;
  saleId: number | null;
  saleSummary: FiadoLedgerSaleSummary | null;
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

export interface CreateSaleResponse {
  sale: SaleRecord;
  fiadoEntry: FiadoLedgerEntry | null;
  customer: FiadoCustomer | null;
  productStockAmount?: number;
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

export type AnalyticsDays = 7 | 30;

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
  category: ProductCategory;
  pricingMode: PricingMode;
  salesCount: number;
  totalRevenueClp: number;
  totalQuantity: number;
  totalGrams: number;
}

export interface PeakHourBucket {
  hour: number;
  label: string;
  salesCount: number;
  totalClp: number;
}

export interface PriceCreepEntry {
  productId: number;
  productName: string;
  category: ProductCategory;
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

export interface StoreAnalyticsResponse {
  days: AnalyticsDays;
  timeZone: string;
  startDate: string;
  endDate: string;
  marginByCategory: CategoryMarginEntry[];
  marginTotals: MarginTotals;
  topSellers: {
    byRevenue: TopSellerEntry[];
    byUnits: TopSellerEntry[];
    byWeight: TopSellerEntry[];
  };
  peakHours: PeakHourBucket[];
  busiestHour: PeakHourBucket | null;
  priceCreep: PriceCreepEntry[];
  singlePurchaseProductCount: number;
  fiadoHealth: FiadoHealthSummary;
}

export interface BackupFileInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
}

export interface CreateBackupResponse {
  backup: BackupFileInfo;
  operatorId: number;
  operatorName: string;
}
