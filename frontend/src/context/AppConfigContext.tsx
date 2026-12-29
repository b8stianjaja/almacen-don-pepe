import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { StoreConfig } from '../types/domain';
import { applyRuntimeFormatConfig } from '../utils/format';

export const FALLBACK_STORE_CONFIG: StoreConfig = {
  store: {
    name: 'Almacén Don Pepe',
    subtitle: 'Almacén de barrio',
    locale: 'es-CL',
    timeZone: 'America/Santiago',
    currencyCode: 'CLP',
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
      'Feria',
      'Panadería',
      'Mayorista',
    ],
    productGroupPresets: [
      'Mayonesa',
      'Ketchup',
      'Mostaza',
      'Salsa de tomate',
      'Bebida',
      'Jugo',
      'Fideos',
      'Arroz',
      'Aceite',
      'Leche',
      'Galletas',
      'Helado',
    ],
    formatPresets: [
      '200 g',
      '250 g',
      '400 g',
      '500 g',
      '800 g',
      '1 kg',
      '350 ml',
      '500 ml',
      '1 L',
      '1,5 L',
      '2 L',
      '2,5 L',
    ],
    packSizePresets: [6, 12, 24, 36],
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
  updatedAt: null,
  updatedByOperatorName: null,
};

function mergeStoreConfigWithFallbacks(next: StoreConfig): StoreConfig {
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
  };
}

interface AppConfigContextValue {
  config: StoreConfig;
  setStoreConfig: (next: StoreConfig) => void;
}

const AppConfigContext = createContext<AppConfigContextValue>({
  config: FALLBACK_STORE_CONFIG,
  setStoreConfig: () => {},
});

export function AppConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfigState] = useState<StoreConfig>(FALLBACK_STORE_CONFIG);

  const setStoreConfig = useCallback((next: StoreConfig) => {
    const merged = mergeStoreConfigWithFallbacks(next);
    applyRuntimeFormatConfig(merged);
    setConfigState(merged);
  }, []);

  useEffect(() => {
    applyRuntimeFormatConfig(config);
    document.title = config.store.name;
  }, [config]);

  const value = useMemo(
    () => ({ config, setStoreConfig }),
    [config, setStoreConfig]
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
