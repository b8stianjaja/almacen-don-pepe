import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type {
  BreadPricingConfig,
  ReturnableBottleType,
  StoreCategory,
  StoreConfig,
  SupplierProfile,
} from '../types/domain';
import { applyRuntimeFormatConfig, DEFAULT_STORE_CATEGORIES } from '../utils/format';

export const DEFAULT_BREAD_PRICING: BreadPricingConfig = {
  salePriceUnitClp: 250,
  dozenSalePriceClp: 3000,
  costBasis: 'dozen',
  costInputClp: 2500,
  unitsPerKg: 10,
  computedUnitCostClp: 208,
  effectiveDate: '',
};

export const FALLBACK_STORE_CONFIG: StoreConfig = {
  store: {
    name: 'Almacén Don Pepe',
    subtitle: 'Almacén de barrio',
    locale: 'es-CL',
    timeZone: 'America/Santiago',
    currencyCode: 'CLP',
    logoUrl: '/store-logo.png',
    logoSize: 'large',
    logoShowTitle: false,
  },
  thresholds: {
    lowStockUnit: 5,
    lowStockGrams: 2000,
  },
  limits: {
    maxClpAmount: 100_000_000,
    maxCartItems: 100,
    maxLineQuantity: 10_000,
    maxMiscDescriptionLength: 80,
    maxGrams: 500_000,
    maxBulkGrams: 5_000_000,
    maxBulkQuantity: 100_000,
    maxBatchPurchaseItems: 100,
    pinLength: 4,
    maxCustomerNameLength: 120,
    maxCustomerNoteLength: 200,
    maxCustomerPhoneLength: 40,
    maxLedgerNoteLength: 240,
    maxFiadoSummaryTemplateLength: 300,
    maxFiadoPaymentPresets: 10,
  },
  rounding: {
    minCoinClp: 10,
    roundUpThreshold: 6,
    gramsPerKilo: 1000,
  },
  presets: {
    gramPresets: [250, 500, 750, 1000],
    reverseClpPresets: [500, 1000, 1500, 2000, 3000],
    billPresets: [1000, 2000, 5000, 10000, 20000],
    miscAmountPresets: [200, 500, 1000, 2000, 5000],
    miscTagPresets: ['Dulces', 'Bebida', 'Juguete', 'Snack', 'Varios'],
    paymentPresets: [1000, 2000, 5000, 10000, 20000],
    supplierPresets: [
      'Coca-Cola',
      'CCU',
      'Fruna',
      'Evercrisp',
      'Soprole',
      'Colún',
      'Feria',
      'Panadería',
      'Mayorista',
    ],
    productGroupPresets: [
      'Bebida',
      'Energética',
      'Agua mineral',
      'Jugo',
      'Galletas',
      'Chocolate',
      'Alfajor',
      'Dulces',
      'Helado',
      'Snack',
      'Papas fritas',
      'Mayonesa',
      'Ketchup',
      'Fideos',
      'Arroz',
      'Aceite',
      'Leche',
      'Yogurt',
      'Aseo',
    ],
    formatPresets: [
      '220 ml',
      '250 ml',
      '350 ml',
      '355 ml',
      '473 ml',
      '500 ml',
      '591 ml',
      '1 L',
      '1,5 L',
      '2 L',
      '2,5 L',
      '3 L',
      'Ret. 2 L',
      '200 g',
      '250 g',
      '400 g',
      '500 g',
      '1 kg',
    ],
    packSizePresets: [6, 8, 9, 12, 18, 20, 24, 30, 36, 50],
    stockAdjustmentReasons: [
      'Conteo físico',
      'Diferencia de balanza',
      'Error de ingreso',
      'Reposición sin registrar',
    ],
  },
  fiado: {
    summaryTemplate: 'Hola {nombre}, le saludamos de {almacen}. {saldo}',
  },
  categories: [...DEFAULT_STORE_CATEGORIES],
  breadPricing: { ...DEFAULT_BREAD_PRICING },
  returnableTypes: [],
  suppliers: [],
  updatedAt: null,
  updatedByOperatorName: null,
};

