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

export interface Product {
  id: number;
  name: string;
  barcode: string | null;
  category: ProductCategory;
  pricingMode: PricingMode;
  salePriceClp: number;
  costClp: number;
  stockAmount: number;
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
  quickAccess: boolean;
  active: boolean;
  operatorId?: number | null;
}

export interface SaleRecord {
  id: number;
  productId: number;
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

export interface CreateSalePayload {
  operatorId: number;
  productId: number;
  paymentMethod: PaymentMethod;
  customerId?: number | null;
  quantity?: number;
  grams?: number;
  requestedClp?: number;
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
