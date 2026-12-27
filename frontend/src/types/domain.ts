export type ProductCategory =
  | 'abarrotes'
  | 'verduras'
  | 'frutas'
  | 'pan'
  | 'otros';

export type PricingMode = 'unit' | 'weight_g' | 'bundle' | 'pan';

export type PaymentMethod = 'cash' | 'fiado';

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
  productId: number;
  paymentMethod: PaymentMethod;
  quantity?: number;
  grams?: number;
  requestedClp?: number;
}