function mergeStoreConfigWithFallbacks(next: StoreConfig): StoreConfig {
  const nextCategories =
    Array.isArray(next.categories) && next.categories.length > 0
      ? next.categories
      : FALLBACK_STORE_CONFIG.categories;
  const nextBreadPricing = next.breadPricing
    ? {
        ...DEFAULT_BREAD_PRICING,
        ...next.breadPricing,
      }
    : FALLBACK_STORE_CONFIG.breadPricing;
  return {
    ...FALLBACK_STORE_CONFIG,
    ...next,
    store: {
      ...FALLBACK_STORE_CONFIG.store,
      ...(next.store ?? {}),
    },
    thresholds: {
      ...FALLBACK_STORE_CONFIG.thresholds,
      ...(next.thresholds ?? {}),
    },
    limits: {
      ...FALLBACK_STORE_CONFIG.limits,
      ...(next.limits ?? {}),
    },
    rounding: {
      ...FALLBACK_STORE_CONFIG.rounding,
      ...(next.rounding ?? {}),
    },
    presets: {
      ...FALLBACK_STORE_CONFIG.presets,
      ...(next.presets ?? {}),
    },
    fiado: {
      ...FALLBACK_STORE_CONFIG.fiado,
      ...(next.fiado ?? {}),
    },
    categories: nextCategories,
    breadPricing: nextBreadPricing,
    returnableTypes: Array.isArray(next.returnableTypes)
      ? next.returnableTypes
      : FALLBACK_STORE_CONFIG.returnableTypes,
    suppliers: Array.isArray(next.suppliers)
      ? next.suppliers
      : FALLBACK_STORE_CONFIG.suppliers,
  };
}

interface AppConfigContextValue {
  config: StoreConfig;
  setStoreConfig: (next: StoreConfig) => void;
  setCategories: (nextCategories: StoreCategory[]) => void;
  setBreadPricing: (nextBreadPricing: BreadPricingConfig) => void;
  setReturnableTypes: (nextReturnableTypes: ReturnableBottleType[]) => void;
  setSuppliers: (nextSuppliers: SupplierProfile[]) => void;
}

const AppConfigContext = createContext<AppConfigContextValue>({
  config: FALLBACK_STORE_CONFIG,
  setStoreConfig: () => {},
  setCategories: () => {},
  setBreadPricing: () => {},
  setReturnableTypes: () => {},
  setSuppliers: () => {},
});

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfigState] = useState<StoreConfig>(FALLBACK_STORE_CONFIG);

  const setStoreConfig = useCallback((next: StoreConfig) => {
    const merged = mergeStoreConfigWithFallbacks(next);
    applyRuntimeFormatConfig(merged);
    setConfigState(merged);
  }, []);

  const setCategories = useCallback((nextCategories: StoreCategory[]) => {
    setConfigState((prev) => {
      const updated: StoreConfig = {
        ...prev,
        categories:
          nextCategories.length > 0
            ? nextCategories
            : FALLBACK_STORE_CONFIG.categories,
      };
      applyRuntimeFormatConfig(updated);
      return updated;
    });
  }, []);

  const setBreadPricing = useCallback(
    (nextBreadPricing: BreadPricingConfig) => {
      setConfigState((prev) => ({
        ...prev,
        breadPricing: {
          ...DEFAULT_BREAD_PRICING,
          ...nextBreadPricing,
        },
      }));
    },
    []
  );

  const setReturnableTypes = useCallback(
    (nextReturnableTypes: ReturnableBottleType[]) => {
      setConfigState((prev) => ({
        ...prev,
        returnableTypes: nextReturnableTypes,
      }));
    },
    []
  );

  const setSuppliers = useCallback((nextSuppliers: SupplierProfile[]) => {
    setConfigState((prev) => ({
      ...prev,
      suppliers: nextSuppliers,
      presets: {
        ...prev.presets,
        supplierPresets:
          nextSuppliers.length > 0
            ? nextSuppliers.map((s) => s.name)
            : FALLBACK_STORE_CONFIG.presets.supplierPresets,
      },
    }));
  }, []);

  useEffect(() => {
    applyRuntimeFormatConfig(config);
    document.title = config.store.name;
  }, [config]);

  const value = useMemo(
    () => ({
      config,
      setStoreConfig,
      setCategories,
      setBreadPricing,
      setReturnableTypes,
      setSuppliers,
    }),
    [
      config,
      setStoreConfig,
      setCategories,
      setBreadPricing,
      setReturnableTypes,
      setSuppliers,
    ]
  );

  return (
    <AppConfigContext.Provider value={value}>
      {children}
    </AppConfigContext.Provider>
  );
}

export function useAppConfig(): AppConfigContextValue {
  return useContext(AppConfigContext);
}
