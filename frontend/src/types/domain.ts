export type ProductCategory =
  | 'abarrotes'
  | 'verduras'
  | 'frutas'
  | 'pan'
  | 'otros';

export type PricingMode = 'unit' | 'weight_g' | 'bundle' | 'pan';

export type PaymentMethod = 'cash' | 'fiado';

export type FiadoEntryType = 'charge' | 'payment' | 'adjustment';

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
}
