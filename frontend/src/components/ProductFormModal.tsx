import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppConfig } from '../context/AppConfigContext';
import type {
  PricingMode,
  Product,
  ProductCategory,
  ProductPayload,
  SelectablePricingMode,
} from '../types/domain';
import {
  composeSuggestedProductName,
  FORMAT_PRESETS,
  formatClp,
  formatGrams,
  formatGramsAsKgInput,
  formatPriceWithUnit,
  formatStockAmount,
  formatStockWithPacks,
  hasPackSelling,
  isWeightedMode,
  normalizeSearchText,
  normalizeSupplierKey,
  PACK_SIZE_PRESETS,
  parseDigitsToInt,
  parseWeightInputToGrams,
  PRODUCT_GROUP_PRESETS,
  SUPPLIER_PRESETS,
} from '../utils/format';
import { prepareProductImageDataUrl } from '../utils/imageUpload';
import {
  buildBarcodeLookupMap,
  findProductByBarcode,
  sanitizeScannerText,
} from '../utils/barcode';
import { playScannerTone } from '../utils/scannerAudio';
import { useBarcodeScanner } from '../utils/useBarcodeScanner';
import { useModalDialog } from '../utils/useModalDialog';
import { CameraIcon, TrashIcon } from './Icons';
import { ProductImageFrame } from './ProductImageFrame';

export type ProductImageChange =
  | { kind: 'none' }
  | { kind: 'upload'; dataUrl: string }
  | { kind: 'remove' };

interface ProductFormModalProps {
  open: boolean;
  editingProduct: Product | null;
  variantSourceProduct?: Product | null;
  initialDraft?: {
    barcode?: string;
    name?: string;
    supplierName?: string;
  } | null;
  existingProducts?: Product[];
  onSwitchToEditProduct?: (product: Product) => void;
  hasActiveOperator: boolean;
  onRequestOperatorPin?: (reason?: string) => void;
  supplierSuggestions?: string[];
  brandSuggestions?: string[];
  groupSuggestions?: string[];
  onSave: (
    payload: ProductPayload,
    editingId: number | null,
    imageChange: ProductImageChange
  ) => Promise<void>;
  onClose: () => void;
}

type WeightInputUnit = 'kg' | 'g';
type CostInputMode = 'unit' | 'pack';

interface QuickStarterPreset {
  id: string;
  label: string;
  supplierName: string;
  categorySlug: string;
  pricingMode: SelectablePricingMode;
  defaultPackUnits: string;
  brands: readonly string[];
  formats: readonly string[];
  suggestedReturnableMatch?: string;
}

const QUICK_STARTER_PRESETS: ReadonlyArray<QuickStarterPreset> = [
  {
    id: 'coca-cola',
    label: 'Coca-Cola',
    supplierName: 'Coca-Cola',
    categorySlug: 'bebidas',
    pricingMode: 'unit',
    defaultPackUnits: '6',
    brands: ['Coca-Cola', 'Sprite', 'Fanta', 'Benedictino', 'Powerade', 'Del Valle'],
    formats: ['350 ml', '500 ml', '591 ml', '1 L', '1,5 L', '2 L', 'Ret. 2 L', '2,5 L', '3 L'],
    suggestedReturnableMatch: 'coca',
  },
  {
    id: 'ccu',
    label: 'CCU',
    supplierName: 'CCU',
    categorySlug: 'bebidas',
    pricingMode: 'unit',
    defaultPackUnits: '6',
    brands: ['Pepsi', 'Bilz', 'Pap', 'Kem', 'Canada Dry', 'Cachantun', 'Watts', 'Gatorade'],
    formats: ['350 ml', '500 ml', '1,25 L', '1,5 L', '2 L', 'Ret. 2 L', '2,5 L', '3 L'],
    suggestedReturnableMatch: 'ccu',
  },
  {
    id: 'fruna',
    label: 'Fruna',
    supplierName: 'Fruna',
    categorySlug: 'confites',
    pricingMode: 'unit',
    defaultPackUnits: '36',
    brands: ['Fruna', 'Serranita', 'Carioca', 'Tableton', 'Verona', 'Chocman'],
    formats: ['1 unid.', 'Display', 'Bolsa', '200 g', '250 g', '400 g'],
  },
  {
    id: 'energeticas',
    label: 'Energéticas',
    supplierName: '',
    categorySlug: 'energeticas',
    pricingMode: 'unit',
    defaultPackUnits: '24',
    brands: ['Monster', 'Red Bull', 'Score', 'Mr. Big', 'Rockstar', 'Volt'],
    formats: ['250 ml', '350 ml', '473 ml', '500 ml'],
  },
  {
    id: 'lacteos',
    label: 'Lácteos / Frío',
    supplierName: 'Soprole',
    categorySlug: 'abarrotes',
    pricingMode: 'unit',
    defaultPackUnits: '12',
    brands: ['Soprole', 'Colún', 'Loncoleche', 'PF', 'San Jorge', 'Quillayes'],
    formats: ['125 g', '200 g', '250 g', '500 g', '1 L'],
  },
  {
    id: 'snacks',
    label: 'Snacks',
    supplierName: 'Evercrisp',
    categorySlug: 'confites',
    pricingMode: 'unit',
    defaultPackUnits: '18',
    brands: ['Lays', 'Doritos', 'Ramitas', 'Kryzpo', 'Cheetos', 'Marco Polo'],
    formats: ['1 unid.', '65 g', '110 g', '150 g', '230 g'],
  },
  {
    id: 'feria',
    label: 'Feria / Peso',
    supplierName: 'Feria / Lo Valledor',
    categorySlug: 'verduras',
    pricingMode: 'weight_g',
    defaultPackUnits: '',
    brands: [],
    formats: ['Por kilo', 'Malla', 'Caja', 'Saco'],
  },
  {
    id: 'abarrotes',
    label: 'Abarrotes',
    supplierName: 'Mayorista',
    categorySlug: 'abarrotes',
    pricingMode: 'unit',
    defaultPackUnits: '12',
    brands: ['Colún', 'Soprole', 'Lider', 'Miraflores', 'Carozzi', 'Lucchetti'],
    formats: ['200 g', '400 g', '500 g', '1 kg', '900 ml', '1 L'],
  },
  {
    id: 'otro',
    label: 'Otro',
    supplierName: '',
    categorySlug: 'otros',
    pricingMode: 'unit',
    defaultPackUnits: '',
    brands: [],
    formats: [],
  },
];

function roundChileanSuggestedPrice(rawClp: number): number {
  if (rawClp <= 0) {
    return 0;
  }
  if (rawClp >= 1000) {
    return Math.ceil(rawClp / 50) * 50;
  }
  return Math.ceil(rawClp / 10) * 10;
}

const PACK_LABEL_PRESETS = ['Caja', 'Display', 'Pack', 'Bandeja', 'Bolsa'] as const;

const PRICING_MODE_CARDS: ReadonlyArray<{
  mode: SelectablePricingMode;
  title: string;
  example: string;
}> = [
  {
    mode: 'unit',
    title: 'Por unidad',
    example: 'Pan hallulla, bebida, cargador, juguete',
  },
  {
    mode: 'weight_g',
    title: 'Por peso (kg / g)',
    example: 'Tomates, limones, papas en balanza',
  },
  {
    mode: 'bundle',
    title: 'Por atado / paquete',
    example: 'Atado de cilantro, bandeja, pack',
  },
];

function toSelectablePricingMode(mode: PricingMode): SelectablePricingMode {
  return mode === 'pan' ? 'weight_g' : mode;
}

function formatInitialMinStockWeight(grams: number): {
  unit: WeightInputUnit;
  value: string;
} {
  if (grams >= 1000) {
    return {
      unit: 'kg',
      value: formatGramsAsKgInput(grams),
    };
  }
  return { unit: 'g', value: String(grams) };
}

export function ProductFormModal({
  open,
  editingProduct,
  variantSourceProduct = null,
  initialDraft = null,
  existingProducts = [],
  onSwitchToEditProduct,
  hasActiveOperator,
  onRequestOperatorPin,
  supplierSuggestions = [],
  brandSuggestions = [],
  groupSuggestions = [],
  onSave,
  onClose,
}: ProductFormModalProps) {
  const { config: storeConfig } = useAppConfig();
  const [name, setName] = useState('');
  const [nameManuallyEdited, setNameManuallyEdited] = useState(false);
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState<ProductCategory>('abarrotes');
  const [pricingMode, setPricingMode] = useState<SelectablePricingMode>('unit');
  const [showMoreDetails, setShowMoreDetails] = useState(false);
  const [productGroup, setProductGroup] = useState('');
  const [brand, setBrand] = useState('');
  const [formatLabel, setFormatLabel] = useState('');
  const [salePriceInput, setSalePriceInput] = useState('');
  const [costInput, setCostInput] = useState('0');
  const [costInputMode, setCostInputMode] = useState<CostInputMode>('unit');
  const [packCostInput, setPackCostInput] = useState('');
  const [packUnitsInput, setPackUnitsInput] = useState('6');
  const [packKgInput, setPackKgInput] = useState('18');
  const [activeStarterId, setActiveStarterId] = useState<string | null>(null);
  const [returnableTypeId, setReturnableTypeId] = useState<number | null>(null);
  const [keepFlavorAttrs, setKeepFlavorAttrs] = useState(false);
  const [initialStockInput, setInitialStockInput] = useState('');
  const [initialStockWeightUnit, setInitialStockWeightUnit] =
    useState<WeightInputUnit>('kg');
  const [sessionCreatedCount, setSessionCreatedCount] = useState(0);
  const [minStockInput, setMinStockInput] = useState('');
  const [minStockWeightUnit, setMinStockWeightUnit] =
    useState<WeightInputUnit>('kg');
  const [supplierName, setSupplierName] = useState('');
  const [defaultPackSizeInput, setDefaultPackSizeInput] = useState('');
  const [sellByPack, setSellByPack] = useState(false);
  const [packLabel, setPackLabel] = useState('Caja');
  const [packSalePriceInput, setPackSalePriceInput] = useState('');
  const [packBarcode, setPackBarcode] = useState('');
  const [packBarcodeScannedHint, setPackBarcodeScannedHint] = useState(false);
  const [pendingDiscardClose, setPendingDiscardClose] = useState(false);
  const [quickAccess, setQuickAccess] = useState(false);
  const [usesBreadPricing, setUsesBreadPricing] = useState(false);
  const [nextExpiryDate, setNextExpiryDate] = useState('');
  const [expiryAlertDays, setExpiryAlertDays] = useState(5);
  const [wholesaleMinQtyInput, setWholesaleMinQtyInput] = useState('');
  const [wholesalePriceInput, setWholesalePriceInput] = useState('');
  const [active, setActive] = useState(true);
  const [imageChange, setImageChange] = useState<ProductImageChange>({
    kind: 'none',
  });
  const [isProcessingImage, setIsProcessingImage] = useState(false);
  const [isDragActive, setIsDragActive] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const submittingRef = useRef(false);
  const saveAndContinueRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const salePriceInputRef = useRef<HTMLInputElement | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const packBarcodeInputRef = useRef<HTMLInputElement | null>(null);
  const packSalePriceInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [barcodeScannedHint, setBarcodeScannedHint] = useState(false);
  const wasOpenRef = useRef(false);
  const prevTargetKeyRef = useRef<string | null>(null);
  const initialFormSigRef = useRef('');
  const nameBurstRef = useRef<{ chars: string; lastTime: number }>({
    chars: '',
    lastTime: 0,
  });

  const buildFormSignature = (s: {
    name: string;
    barcode: string;
    category: string;
    pricingMode: string;
    salePriceInput: string;
    costInput: string;
    packCostInput: string;
    sellByPack: boolean;
    packLabel: string;
    packSalePriceInput: string;
    packBarcode: string;
    defaultPackSizeInput: string;
    initialStockInput: string;
    minStockInput: string;
    supplierName: string;
    brand: string;
    formatLabel: string;
    productGroup: string;
    nextExpiryDate: string;
    wholesaleMinQtyInput: string;
    wholesalePriceInput: string;
    quickAccess: boolean;
    active: boolean;
  }) => JSON.stringify(s);

  const otherProductsBarcodeMap = useMemo(() => {
    const others = editingProduct
      ? existingProducts.filter((p) => p.id !== editingProduct.id)
      : existingProducts;
    return buildBarcodeLookupMap(others);
  }, [existingProducts, editingProduct]);

  // Reset form ONLY when modal opens (false -> true) or switches target product/variant,
  // so background refreshes never wipe typed fields.
  useEffect(() => {
    const currentTargetKey = editingProduct
      ? `edit:${editingProduct.id}`
      : variantSourceProduct
        ? `variant:${variantSourceProduct.id}`
        : 'new';
    const justOpened = open && !wasOpenRef.current;
    const switchedTarget =
      open && wasOpenRef.current && prevTargetKeyRef.current !== currentTargetKey;

    wasOpenRef.current = open;
    prevTargetKeyRef.current = currentTargetKey;

    if (!justOpened && !switchedTarget) {
      return;
    }

    if (editingProduct) {
      setName(editingProduct.name);
      setNameManuallyEdited(true);
      setBarcode(editingProduct.barcode ?? '');
      setCategory(editingProduct.category);
      setPricingMode(toSelectablePricingMode(editingProduct.pricingMode));
      const hasOptionalDetails = Boolean(
        editingProduct.imageUrl ||
          editingProduct.brand ||
          editingProduct.formatLabel ||
          editingProduct.productGroup ||
          editingProduct.supplierName ||
          editingProduct.minStockAmount !== null ||
          editingProduct.defaultPackSize !== null ||
          editingProduct.nextExpiryDate ||
          editingProduct.wholesaleMinQty ||
          editingProduct.wholesalePriceClp ||
          !editingProduct.active
      );
      setShowMoreDetails(hasOptionalDetails);
      setProductGroup(editingProduct.productGroup ?? '');
      setBrand(editingProduct.brand ?? '');
      setFormatLabel(editingProduct.formatLabel ?? '');
      setSalePriceInput(String(editingProduct.salePriceClp));
      setCostInput(String(editingProduct.costClp));
      if (editingProduct.minStockAmount !== null) {
        if (isWeightedMode(editingProduct.pricingMode)) {
          const formatted = formatInitialMinStockWeight(
            editingProduct.minStockAmount
          );
          setMinStockWeightUnit(formatted.unit);
          setMinStockInput(formatted.value);
        } else {
          setMinStockWeightUnit('kg');
          setMinStockInput(String(editingProduct.minStockAmount));
        }
      } else {
        setMinStockWeightUnit('kg');
        setMinStockInput('');
      }
      setSupplierName(editingProduct.supplierName ?? '');
      const editPackSizeStr =
        editingProduct.defaultPackSize !== null
          ? String(editingProduct.defaultPackSize)
          : '';
      const editSellByPack = hasPackSelling(editingProduct);
      const editPackLabel = editingProduct.packLabel ?? 'Caja';
      const editPackSalePriceStr = editingProduct.packSalePriceClp
        ? String(editingProduct.packSalePriceClp)
        : '';
      const editPackBarcode = editingProduct.packBarcode ?? '';
      setDefaultPackSizeInput(editPackSizeStr);
      setSellByPack(editSellByPack);
      setPackLabel(editPackLabel);
      setPackSalePriceInput(editPackSalePriceStr);
      setPackBarcode(editPackBarcode);
      setQuickAccess(editingProduct.quickAccess);
      setUsesBreadPricing(Boolean(editingProduct.usesBreadPricing));
      setReturnableTypeId(editingProduct.returnableTypeId ?? null);
      setNextExpiryDate(editingProduct.nextExpiryDate ?? '');
      setExpiryAlertDays(editingProduct.expiryAlertDays ?? 5);
      setWholesaleMinQtyInput(
        editingProduct.wholesaleMinQty ? String(editingProduct.wholesaleMinQty) : ''
      );
      setWholesalePriceInput(
        editingProduct.wholesalePriceClp ? String(editingProduct.wholesalePriceClp) : ''
      );
      setActive(editingProduct.active);
      setCostInputMode('unit');
      const editPackCostStr =
        editingProduct.defaultPackSize !== null &&
        editingProduct.defaultPackSize > 1 &&
        editingProduct.costClp > 0
          ? String(editingProduct.costClp * editingProduct.defaultPackSize)
          : '';
      setPackCostInput(editPackCostStr);
      setPackUnitsInput(
        editingProduct.defaultPackSize !== null
          ? String(editingProduct.defaultPackSize)
          : '6'
      );
      setActiveStarterId(null);
      const formattedMinStock =
        editingProduct.minStockAmount !== null
          ? isWeightedMode(editingProduct.pricingMode)
            ? formatInitialMinStockWeight(editingProduct.minStockAmount).value
            : String(editingProduct.minStockAmount)
          : '';
      initialFormSigRef.current = buildFormSignature({
        name: editingProduct.name,
        barcode: editingProduct.barcode ?? '',
        category: editingProduct.category,
        pricingMode: toSelectablePricingMode(editingProduct.pricingMode),
        salePriceInput: String(editingProduct.salePriceClp),
        costInput: String(editingProduct.costClp),
        packCostInput: editPackCostStr,
        sellByPack: editSellByPack,
        packLabel: editPackLabel,
        packSalePriceInput: editPackSalePriceStr,
        packBarcode: editPackBarcode,
        defaultPackSizeInput: editPackSizeStr,
        initialStockInput: '',
        minStockInput: formattedMinStock,
        supplierName: editingProduct.supplierName ?? '',
        brand: editingProduct.brand ?? '',
        formatLabel: editingProduct.formatLabel ?? '',
        productGroup: editingProduct.productGroup ?? '',
        nextExpiryDate: editingProduct.nextExpiryDate ?? '',
        wholesaleMinQtyInput: editingProduct.wholesaleMinQty
          ? String(editingProduct.wholesaleMinQty)
          : '',
        wholesalePriceInput: editingProduct.wholesalePriceClp
          ? String(editingProduct.wholesalePriceClp)
          : '',
        quickAccess: editingProduct.quickAccess,
        active: editingProduct.active,
      });
    } else if (variantSourceProduct) {
      const nextGroup = variantSourceProduct.productGroup ?? '';
      const nextBrand = variantSourceProduct.brand ?? '';
      const suggested = composeSuggestedProductName(nextGroup, nextBrand, '');
      setName(suggested !== '' ? suggested : variantSourceProduct.name);
      setNameManuallyEdited(suggested === '');
      setBarcode('');
      setCategory(variantSourceProduct.category);
      setPricingMode(toSelectablePricingMode(variantSourceProduct.pricingMode));
      setShowMoreDetails(true);
      setProductGroup(nextGroup);
      setBrand(nextBrand);
      setFormatLabel('');
      setSalePriceInput('');
      setCostInput('0');
      if (variantSourceProduct.minStockAmount !== null) {
        if (isWeightedMode(variantSourceProduct.pricingMode)) {
          const formatted = formatInitialMinStockWeight(
            variantSourceProduct.minStockAmount
          );
          setMinStockWeightUnit(formatted.unit);
          setMinStockInput(formatted.value);
        } else {
          setMinStockWeightUnit('kg');
          setMinStockInput(String(variantSourceProduct.minStockAmount));
        }
      } else {
        setMinStockWeightUnit('kg');
        setMinStockInput('');
      }
      setSupplierName(variantSourceProduct.supplierName ?? '');
      const varPackSizeStr =
        variantSourceProduct.defaultPackSize !== null
          ? String(variantSourceProduct.defaultPackSize)
          : '';
      const varSellByPack = hasPackSelling(variantSourceProduct);
      const varPackLabel = variantSourceProduct.packLabel ?? 'Caja';
      setDefaultPackSizeInput(varPackSizeStr);
      setSellByPack(varSellByPack);
      setPackLabel(varPackLabel);
      setPackSalePriceInput('');
      setPackBarcode('');
      setQuickAccess(false);
      setUsesBreadPricing(Boolean(variantSourceProduct.usesBreadPricing));
      setReturnableTypeId(variantSourceProduct.returnableTypeId ?? null);
      setNextExpiryDate('');
      setExpiryAlertDays(5);
      setWholesaleMinQtyInput('');
      setWholesalePriceInput('');
      setActive(true);
      setCostInputMode('unit');
      setPackCostInput('');
      setPackUnitsInput(
        variantSourceProduct.defaultPackSize !== null
          ? String(variantSourceProduct.defaultPackSize)
          : '6'
      );
      setActiveStarterId(null);
      const varFormattedMinStock =
        variantSourceProduct.minStockAmount !== null
          ? isWeightedMode(variantSourceProduct.pricingMode)
            ? formatInitialMinStockWeight(variantSourceProduct.minStockAmount)
                .value
            : String(variantSourceProduct.minStockAmount)
          : '';
      initialFormSigRef.current = buildFormSignature({
        name: suggested !== '' ? suggested : variantSourceProduct.name,
        barcode: '',
        category: variantSourceProduct.category,
        pricingMode: toSelectablePricingMode(variantSourceProduct.pricingMode),
        salePriceInput: '',
        costInput: '0',
        packCostInput: '',
        sellByPack: varSellByPack,
        packLabel: varPackLabel,
        packSalePriceInput: '',
        packBarcode: '',
        defaultPackSizeInput: varPackSizeStr,
        initialStockInput: '',
        minStockInput: varFormattedMinStock,
        supplierName: variantSourceProduct.supplierName ?? '',
        brand: nextBrand,
        formatLabel: '',
        productGroup: nextGroup,
        nextExpiryDate: '',
        wholesaleMinQtyInput: '',
        wholesalePriceInput: '',
        quickAccess: false,
        active: true,
      });
    } else {
      setName(initialDraft?.name?.trim() ?? '');
      setNameManuallyEdited(Boolean(initialDraft?.name?.trim()));
      setBarcode(initialDraft?.barcode?.trim() ?? '');
      const defaultCat =
        storeConfig.categories.find((c) => c.slug === 'abarrotes')?.slug ??
        storeConfig.categories[0]?.slug ??
        'otros';
      setCategory(defaultCat);
      setPricingMode('unit');
      setShowMoreDetails(false);
      setProductGroup('');
      setBrand('');
      setFormatLabel('');
      setSalePriceInput('');
      setCostInput('0');
      setInitialStockInput('');
      setInitialStockWeightUnit('kg');
      setMinStockInput('');
      setMinStockWeightUnit('kg');
      setSupplierName(initialDraft?.supplierName?.trim() ?? '');
      setDefaultPackSizeInput('');
      setSellByPack(false);
      setPackLabel('Caja');
      setPackSalePriceInput('');
      setPackBarcode('');
      setQuickAccess(false);
      setUsesBreadPricing(false);
      setReturnableTypeId(null);
      setNextExpiryDate('');
      setExpiryAlertDays(5);
      setWholesaleMinQtyInput('');
      setWholesalePriceInput('');
      setActive(true);
      setCostInputMode('unit');
      setPackCostInput('');
      setPackUnitsInput('6');
      setActiveStarterId(null);
      initialFormSigRef.current = buildFormSignature({
        name: initialDraft?.name?.trim() ?? '',
        barcode: initialDraft?.barcode?.trim() ?? '',
        category: defaultCat,
        pricingMode: 'unit',
        salePriceInput: '',
        costInput: '0',
        packCostInput: '',
        sellByPack: false,
        packLabel: 'Caja',
        packSalePriceInput: '',
        packBarcode: '',
        defaultPackSizeInput: '',
        initialStockInput: '',
        minStockInput: '',
        supplierName: initialDraft?.supplierName?.trim() ?? '',
        brand: '',
        formatLabel: '',
        productGroup: '',
        nextExpiryDate: '',
        wholesaleMinQtyInput: '',
        wholesalePriceInput: '',
        quickAccess: false,
        active: true,
      });
    }

    setKeepFlavorAttrs(false);
    setSessionCreatedCount(0);
    setPackKgInput('18');
    setInitialStockInput('');
    setInitialStockWeightUnit('kg');
    setImageChange({ kind: 'none' });
    setBarcodeScannedHint(false);
    setPackBarcodeScannedHint(false);
    setPendingDiscardClose(false);
    setIsProcessingImage(false);
    setIsDragActive(false);
    setErrorMessage(null);
    setIsSaving(false);
    nameBurstRef.current = { chars: '', lastTime: 0 };
    submittingRef.current = false;
    saveAndContinueRef.current = false;
  }, [open, editingProduct, variantSourceProduct, initialDraft]);

  const currentFormSig = buildFormSignature({
    name,
    barcode,
    category,
    pricingMode,
    salePriceInput,
    costInput,
    packCostInput,
    sellByPack,
    packLabel,
    packSalePriceInput,
    packBarcode,
    defaultPackSizeInput,
    initialStockInput,
    minStockInput,
    supplierName,
    brand,
    formatLabel,
    productGroup,
    nextExpiryDate,
    wholesaleMinQtyInput,
    wholesalePriceInput,
    quickAccess,
    active,
  });
  const isDirty =
    open &&
    (imageChange.kind !== 'none' ||
      (initialFormSigRef.current !== '' &&
        currentFormSig !== initialFormSigRef.current));

  const requestClose = () => {
    if (isSaving) {
      return;
    }
    if (isDirty) {
      setPendingDiscardClose(true);
      return;
    }
    onClose();
  };

  useModalDialog({
    open,
    busy: isSaving,
    onClose: requestClose,
    dialogRef,
    initialFocusRef:
      editingProduct && !editingProduct.barcode
        ? barcodeInputRef
        : editingProduct || Boolean(initialDraft?.barcode?.trim())
          ? nameInputRef
          : barcodeInputRef,
  });

  useBarcodeScanner({
    enabled: open && !isSaving,
    allowInModal: true,
    onScan: (scannedCode) => {
      const normalized = sanitizeScannerText(scannedCode, {
        fixChileanHidLayout: true,
      }).code;
      const routeToPack =
        sellByPack &&
        (document.activeElement === packBarcodeInputRef.current ||
          (barcode.trim() !== '' && packBarcode.trim() === ''));

      if (routeToPack) {
        setPackBarcode(normalized);
        setPackBarcodeScannedHint(true);
        const selfConflict =
          normalized !== '' &&
          barcode.trim() !== '' &&
          barcode.trim().toLowerCase() === normalized.toLowerCase();
        const isDup =
          selfConflict ||
          (normalized !== '' &&
            findProductByBarcode(otherProductsBarcodeMap, normalized) !==
              undefined);
        playScannerTone(isDup ? 'scan_not_found' : 'scan_ok');
        if (!isDup) {
          window.setTimeout(() => {
            if (packSalePriceInput.trim() === '') {
              packSalePriceInputRef.current?.focus();
            }
          }, 15);
        }
        return;
      }

      setBarcode(normalized);
      setBarcodeScannedHint(true);
      const isDup =
        normalized !== '' &&
        findProductByBarcode(otherProductsBarcodeMap, normalized) !== undefined;
      if (isDup) {
        playScannerTone('scan_not_found');
      } else {
        playScannerTone('scan_ok');
        window.setTimeout(() => {
          if (name.trim() !== '') {
            salePriceInputRef.current?.focus();
            salePriceInputRef.current?.select();
          } else {
            nameInputRef.current?.focus();
          }
        }, 15);
      }
    },
  });

  if (!open) {
    return null;
  }

  const weighted = isWeightedMode(pricingMode);
  const parsedSalePrice = parseDigitsToInt(salePriceInput);
  const parsedPackCost = parseDigitsToInt(packCostInput) ?? 0;
  const parsedPackUnitsForCost = parseDigitsToInt(packUnitsInput) ?? 0;
  const parsedPackGramsForCost = weighted
    ? (parseWeightInputToGrams(packKgInput, 'kg') ?? 0)
    : 0;
  const computedCostFromPack =
    costInputMode === 'pack' && parsedPackCost > 0
      ? weighted
        ? parsedPackGramsForCost > 0
          ? Math.round((parsedPackCost * 1000) / parsedPackGramsForCost)
          : null
        : parsedPackUnitsForCost > 0
          ? Math.round(parsedPackCost / parsedPackUnitsForCost)
          : null
      : null;
  const parsedCost =
    costInputMode === 'pack'
      ? (computedCostFromPack ?? 0)
      : (parseDigitsToInt(costInput) ?? 0);

  const trimmedBarcodeForDup = barcode.trim();
  const duplicateBarcodeProduct =
    trimmedBarcodeForDup !== '' && existingProducts.length > 0
      ? (findProductByBarcode(otherProductsBarcodeMap, trimmedBarcodeForDup) ??
        null)
      : null;

  const trimmedPackBarcodeForDup = packBarcode.trim();
  const packBarcodeSelfCollision =
    !weighted &&
    sellByPack &&
    trimmedPackBarcodeForDup !== '' &&
    trimmedBarcodeForDup !== '' &&
    (trimmedPackBarcodeForDup.toLowerCase() ===
      trimmedBarcodeForDup.toLowerCase() ||
      (/^\d{12}$/.test(trimmedBarcodeForDup) &&
        `0${trimmedBarcodeForDup}` === trimmedPackBarcodeForDup) ||
      (/^0\d{12}$/.test(trimmedBarcodeForDup) &&
        trimmedBarcodeForDup.slice(1) === trimmedPackBarcodeForDup));
  const duplicatePackBarcodeProduct =
    !weighted &&
    sellByPack &&
    trimmedPackBarcodeForDup !== '' &&
    !packBarcodeSelfCollision &&
    existingProducts.length > 0
      ? (findProductByBarcode(
          otherProductsBarcodeMap,
          trimmedPackBarcodeForDup
        ) ?? null)
      : null;

  const compactNameForSim = normalizeSearchText(name).replace(/\s+/g, '');
  const similarNameProduct =
    !editingProduct &&
    !duplicateBarcodeProduct &&
    compactNameForSim.length >= 3 &&
    existingProducts.length > 0
      ? (existingProducts.find((p) => {
          if (!p.active) return false;
          const existingCompact = normalizeSearchText(p.name).replace(
            /\s+/g,
            ''
          );
          return existingCompact === compactNameForSim;
        }) ?? null)
      : null;

  const parsedPackSalePrice = parseDigitsToInt(packSalePriceInput);
  const parsedEffectivePackUnits =
    !weighted && costInputMode === 'pack' && parsedPackUnitsForCost > 0
      ? parsedPackUnitsForCost
      : parseDigitsToInt(defaultPackSizeInput);

  const activeStarter =
    activeStarterId !== null
      ? (QUICK_STARTER_PRESETS.find((s) => s.id === activeStarterId) ?? null)
      : null;

  const handleApplyQuickStarter = (starter: QuickStarterPreset) => {
    setActiveStarterId(starter.id);
    if (starter.supplierName) {
      setSupplierName(starter.supplierName);
    }
    const matchingCategory = storeConfig.categories.find(
      (c) => c.slug === starter.categorySlug
    );
    if (matchingCategory) {
      setCategory(matchingCategory.slug);
    } else if (starter.categorySlug === 'energeticas') {
      const bebidasFallback = storeConfig.categories.find(
        (c) => c.slug === 'bebidas'
      );
      if (bebidasFallback) {
        setCategory(bebidasFallback.slug);
      }
    }
    setPricingMode(starter.pricingMode);
    if (starter.defaultPackUnits) {
      setPackUnitsInput(starter.defaultPackUnits);
      setDefaultPackSizeInput(starter.defaultPackUnits);
    }
    if (starter.suggestedReturnableMatch) {
      setReturnableTypeId(null);
    } else {
      setReturnableTypeId(null);
    }
    setErrorMessage(null);
  };

  const trimmedMinStock = minStockInput.trim();
  const parsedMinStock =
    trimmedMinStock === ''
      ? null
      : weighted
        ? parseWeightInputToGrams(trimmedMinStock, minStockWeightUnit)
        : /^\d+$/.test(trimmedMinStock)
          ? parseDigitsToInt(trimmedMinStock)
          : null;

  const trimmedInitialStock = initialStockInput.trim();
  const parsedInitialStock =
    trimmedInitialStock === ''
      ? 0
      : weighted
        ? parseWeightInputToGrams(trimmedInitialStock, initialStockWeightUnit)
        : /^\d+$/.test(trimmedInitialStock)
          ? parseDigitsToInt(trimmedInitialStock)
          : null;

  const trimmedPackSize = defaultPackSizeInput.trim();
  const parsedPackSize =
    weighted || trimmedPackSize === ''
      ? null
      : /^\d+$/.test(trimmedPackSize)
        ? parseDigitsToInt(trimmedPackSize)
        : null;

  const supplierChips = (() => {
    const seen = new Map<string, string>();
    for (const preset of SUPPLIER_PRESETS) {
      seen.set(normalizeSupplierKey(preset), preset);
    }
    for (const custom of supplierSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSupplierKey(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    return Array.from(seen.values());
  })();

  const groupOptionValues = (() => {
    const seen = new Map<string, string>();
    for (const custom of groupSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSearchText(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    for (const preset of PRODUCT_GROUP_PRESETS) {
      const key = normalizeSearchText(preset);
      if (!seen.has(key)) {
        seen.set(key, preset);
      }
    }
    return Array.from(seen.values());
  })();

  const brandOptionValues = (() => {
    const seen = new Map<string, string>();
    for (const custom of brandSuggestions) {
      const trimmed = custom.trim();
      if (trimmed) {
        const key = normalizeSearchText(trimmed);
        if (!seen.has(key)) {
          seen.set(key, trimmed);
        }
      }
    }
    return Array.from(seen.values());
  })();

  const normalizedCurrentSupplier = normalizeSupplierKey(supplierName);
  const normalizedCurrentFormat = normalizeSearchText(formatLabel);
  const suggestedComposedName = composeSuggestedProductName(
    productGroup,
    brand,
    formatLabel
  );

  const syncNameFromAttributes = (
    nextGroup: string,
    nextBrand: string,
    nextFormat: string
  ) => {
    if (!editingProduct && !nameManuallyEdited) {
      const composed = composeSuggestedProductName(
        nextGroup,
        nextBrand,
        nextFormat
      );
      if (composed !== '') {
        setName(composed);
      }
    }
  };

  const defaultMinStockAmount = weighted
    ? storeConfig.thresholds.lowStockGrams
    : storeConfig.thresholds.lowStockUnit;

  const defaultMinStockLabel = formatStockAmount(
    defaultMinStockAmount,
    pricingMode
  );

  const priceLabel = weighted
    ? 'Precio de venta por kilo (CLP)'
    : pricingMode === 'bundle'
      ? 'Precio de venta por atado (CLP)'
      : 'Precio de venta por unidad (CLP)';

  const costLabel = weighted
    ? 'Costo referencial por kilo (CLP)'
    : 'Costo referencial (CLP)';

  const minStockLabel = weighted
    ? minStockWeightUnit === 'kg'
      ? 'Stock mínimo en kilos (opcional)'
      : 'Stock mínimo en gramos (opcional)'
    : pricingMode === 'bundle'
      ? 'Stock mínimo en atados (opcional)'
      : 'Stock mínimo en unidades (opcional)';

  const handlePricingModeChange = (nextMode: SelectablePricingMode) => {
    if (isWeightedMode(nextMode) !== weighted) {
      setMinStockInput('');
      setMinStockWeightUnit('kg');
      if (isWeightedMode(nextMode)) {
        setDefaultPackSizeInput('');
        setWholesaleMinQtyInput('');
        setWholesalePriceInput('');
      }
    }
    setPricingMode(nextMode);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const requestedSaveAndContinue =
      !editingProduct && saveAndContinueRef.current;
    saveAndContinueRef.current = false;
    if (submittingRef.current) {
      return;
    }

    const trimmedName = name.trim();
    if (trimmedName === '') {
      setErrorMessage('Ingrese el nombre del producto.');
      return;
    }

    if (
      parsedSalePrice === null ||
      parsedSalePrice <= 0 ||
      parsedSalePrice > storeConfig.limits.maxClpAmount
    ) {
      setErrorMessage(
        `Ingrese un precio de venta entero entre $1 y ${formatClp(storeConfig.limits.maxClpAmount)}.`
      );
      return;
    }

    if (parsedCost < 0 || parsedCost > storeConfig.limits.maxClpAmount) {
      setErrorMessage(
        `El costo debe estar entre $0 y ${formatClp(storeConfig.limits.maxClpAmount)}.`
      );
      return;
    }

    const trimmedWholesaleMin = wholesaleMinQtyInput.trim();
    const trimmedWholesalePrice = wholesalePriceInput.trim();
    const parsedWholesaleMin =
      trimmedWholesaleMin === '' ? null : parseDigitsToInt(trimmedWholesaleMin);
    const parsedWholesalePrice =
      trimmedWholesalePrice === '' ? null : parseDigitsToInt(trimmedWholesalePrice);

    if (!weighted && (trimmedWholesaleMin !== '' || trimmedWholesalePrice !== '')) {
      if (trimmedWholesaleMin === '' || trimmedWholesalePrice === '') {
        setErrorMessage(
          'Para activar el precio por mayor debe indicar cantidad mínima y precio por unidad.'
        );
        return;
      }
      if (parsedWholesaleMin === null || parsedWholesaleMin < 2) {
        setErrorMessage('La cantidad mínima por mayor debe ser al menos 2 unidades.');
        return;
      }
      if (
        parsedWholesalePrice === null ||
        parsedWholesalePrice <= 0 ||
        parsedWholesalePrice >= parsedSalePrice
      ) {
        setErrorMessage(
          'El precio por mayor debe ser mayor a $0 y menor que el precio normal.'
        );
        return;
      }
    }

    const maxMinStock = weighted
      ? storeConfig.limits.maxBulkGrams
      : storeConfig.limits.maxBulkQuantity;

    if (
      !editingProduct &&
      trimmedInitialStock !== '' &&
      (parsedInitialStock === null ||
        parsedInitialStock < 0 ||
        parsedInitialStock > maxMinStock)
    ) {
      setErrorMessage(
        weighted
          ? `Ingrese un stock inicial válido entre 0 g y ${formatGrams(maxMinStock)}, o déjelo vacío.`
          : `Ingrese un stock inicial entero entre 0 y ${maxMinStock.toLocaleString('es-CL')}, o déjelo vacío.`
      );
      return;
    }

    if (
      !editingProduct &&
      parsedInitialStock !== null &&
      parsedInitialStock > 0 &&
      !hasActiveOperator
    ) {
      setErrorMessage(
        'Ingrese su PIN de operador antes de guardar un producto con stock inicial.'
      );
      return;
    }

    if (
      trimmedMinStock !== '' &&
      (parsedMinStock === null ||
        parsedMinStock <= 0 ||
        parsedMinStock > maxMinStock)
    ) {
      setErrorMessage(
        weighted
          ? `Ingrese un stock mínimo válido entre 1 g y ${formatGrams(maxMinStock)}, o déjelo vacío.`
          : `Ingrese un stock mínimo entero entre 1 y ${maxMinStock.toLocaleString('es-CL')}, o déjelo vacío.`
      );
      return;
    }

    if (
      !weighted &&
      trimmedPackSize !== '' &&
      (parsedPackSize === null || parsedPackSize <= 0 || parsedPackSize > 10000)
    ) {
      setErrorMessage(
        'Las unidades por pack deben ser un número entero entre 1 y 10.000, o déjelo vacío.'
      );
      return;
    }

    const trimmedBarcode = barcode.trim();
    if (/\s/.test(trimmedBarcode)) {
      setErrorMessage('El código de barras no debe contener espacios.');
      return;
    }

    const trimmedPackBarcode = packBarcode.trim();
    const effectivePackSizeForSave = weighted
      ? null
      : costInputMode === 'pack' && parsedPackUnitsForCost > 0
        ? parsedPackUnitsForCost
        : parsedPackSize;

    if (!weighted && sellByPack) {
      if (effectivePackSizeForSave === null || effectivePackSizeForSave < 2) {
        setErrorMessage(
          'Para vender por caja o pack debe indicar cuántas unidades trae (mínimo 2).'
        );
        return;
      }
      if (
        parsedPackSalePrice === null ||
        parsedPackSalePrice <= 0 ||
        parsedPackSalePrice > storeConfig.limits.maxClpAmount
      ) {
        setErrorMessage(
          `Ingrese un precio de venta válido para la caja o pack (entre $1 y ${formatClp(storeConfig.limits.maxClpAmount)}).`
        );
        return;
      }
      if (/\s/.test(trimmedPackBarcode)) {
        setErrorMessage('El código de barras de la caja no debe contener espacios.');
        return;
      }
      if (packBarcodeSelfCollision) {
        setErrorMessage(
          'El código de barras de la caja no puede ser igual al código de la unidad.'
        );
        return;
      }
    }

    const needsOperatorForSave =
      (!editingProduct && parsedInitialStock !== null && parsedInitialStock > 0) ||
      imageChange.kind !== 'none' ||
      (editingProduct !== null &&
        (editingProduct.salePriceClp !== parsedSalePrice ||
          editingProduct.costClp !== parsedCost ||
          (editingProduct.packSalePriceClp ?? null) !==
            (!weighted && sellByPack ? parsedPackSalePrice : null) ||
          editingProduct.active !== active));

    if (needsOperatorForSave && !hasActiveOperator) {
      onRequestOperatorPin?.(
        'Active su PIN de operador para guardar este cambio sin perder lo que escribió.'
      );
      setErrorMessage(
        'Ingrese su PIN de operador para guardar (sus datos siguen intactos en este formulario).'
      );
      return;
    }

    const trimmedSupplier = supplierName.trim();
    const trimmedBrand = brand.trim();
    const trimmedFormat = formatLabel.trim();
    const trimmedGroup = productGroup.trim();

    submittingRef.current = true;
    setIsSaving(true);
    setErrorMessage(null);

    try {
      const keepOpenForNext = requestedSaveAndContinue;

      await onSave(
        {
          name: trimmedName,
          barcode: trimmedBarcode === '' ? null : trimmedBarcode,
          category,
          pricingMode,
          salePriceClp: parsedSalePrice,
          costClp: parsedCost,
          minStockAmount: parsedMinStock,
          ...(!editingProduct && parsedInitialStock && parsedInitialStock > 0
            ? { initialStockAmount: parsedInitialStock }
            : {}),
          supplierName: trimmedSupplier === '' ? null : trimmedSupplier,
          brand: trimmedBrand === '' ? null : trimmedBrand,
          formatLabel: trimmedFormat === '' ? null : trimmedFormat,
          productGroup: trimmedGroup === '' ? null : trimmedGroup,
          defaultPackSize: effectivePackSizeForSave,
          packBarcode:
            !weighted && sellByPack && trimmedPackBarcode !== ''
              ? trimmedPackBarcode
              : null,
          packSalePriceClp:
            !weighted && sellByPack ? parsedPackSalePrice : null,
          packLabel:
            !weighted && sellByPack ? packLabel.trim() || 'Caja' : null,
          quickAccess,
          usesBreadPricing: pricingMode === 'unit' ? usesBreadPricing : false,
          ...(pricingMode === 'unit'
            ? { returnableTypeId }
            : { returnableTypeId: null }),
          nextExpiryDate: nextExpiryDate.trim() === '' ? null : nextExpiryDate.trim(),
          expiryAlertDays,
          wholesaleMinQty: weighted ? null : parsedWholesaleMin,
          wholesalePriceClp: weighted ? null : parsedWholesalePrice,
          active,
        },
        editingProduct?.id ?? null,
        imageChange
      );

      if (keepOpenForNext) {
        playScannerTone('scan_ok');
        const hadBarcode = trimmedBarcode !== '';
        setSessionCreatedCount((prev) => prev + 1);
        setName('');
        setNameManuallyEdited(false);
        setBarcode('');
        setBarcodeScannedHint(false);
        setPackBarcode('');
        setPackBarcodeScannedHint(false);
        setNextExpiryDate('');
        setExpiryAlertDays(5);
        setPendingDiscardClose(false);
        if (!keepFlavorAttrs) {
          setBrand('');
          setFormatLabel('');
          setMinStockInput('');
          setWholesaleMinQtyInput('');
          setWholesalePriceInput('');
          setPackSalePriceInput('');
          setSalePriceInput(
            pricingMode === 'unit' && usesBreadPricing
              ? String(storeConfig.breadPricing.salePriceUnitClp)
              : ''
          );
          setCostInput(
            pricingMode === 'unit' && usesBreadPricing
              ? String(storeConfig.breadPricing.computedUnitCostClp)
              : '0'
          );
          setPackCostInput('');
        }
        setInitialStockInput('');
        setImageChange({ kind: 'none' });
        setErrorMessage(null);
        nameBurstRef.current = { chars: '', lastTime: 0 };
        initialFormSigRef.current = buildFormSignature({
          name: '',
          barcode: '',
          category,
          pricingMode,
          salePriceInput: keepFlavorAttrs
            ? salePriceInput
            : pricingMode === 'unit' && usesBreadPricing
              ? String(storeConfig.breadPricing.salePriceUnitClp)
              : '',
          costInput: keepFlavorAttrs
            ? costInput
            : pricingMode === 'unit' && usesBreadPricing
              ? String(storeConfig.breadPricing.computedUnitCostClp)
              : '0',
          packCostInput: keepFlavorAttrs ? packCostInput : '',
          sellByPack,
          packLabel,
          packSalePriceInput: keepFlavorAttrs ? packSalePriceInput : '',
          packBarcode: '',
          defaultPackSizeInput,
          initialStockInput: '',
          minStockInput: keepFlavorAttrs ? minStockInput : '',
          supplierName,
          brand: keepFlavorAttrs ? brand : '',
          formatLabel: keepFlavorAttrs ? formatLabel : '',
          productGroup,
          nextExpiryDate: '',
          wholesaleMinQtyInput: keepFlavorAttrs ? wholesaleMinQtyInput : '',
          wholesalePriceInput: keepFlavorAttrs ? wholesalePriceInput : '',
          quickAccess,
          active,
        });
        window.setTimeout(() => {
          if (hadBarcode) {
            barcodeInputRef.current?.focus();
          } else {
            nameInputRef.current?.focus();
          }
        }, 20);
      } else {
        onClose();
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo guardar el producto.'
      );
    } finally {
      submittingRef.current = false;
      saveAndContinueRef.current = false;
      setIsSaving(false);
    }
  };

  const previewImageUrl =
    imageChange.kind === 'upload'
      ? imageChange.dataUrl
      : imageChange.kind === 'remove'
        ? null
        : (editingProduct?.imageUrl ?? null);

  const handleImageFileSelected = async (file: File | null) => {
    if (!file || isSaving || isProcessingImage) {
      return;
    }
    setErrorMessage(null);
    setIsProcessingImage(true);
    try {
      const preparedDataUrl = await prepareProductImageDataUrl(file);
      setImageChange({ kind: 'upload', dataUrl: preparedDataUrl });
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : 'No se pudo procesar la foto seleccionada.'
      );
    } finally {
      setIsProcessingImage(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={() => {
        if (!isSaving) {
          requestClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <div className="modal-title-row">
              <h2 id="product-modal-title" className="modal-title">
                {editingProduct
                  ? 'Editar producto'
                  : variantSourceProduct
                    ? 'Nueva presentación / variante'
                    : 'Nuevo producto'}
              </h2>
              {!editingProduct && sessionCreatedCount > 0 && (
                <span className="pill pill--success tabular-nums">
                  Agregados: {sessionCreatedCount}
                </span>
              )}
            </div>
            {!editingProduct && variantSourceProduct && (
              <p className="panel-subtitle">
                Basado en <strong>{variantSourceProduct.name}</strong> · Ajuste
                tamaño, marca, código de barras y precios.
              </p>
            )}
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={requestClose}
            disabled={isSaving}
          >
            Cerrar
          </button>
        </div>

        {pendingDiscardClose && (
          <div
            className="alert alert--warning alert--compact alert--action"
            role="alert"
          >
            <span>Tiene cambios sin guardar. ¿Descartar y cerrar?</span>
            <div className="alert-action-group">
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => setPendingDiscardClose(false)}
              >
                Seguir editando
              </button>
              <button
                type="button"
                className="btn btn--danger btn--sm"
                onClick={() => {
                  setPendingDiscardClose(false);
                  onClose();
                }}
              >
                Sí, descartar
              </button>
            </div>
          </div>
        )}

        <form onSubmit={(event) => void handleSubmit(event)} className="form-stack">
          {errorMessage && (
            <div
              className={`alert alert--error ${
                !hasActiveOperator && errorMessage.includes('PIN')
                  ? 'alert--action'
                  : ''
              }`}
              role="alert"
            >
              <span>{errorMessage}</span>
              {!hasActiveOperator &&
                errorMessage.includes('PIN') &&
                onRequestOperatorPin && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() =>
                      onRequestOperatorPin(
                        'Active su PIN de operador para guardar sin perder sus cambios.'
                      )
                    }
                  >
                    Ingresar PIN
                  </button>
                )}
            </div>
          )}

          {/* 0. Quick-Starter Templates (Coca-Cola, CCU, Fruna, Energéticas, etc.) */}
          {!editingProduct && (
            <div className="quick-starter-bar" role="group" aria-label="Plantillas rápidas de proveedor">
              <span className="filter-bar-label">Atajo rápido:</span>
              <div className="filter-pills">
                {QUICK_STARTER_PRESETS.map((starter) => (
                  <button
                    key={starter.id}
                    type="button"
                    className={`chip-btn chip-btn--sm quick-starter-btn ${
                      activeStarterId === starter.id ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => handleApplyQuickStarter(starter)}
                    disabled={isSaving}
                  >
                    {starter.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Barcode-First Row with Live Duplicate Detection */}
          <div className="field">
            <div className="field-label-row">
              <label htmlFor="product-barcode" className="field-label">
                Código de barras (opcional)
              </label>
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => {
                  setBarcodeScannedHint(false);
                  barcodeInputRef.current?.focus();
                  barcodeInputRef.current?.select();
                }}
                disabled={isSaving}
              >
                Escanear
              </button>
            </div>
            <input
              ref={barcodeInputRef}
              id="product-barcode"
              type="text"
              className="input input--mono"
              value={barcode}
              onChange={(event) => {
                setBarcode(event.target.value);
                setBarcodeScannedHint(false);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === 'Tab') {
                  const { code, layoutCorrected } = sanitizeScannerText(
                    barcode,
                    { fixChileanHidLayout: true }
                  );
                  if (event.key === 'Enter') {
                    event.preventDefault();
                  }
                  if (code !== '') {
                    if (code !== barcode) {
                      setBarcode(code);
                    }
                    const isDup =
                      findProductByBarcode(otherProductsBarcodeMap, code) !==
                      undefined;
                    if (event.key === 'Tab' && (isDup || layoutCorrected)) {
                      event.preventDefault();
                    }
                    if (event.key === 'Enter' || !barcodeScannedHint) {
                      setBarcodeScannedHint(true);
                      playScannerTone(isDup ? 'scan_not_found' : 'scan_ok');
                    }
                    if (event.key === 'Enter' && !isDup) {
                      if (name.trim() !== '') {
                        salePriceInputRef.current?.focus();
                        salePriceInputRef.current?.select();
                      } else {
                        nameInputRef.current?.focus();
                      }
                    }
                  }
                }
              }}
              placeholder="Pase el lector aquí o déjelo vacío si se vende sin código"
              maxLength={64}
              disabled={isSaving}
            />
            {duplicateBarcodeProduct && (
              <div
                className="alert alert--warning alert--compact alert--action barcode-dup-alert"
                role="alert"
              >
                <span>
                  Ya existe con este código:{' '}
                  <strong>{duplicateBarcodeProduct.name}</strong> (
                  {formatClp(duplicateBarcodeProduct.salePriceClp)})
                </span>
                {onSwitchToEditProduct && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => onSwitchToEditProduct(duplicateBarcodeProduct)}
                  >
                    Editar ese producto
                  </button>
                )}
              </div>
            )}
            {!duplicateBarcodeProduct &&
              barcodeScannedHint &&
              barcode.trim() !== '' && (
                <span className="field-hint text-success-strong">
                  Código leído: {barcode.trim()} · Complete el nombre y precios.
                </span>
              )}
          </div>

          {activeStarter &&
            (activeStarter.brands.length > 0 ||
              activeStarter.formats.length > 0) && (
              <div className="quick-starter-helpers">
                {activeStarter.brands.length > 0 && (
                  <div className="preset-row">
                    <span className="field-hint">Marca:</span>
                    {activeStarter.brands.map((b) => (
                      <button
                        key={b}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          brand === b ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          setBrand(b);
                          if (!editingProduct && !nameManuallyEdited) {
                            setName(
                              [b, formatLabel.trim()]
                                .filter((p) => p !== '')
                                .join(' ')
                            );
                          }
                        }}
                        disabled={isSaving}
                      >
                        {b}
                      </button>
                    ))}
                  </div>
                )}
                {activeStarter.formats.length > 0 && (
                  <div className="preset-row">
                    <span className="field-hint">Tamaño:</span>
                    {activeStarter.formats.map((fmt) => (
                      <button
                        key={fmt}
                        type="button"
                        className={`chip-btn chip-btn--sm ${
                          formatLabel === fmt ? 'chip-btn--active' : ''
                        }`}
                        onClick={() => {
                          setFormatLabel(fmt);
                          if (!editingProduct && !nameManuallyEdited) {
                            setName(
                              [brand.trim(), fmt]
                                .filter((p) => p !== '')
                                .join(' ')
                            );
                          }
                        }}
                        disabled={isSaving}
                      >
                        {fmt}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

          {/* 1. Core Essentials Always Visible */}
          <div className="field">
            <div className="field-label-row">
              <label htmlFor="product-name" className="field-label">
                Nombre del producto
              </label>
              {suggestedComposedName !== '' &&
                suggestedComposedName !== name.trim() && (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setName(suggestedComposedName);
                      setNameManuallyEdited(false);
                    }}
                    disabled={isSaving}
                  >
                    Armar: "{suggestedComposedName}"
                  </button>
                )}
            </div>
            <input
              ref={nameInputRef}
              id="product-name"
              type="text"
              className="input input--lg"
              value={name}
              onChange={(event) => {
                const nextVal = event.target.value;
                setName(nextVal);
                setNameManuallyEdited(nextVal.trim() !== '');
              }}
              onKeyDown={(event) => {
                const now = Date.now();
                if (event.key === 'Enter') {
                  const burst = nameBurstRef.current;
                  nameBurstRef.current = { chars: '', lastTime: 0 };
                  if (
                    burst.chars.length >= 6 &&
                    now - burst.lastTime <= 220 &&
                    /^[A-Za-z0-9._+-='¿¡]+$/.test(burst.chars)
                  ) {
                    event.preventDefault();
                    if (name.endsWith(burst.chars)) {
                      const cleanedName = name.slice(0, -burst.chars.length);
                      setName(cleanedName);
                      setNameManuallyEdited(cleanedName.trim() !== '');
                    }
                    const { code } = sanitizeScannerText(burst.chars, {
                      fixChileanHidLayout: true,
                    });
                      if (code !== '') {
                        const routeToPack =
                          sellByPack &&
                          barcode.trim() !== '' &&
                          packBarcode.trim() === '';
                        if (routeToPack) {
                          setPackBarcode(code);
                          setPackBarcodeScannedHint(true);
                          const isDup =
                            code.toLowerCase() ===
                              barcode.trim().toLowerCase() ||
                            findProductByBarcode(
                              otherProductsBarcodeMap,
                              code
                            ) !== undefined;
                          playScannerTone(isDup ? 'scan_not_found' : 'scan_ok');
                        } else {
                          setBarcode(code);
                          setBarcodeScannedHint(true);
                          const isDup =
                            findProductByBarcode(
                              otherProductsBarcodeMap,
                              code
                            ) !== undefined;
                          playScannerTone(isDup ? 'scan_not_found' : 'scan_ok');
                        }
                      }
                    return;
                  }
                } else if (
                  !event.ctrlKey &&
                  !event.altKey &&
                  !event.metaKey &&
                  event.key.length === 1 &&
                  !/\s/.test(event.key)
                ) {
                  const prev = nameBurstRef.current;
                  if (prev.chars.length > 0 && now - prev.lastTime <= 65) {
                    nameBurstRef.current = {
                      chars: prev.chars + event.key,
                      lastTime: now,
                    };
                  } else {
                    nameBurstRef.current = {
                      chars: event.key,
                      lastTime: now,
                    };
                  }
                } else if (
                  event.key !== 'Shift' &&
                  event.key !== 'Dead' &&
                  event.key !== 'CapsLock'
                ) {
                  nameBurstRef.current = { chars: '', lastTime: 0 };
                }
              }}
              onBlur={() => {
                nameBurstRef.current = { chars: '', lastTime: 0 };
              }}
              placeholder="Ej: Pan hallulla, Tomates, Cargador USB-C"
              maxLength={120}
              required
              disabled={isSaving}
            />
            {similarNameProduct && (
              <div
                className="alert alert--warning alert--compact alert--action"
                role="status"
              >
                <span>
                  ¿Ya existe en tu catálogo?{' '}
                  <strong>{similarNameProduct.name}</strong> (
                  {formatClp(similarNameProduct.salePriceClp)})
                </span>
                {onSwitchToEditProduct && (
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => onSwitchToEditProduct(similarNameProduct)}
                  >
                    Editar ese producto
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="product-category" className="field-label">
              Categoría
            </label>
            <select
              id="product-category"
              className="input"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
              disabled={isSaving}
            >
              {storeConfig.categories.map((cat) => (
                <option key={cat.slug} value={cat.slug}>
                  {cat.name}
                </option>
              ))}
            </select>
            <span className="field-hint">
              Cualquier categoría puede venderse por unidad, por peso o por
              atado.
            </span>
          </div>

          <div className="field">
            <span className="field-label">¿Cómo se vende?</span>
            <div
              className="pricing-mode-cards"
              role="radiogroup"
              aria-label="Forma de venta del producto"
            >
              {PRICING_MODE_CARDS.map((card) => {
                const isSelected = pricingMode === card.mode;
                return (
                  <button
                    key={card.mode}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    className={`pricing-mode-card ${
                      isSelected ? 'pricing-mode-card--active' : ''
                    }`}
                    onClick={() => handlePricingModeChange(card.mode)}
                    disabled={isSaving}
                  >
                    <strong>{card.title}</strong>
                    <span>{card.example}</span>
                  </button>
                );
              })}
            </div>
            {editingProduct && editingProduct.stockAmount !== 0 && (
              <span className="field-hint">
                Stock actual:{' '}
                {formatStockAmount(
                  editingProduct.stockAmount,
                  editingProduct.pricingMode
                )}
                . Cambiar entre unidad y peso requiere stock en 0.
              </span>
            )}
          </div>

          <div className="form-grid-2">
            <div className="field">
              <label htmlFor="product-sale-price" className="field-label">
                {priceLabel}
              </label>
              <input
                ref={salePriceInputRef}
                id="product-sale-price"
                type="text"
                inputMode="numeric"
                maxLength={9}
                className="input input--lg input--numeric"
                value={salePriceInput}
                onChange={(event) =>
                  setSalePriceInput(
                    event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                  )
                }
                placeholder="Ej: 250"
                required
                disabled={isSaving}
              />
              {parsedSalePrice !== null && parsedSalePrice > 0 && (
                <span className="field-hint">
                  Se verá como:{' '}
                  <strong>{formatPriceWithUnit(parsedSalePrice, pricingMode)}</strong>
                </span>
              )}
            </div>

            <div className="field">
              <div className="field-label-row">
                <label
                  htmlFor={
                    costInputMode === 'pack'
                      ? 'product-pack-cost'
                      : 'product-cost'
                  }
                  className="field-label"
                >
                  {costInputMode === 'pack'
                    ? weighted
                      ? 'Costo caja / saco / malla ($)'
                      : 'Costo caja / display ($)'
                    : costLabel}
                </label>
                <div className="inline-unit-toggle">
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      costInputMode === 'unit' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setCostInputMode('unit')}
                    disabled={isSaving}
                  >
                    {weighted ? 'Por kilo' : '1 unid.'}
                  </button>
                  <button
                    type="button"
                    className={`chip-btn chip-btn--sm ${
                      costInputMode === 'pack' ? 'chip-btn--active' : ''
                    }`}
                    onClick={() => setCostInputMode('pack')}
                    disabled={isSaving}
                  >
                    {weighted ? 'Por caja / saco' : 'Por caja'}
                  </button>
                </div>
              </div>

              {costInputMode === 'pack' ? (
                <div className="cost-mode-box">
                  <div className="cost-mode-row">
                    <input
                      id="product-pack-cost"
                      type="text"
                      inputMode="numeric"
                      maxLength={9}
                      className="input input--numeric"
                      value={packCostInput}
                      onChange={(event) =>
                        setPackCostInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                        )
                      }
                      placeholder={weighted ? 'Ej: 16000' : 'Ej: 8400'}
                      disabled={isSaving}
                    />
                    <span className="cost-mode-sep">÷</span>
                    {weighted ? (
                      <input
                        type="text"
                        inputMode="decimal"
                        maxLength={7}
                        className="input input--numeric"
                        aria-label="Total de kilos de la caja o saco"
                        value={packKgInput}
                        onChange={(event) =>
                          setPackKgInput(
                            event.target.value
                              .replace(/[^\d.,]/g, '')
                              .slice(0, 7)
                          )
                        }
                        placeholder="18 kg"
                        disabled={isSaving}
                      />
                    ) : (
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={4}
                        className="input input--numeric"
                        aria-label="Unidades por caja o display"
                        value={packUnitsInput}
                        onChange={(event) => {
                          const clean = event.target.value
                            .replace(/[^\d]/g, '')
                            .slice(0, 4);
                          setPackUnitsInput(clean);
                          setDefaultPackSizeInput(clean);
                        }}
                        placeholder="6"
                        disabled={isSaving}
                      />
                    )}
                  </div>
                  <div className="preset-row">
                    {(weighted ? [10, 15, 18, 20, 25] : [6, 8, 9, 12, 18, 24, 36]).map(
                      (sz) => (
                        <button
                          key={sz}
                          type="button"
                          className={`chip-btn chip-btn--sm ${
                            (weighted ? packKgInput : packUnitsInput) === String(sz)
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            if (weighted) {
                              setPackKgInput(String(sz));
                            } else {
                              setPackUnitsInput(String(sz));
                              setDefaultPackSizeInput(String(sz));
                            }
                          }}
                          disabled={isSaving}
                        >
                          {weighted ? `${sz} kg` : `×${sz}`}
                        </button>
                      )
                    )}
                  </div>
                  {computedCostFromPack !== null && (
                    <span className="field-hint tabular-nums">
                      {weighted ? 'Costo por kilo:' : 'Costo por unidad:'}{' '}
                      <strong>{formatClp(computedCostFromPack)}</strong>
                    </span>
                  )}
                </div>
              ) : (
                <input
                  id="product-cost"
                  type="text"
                  inputMode="numeric"
                  maxLength={9}
                  className="input input--lg input--numeric"
                  value={costInput}
                  onChange={(event) =>
                    setCostInput(
                      event.target.value.replace(/[^\d]/g, '').slice(0, 9)
                    )
                  }
                  placeholder="Ej: 150"
                  disabled={isSaving}
                />
              )}

              {parsedCost > 0 && (
                <div className="margin-suggest-row">
                  <span className="field-hint">Sugerir venta:</span>
                  {[25, 30, 40].map((pct) => {
                    const suggested = roundChileanSuggestedPrice(
                      parsedCost * (1 + pct / 100)
                    );
                    return (
                      <button
                        key={pct}
                        type="button"
                        className="chip-btn chip-btn--sm tabular-nums"
                        onClick={() => setSalePriceInput(String(suggested))}
                        disabled={isSaving}
                      >
                        +{pct}% ({formatClp(suggested)})
                      </button>
                    );
                  })}
                </div>
              )}

              <span className="field-hint">
                {parsedSalePrice !== null &&
                parsedSalePrice > 0 &&
                parsedCost > 0 ? (
                  parsedCost >= parsedSalePrice ? (
                    <span className="text-danger-strong">
                      Ojo: el costo es igual o mayor al precio de venta.
                    </span>
                  ) : (
                    <>
                      Ganancia:{' '}
                      <strong className="text-success-strong tabular-nums">
                        +{formatClp(parsedSalePrice - parsedCost)} (
                        {Math.round(
                          ((parsedSalePrice - parsedCost) / parsedSalePrice) *
                            100
                        )}
                        %)
                      </strong>
                      {!weighted &&
                      costInputMode === 'pack' &&
                      parsedPackUnitsForCost > 0
                        ? ` · Caja: +${formatClp(
                            (parsedSalePrice - parsedCost) *
                              parsedPackUnitsForCost
                          )}`
                        : null}
                    </>
                  )
                ) : (
                  'Opcional (puede dejarlo en 0)'
                )}
              </span>
            </div>
          </div>

          {editingProduct ? (
            <div className="field">
              <span className="field-label">Stock actual en bodega</span>
              <div className="cell-badges">
                <span className="pill pill--neutral tabular-nums">
                  {formatStockWithPacks(
                    editingProduct.stockAmount,
                    editingProduct.pricingMode,
                    editingProduct.defaultPackSize,
                    editingProduct.packLabel
                  )}
                </span>
              </div>
              <span className="field-hint">
                Para corregir stock físico, use Bodega y Prov. → Stock actual.
              </span>
            </div>
          ) : (
            <div className="field">
              <div className="field-label-row">
                <label htmlFor="product-initial-stock" className="field-label">
                  Stock inicial (opcional)
                </label>
                {weighted && (
                  <div
                    className="segmented-control segmented-control--tight"
                    role="tablist"
                    aria-label="Unidad de stock inicial"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={initialStockWeightUnit === 'kg'}
                      className={`segmented-btn ${
                        initialStockWeightUnit === 'kg'
                          ? 'segmented-btn--active'
                          : ''
                      }`}
                      onClick={() => {
                        if (initialStockWeightUnit !== 'kg') {
                          if (parsedInitialStock && parsedInitialStock > 0) {
                            setInitialStockInput(
                              formatGramsAsKgInput(parsedInitialStock)
                            );
                          }
                          setInitialStockWeightUnit('kg');
                        }
                      }}
                      disabled={isSaving}
                    >
                      kg
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={initialStockWeightUnit === 'g'}
                      className={`segmented-btn ${
                        initialStockWeightUnit === 'g'
                          ? 'segmented-btn--active'
                          : ''
                      }`}
                      onClick={() => {
                        if (initialStockWeightUnit !== 'g') {
                          if (parsedInitialStock && parsedInitialStock > 0) {
                            setInitialStockInput(String(parsedInitialStock));
                          }
                          setInitialStockWeightUnit('g');
                        }
                      }}
                      disabled={isSaving}
                    >
                      g
                    </button>
                  </div>
                )}
              </div>
              <input
                id="product-initial-stock"
                type="text"
                inputMode={
                  weighted && initialStockWeightUnit === 'kg'
                    ? 'decimal'
                    : 'numeric'
                }
                className="input input--numeric"
                value={initialStockInput}
                onChange={(event) => {
                  const raw = event.target.value;
                  setInitialStockInput(
                    weighted && initialStockWeightUnit === 'kg'
                      ? raw.replace(/[^\d.,]/g, '')
                      : raw.replace(/[^\d]/g, '')
                  );
                }}
                placeholder={
                  weighted
                    ? initialStockWeightUnit === 'kg'
                      ? 'Ej: 10 (vacío = 0)'
                      : 'Ej: 500 (vacío = 0)'
                    : 'Ej: 24 (vacío = 0)'
                }
                disabled={isSaving}
              />
              {parsedInitialStock !== null &&
                parsedInitialStock > 0 &&
                !hasActiveOperator && (
                  <div className="alert alert--warning alert--compact alert--action">
                    <span>
                      Para guardar stock inicial debe ingresar su PIN.
                    </span>
                    {onRequestOperatorPin && (
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() =>
                          onRequestOperatorPin(
                            'Active su PIN de operador para registrar el stock inicial sin perder sus datos.'
                          )
                        }
                      >
                        Ingresar PIN sin perder datos
                      </button>
                    )}
                  </div>
                )}
            </div>
          )}

          {/* Dual-selling: sell the same unified stock by unit AND by closed box/display/pack */}
          {!weighted && (
            <div className="scanner-binder-box" style={{ marginTop: 4 }}>
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={sellByPack}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setSellByPack(checked);
                    if (
                      checked &&
                      (parseDigitsToInt(defaultPackSizeInput) ?? 0) < 2
                    ) {
                      const fallback =
                        (parseDigitsToInt(packUnitsInput) ?? 0) >= 2
                          ? packUnitsInput
                          : '6';
                      setDefaultPackSizeInput(fallback);
                      setPackUnitsInput(fallback);
                    }
                  }}
                  disabled={isSaving}
                />
                <span>
                  <strong>También se vende por caja / display / pack</strong>{' '}
                  (descuenta del mismo stock)
                </span>
              </label>

              {sellByPack && (
                <div className="form-stack" style={{ marginTop: 8 }}>
                  <div className="field">
                    <span className="field-label">Nombre del empaque</span>
                    <div className="preset-row" style={{ marginBottom: 6 }}>
                      {PACK_LABEL_PRESETS.map((lbl) => (
                        <button
                          key={lbl}
                          type="button"
                          className={`chip-btn chip-btn--sm ${
                            packLabel === lbl ? 'chip-btn--active' : ''
                          }`}
                          onClick={() => setPackLabel(lbl)}
                          disabled={isSaving}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <input
                      id="product-pack-label"
                      type="text"
                      className="input"
                      maxLength={24}
                      value={packLabel}
                      onChange={(e) => setPackLabel(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                        }
                      }}
                      placeholder="Ej: Caja, Display, Pack, Bandeja"
                      disabled={isSaving}
                    />
                  </div>

                  <div className="form-grid-2">
                    <div className="field">
                      <label
                        htmlFor="product-sell-pack-units"
                        className="field-label"
                      >
                        Unidades que trae la {(packLabel.trim() || 'caja').toLowerCase()}
                      </label>
                      <input
                        id="product-sell-pack-units"
                        type="text"
                        inputMode="numeric"
                        maxLength={5}
                        className="input input--numeric"
                        value={
                          costInputMode === 'pack'
                            ? packUnitsInput
                            : defaultPackSizeInput
                        }
                        onChange={(e) => {
                          const clean = e.target.value
                            .replace(/[^\d]/g, '')
                            .slice(0, 5);
                          setDefaultPackSizeInput(clean);
                          setPackUnitsInput(clean);
                        }}
                        placeholder="Ej: 10"
                        disabled={isSaving}
                      />
                    </div>

                    <div className="field">
                      <label
                        htmlFor="product-pack-sale-price"
                        className="field-label"
                      >
                        Precio de la {(packLabel.trim() || 'caja').toLowerCase()} completa ($)
                      </label>
                      <input
                        ref={packSalePriceInputRef}
                        id="product-pack-sale-price"
                        type="text"
                        inputMode="numeric"
                        maxLength={9}
                        className="input input--numeric"
                        value={packSalePriceInput}
                        onChange={(e) =>
                          setPackSalePriceInput(
                            e.target.value.replace(/[^\d]/g, '').slice(0, 9)
                          )
                        }
                        placeholder="Ej: 3200"
                        disabled={isSaving}
                      />
                    </div>
                  </div>

                  {parsedEffectivePackUnits !== null &&
                    parsedEffectivePackUnits >= 2 &&
                    parsedCost > 0 && (
                      <div className="margin-suggest-row">
                        <span className="field-hint">
                          Sugerir {(packLabel.trim() || 'caja').toLowerCase()}:
                        </span>
                        {[25, 30, 40].map((pct) => {
                          const suggested = roundChileanSuggestedPrice(
                            parsedCost *
                              parsedEffectivePackUnits *
                              (1 + pct / 100)
                          );
                          return (
                            <button
                              key={pct}
                              type="button"
                              className="chip-btn chip-btn--sm tabular-nums"
                              onClick={() =>
                                setPackSalePriceInput(String(suggested))
                              }
                              disabled={isSaving}
                            >
                              +{pct}% ({formatClp(suggested)})
                            </button>
                          );
                        })}
                      </div>
                    )}

                  {parsedEffectivePackUnits !== null &&
                    parsedEffectivePackUnits >= 2 &&
                    parsedPackSalePrice !== null &&
                    parsedPackSalePrice > 0 && (
                      <span className="field-hint tabular-nums">
                        Equivale a{' '}
                        <strong>
                          {formatClp(
                            Math.round(
                              parsedPackSalePrice / parsedEffectivePackUnits
                            )
                          )}{' '}
                          c/u
                        </strong>
                        {parsedSalePrice !== null &&
                        parsedSalePrice * parsedEffectivePackUnits >
                          parsedPackSalePrice
                          ? ` · Ahorra ${formatClp(
                              parsedSalePrice * parsedEffectivePackUnits -
                                parsedPackSalePrice
                            )} vs ${parsedEffectivePackUnits} sueltos`
                          : ''}
                        {parsedCost > 0
                          ? ` · Ganancia: +${formatClp(
                              parsedPackSalePrice -
                                parsedCost * parsedEffectivePackUnits
                            )}`
                          : ''}
                      </span>
                    )}

                  <div className="field">
                    <div className="field-label-row">
                      <label
                        htmlFor="product-pack-barcode"
                        className="field-label"
                      >
                        Código de barras de la {(packLabel.trim() || 'caja').toLowerCase()} (opcional)
                      </label>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => {
                          setPackBarcodeScannedHint(false);
                          packBarcodeInputRef.current?.focus();
                          packBarcodeInputRef.current?.select();
                        }}
                        disabled={isSaving}
                      >
                        Escanear caja
                      </button>
                    </div>
                    <input
                      ref={packBarcodeInputRef}
                      id="product-pack-barcode"
                      type="text"
                      className="input input--mono"
                      value={packBarcode}
                      onChange={(event) => {
                        setPackBarcode(event.target.value);
                        setPackBarcodeScannedHint(false);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === 'Tab') {
                          const { code, layoutCorrected } = sanitizeScannerText(
                            packBarcode,
                            { fixChileanHidLayout: true }
                          );
                          if (event.key === 'Enter') {
                            event.preventDefault();
                          }
                          if (code !== '') {
                            if (code !== packBarcode) {
                              setPackBarcode(code);
                            }
                            const selfDup =
                              barcode.trim() !== '' &&
                              code.toLowerCase() ===
                                barcode.trim().toLowerCase();
                            const isDup =
                              selfDup ||
                              findProductByBarcode(
                                otherProductsBarcodeMap,
                                code
                              ) !== undefined;
                            if (event.key === 'Tab' && (isDup || layoutCorrected)) {
                              event.preventDefault();
                            }
                            if (event.key === 'Enter' || !packBarcodeScannedHint) {
                              setPackBarcodeScannedHint(true);
                              playScannerTone(
                                isDup ? 'scan_not_found' : 'scan_ok'
                              );
                            }
                            if (event.key === 'Enter' && !isDup) {
                              packSalePriceInputRef.current?.focus();
                              packSalePriceInputRef.current?.select();
                            }
                          }
                        }
                      }}
                      placeholder="Pase el lector por el código de la caja cerrada"
                      maxLength={64}
                      disabled={isSaving}
                    />
                    {packBarcodeSelfCollision && (
                      <div
                        className="alert alert--warning alert--compact"
                        role="alert"
                      >
                        El código de la caja no puede ser igual al código de la
                        unidad.
                      </div>
                    )}
                    {duplicatePackBarcodeProduct && (
                      <div
                        className="alert alert--warning alert--compact alert--action barcode-dup-alert"
                        role="alert"
                      >
                        <span>
                          Ya existe con este código:{' '}
                          <strong>{duplicatePackBarcodeProduct.name}</strong> (
                          {formatClp(duplicatePackBarcodeProduct.salePriceClp)})
                        </span>
                        {onSwitchToEditProduct && (
                          <button
                            type="button"
                            className="btn btn--secondary btn--sm"
                            onClick={() =>
                              onSwitchToEditProduct(duplicatePackBarcodeProduct)
                            }
                          >
                            Editar ese producto
                          </button>
                        )}
                      </div>
                    )}
                    {!packBarcodeSelfCollision &&
                      !duplicatePackBarcodeProduct &&
                      packBarcodeScannedHint &&
                      packBarcode.trim() !== '' && (
                        <span className="field-hint text-success-strong">
                          Código de caja leído: {packBarcode.trim()}
                        </span>
                      )}
                  </div>
                </div>
              )}
            </div>
          )}

          {pricingMode === 'unit' &&
            storeConfig.returnableTypes.length > 0 && (
              <div className="field">
                <label htmlFor="product-returnable" className="field-label">
                  ¿Es botella retornable?
                </label>
                <select
                  id="product-returnable"
                  className="input"
                  value={returnableTypeId ?? ''}
                  onChange={(event) => {
                    const raw = event.target.value;
                    setReturnableTypeId(raw === '' ? null : Number(raw));
                  }}
                  disabled={isSaving}
                >
                  <option value="">No (envase desechable)</option>
                  {storeConfig.returnableTypes.map((ret) => (
                    <option key={ret.id} value={ret.id}>
                      {ret.name} ({formatClp(ret.depositClp)} ·{' '}
                      {ret.containerLabel} ×{ret.bottlesPerCrate})
                    </option>
                  ))}
                </select>
              </div>
            )}

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={quickAccess}
              onChange={(event) => setQuickAccess(event.target.checked)}
              disabled={isSaving}
            />
            <span>Mostrar como botón rápido en el mostrador</span>
          </label>

          {pricingMode === 'unit' &&
            (category === 'pan' ||
              storeConfig.categories.find((c) => c.slug === category)
                ?.iconKey === 'bread' ||
              usesBreadPricing) && (
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={usesBreadPricing}
                  onChange={(event) => {
                    const checked = event.target.checked;
                    setUsesBreadPricing(checked);
                    if (checked && !editingProduct) {
                      setSalePriceInput(
                        String(storeConfig.breadPricing.salePriceUnitClp)
                      );
                      setCostInput(
                        String(storeConfig.breadPricing.computedUnitCostClp)
                      );
                    }
                  }}
                  disabled={isSaving}
                />
                <span>
                  Usa el precio oficial del pan (
                  {formatClp(storeConfig.breadPricing.salePriceUnitClp)} c/u)
                </span>
              </label>
            )}

          {/* 2. Progressive Disclosure for Optional Details */}
          <div className="optional-details-wrap">
            <button
              type="button"
              className="optional-details-toggle"
              aria-expanded={showMoreDetails}
              onClick={() => setShowMoreDetails((prev) => !prev)}
            >
              <span>
                {showMoreDetails
                  ? 'Ocultar detalles opcionales'
                  : 'Más detalles opcionales (foto, marca, proveedor, stock mínimo)'}
              </span>
              {!showMoreDetails &&
                (previewImageUrl ||
                  productGroup.trim() ||
                  brand.trim() ||
                  formatLabel.trim() ||
                  supplierName.trim() ||
                  minStockInput.trim() ||
                  defaultPackSizeInput.trim() ||
                  nextExpiryDate.trim() ||
                  wholesaleMinQtyInput.trim() ||
                  wholesalePriceInput.trim() ||
                  (editingProduct !== null && !active)) && (
                  <span className="pill pill--info pill--xs">Con datos</span>
                )}
            </button>

            {showMoreDetails && (
              <div className="optional-details-body form-stack">
                <div className="field">
                  <div className="field-label-row">
                    <span className="field-label">
                      Foto del producto (opcional)
                    </span>
                    {previewImageUrl && (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        onClick={() => setImageChange({ kind: 'remove' })}
                        disabled={isSaving || isProcessingImage}
                      >
                        <TrashIcon size={14} />
                        <span>Quitar foto</span>
                      </button>
                    )}
                  </div>

                  <div
                    className={`photo-dropzone ${
                      isDragActive ? 'photo-dropzone--drag' : ''
                    }`}
                    onDragOver={(event) => {
                      event.preventDefault();
                      if (!isSaving && !isProcessingImage) {
                        setIsDragActive(true);
                      }
                    }}
                    onDragLeave={() => setIsDragActive(false)}
                    onDrop={(event) => {
                      event.preventDefault();
                      setIsDragActive(false);
                      const droppedFile = event.dataTransfer.files?.[0] ?? null;
                      void handleImageFileSelected(droppedFile);
                    }}
                  >
                    <button
                      type="button"
                      className="photo-dropzone-trigger"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={isSaving || isProcessingImage}
                    >
                      <ProductImageFrame
                        imageUrl={previewImageUrl}
                        category={category}
                        productName={name.trim() || 'Vista previa del producto'}
                        size="dropzone"
                        showPlaceholderPrompt
                        promptLabel={
                          isProcessingImage
                            ? 'Optimizando foto…'
                            : 'Toque o arrastre una foto aquí'
                        }
                      />
                      {previewImageUrl && (
                        <span className="photo-dropzone-overlay">
                          <CameraIcon size={16} />
                          <span>
                            {isProcessingImage
                              ? 'Optimizando…'
                              : 'Cambiar foto'}
                          </span>
                        </span>
                      )}
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      aria-label="Seleccionar foto del producto"
                      onChange={(event) => {
                        const chosen = event.target.files?.[0] ?? null;
                        void handleImageFileSelected(chosen);
                      }}
                    />
                  </div>
                  <span className="field-hint">
                    Se guarda solo en este computador.
                    {imageChange.kind !== 'none' && !hasActiveOperator
                      ? ' Pedirá su PIN para guardar el cambio de foto.'
                      : ''}
                  </span>
                </div>

                <div className="product-attributes-box">
                  <div className="product-attributes-header">
                    <span className="field-label">Marca y tamaño</span>
                    <span className="field-hint">
                      Útil si vende varias marcas o tamaños del mismo producto.
                    </span>
                  </div>

                  <div className="form-grid-2">
                    <div className="field">
                      <label htmlFor="product-group" className="field-label">
                        Tipo / familia
                      </label>
                      <input
                        id="product-group"
                        type="text"
                        list="product-group-suggestions"
                        className="input"
                        value={productGroup}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          setProductGroup(nextVal);
                          syncNameFromAttributes(nextVal, brand, formatLabel);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                          }
                        }}
                        placeholder="Ej: Mayonesa, Bebida, Cargador"
                        maxLength={60}
                        disabled={isSaving}
                      />
                      <datalist id="product-group-suggestions">
                        {groupOptionValues.map((opt) => (
                          <option key={opt} value={opt} />
                        ))}
                      </datalist>
                    </div>

                    <div className="field">
                      <label htmlFor="product-brand" className="field-label">
                        Marca
                      </label>
                      <input
                        id="product-brand"
                        type="text"
                        list="product-brand-suggestions"
                        className="input"
                        value={brand}
                        onChange={(event) => {
                          const nextVal = event.target.value;
                          setBrand(nextVal);
                          syncNameFromAttributes(
                            productGroup,
                            nextVal,
                            formatLabel
                          );
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                          }
                        }}
                        placeholder="Ej: Hellmann's, Colún, Samsung"
                        maxLength={80}
                        disabled={isSaving}
                      />
                      <datalist id="product-brand-suggestions">
                        {brandOptionValues.map((opt) => (
                          <option key={opt} value={opt} />
                        ))}
                      </datalist>
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="product-format" className="field-label">
                      Tamaño / formato
                    </label>
                    <input
                      id="product-format"
                      type="text"
                      className="input"
                      value={formatLabel}
                      onChange={(event) => {
                        const nextVal = event.target.value;
                        setFormatLabel(nextVal);
                        syncNameFromAttributes(productGroup, brand, nextVal);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                        }
                      }}
                      placeholder={
                        weighted
                          ? 'Opcional (ej: Malla, Bolsa)'
                          : 'Ej: 200 g, 400 g, 1,5 L'
                      }
                      maxLength={40}
                      disabled={isSaving}
                    />
                    {!weighted && (
                      <div className="preset-row" aria-label="Tamaños frecuentes">
                        {FORMAT_PRESETS.map((size) => {
                          const isSelected =
                            normalizedCurrentFormat !== '' &&
                            normalizeSearchText(size) ===
                              normalizedCurrentFormat;
                          return (
                            <button
                              key={size}
                              type="button"
                              className={`chip-btn chip-btn--sm ${
                                isSelected ? 'chip-btn--active' : ''
                              }`}
                              onClick={() => {
                                const nextFormat = isSelected ? '' : size;
                                setFormatLabel(nextFormat);
                                syncNameFromAttributes(
                                  productGroup,
                                  brand,
                                  nextFormat
                                );
                              }}
                              disabled={isSaving}
                            >
                              {size}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                <div className="field">
                  <div className="field-label-row">
                    <label htmlFor="product-min-stock" className="field-label">
                      {minStockLabel}
                    </label>
                    {weighted && (
                      <div
                        className="segmented-control segmented-control--tight"
                        role="tablist"
                        aria-label="Unidad de stock mínimo"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={minStockWeightUnit === 'kg'}
                          className={`segmented-btn ${
                            minStockWeightUnit === 'kg'
                              ? 'segmented-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            if (minStockWeightUnit !== 'kg') {
                              if (parsedMinStock !== null) {
                                setMinStockInput(
                                  formatGramsAsKgInput(parsedMinStock)
                                );
                              }
                              setMinStockWeightUnit('kg');
                            }
                          }}
                          disabled={isSaving}
                        >
                          kg
                        </button>
                        <button
                          type="button"
                          role="tab"
                          aria-selected={minStockWeightUnit === 'g'}
                          className={`segmented-btn ${
                            minStockWeightUnit === 'g'
                              ? 'segmented-btn--active'
                              : ''
                          }`}
                          onClick={() => {
                            if (minStockWeightUnit !== 'g') {
                              if (parsedMinStock !== null) {
                                setMinStockInput(String(parsedMinStock));
                              }
                              setMinStockWeightUnit('g');
                            }
                          }}
                          disabled={isSaving}
                        >
                          g
                        </button>
                      </div>
                    )}
                  </div>
                  <input
                    id="product-min-stock"
                    type="text"
                    inputMode={
                      weighted && minStockWeightUnit === 'kg'
                        ? 'decimal'
                        : 'numeric'
                    }
                    className="input input--numeric"
                    value={minStockInput}
                    onChange={(event) => {
                      const raw = event.target.value;
                      setMinStockInput(
                        weighted && minStockWeightUnit === 'kg'
                          ? raw.replace(/[^\d.,]/g, '')
                          : raw.replace(/[^\d]/g, '')
                      );
                    }}
                    placeholder={
                      weighted
                        ? minStockWeightUnit === 'kg'
                          ? `Vacío = ${formatGramsAsKgInput(storeConfig.thresholds.lowStockGrams)} kg`
                          : `Vacío = ${storeConfig.thresholds.lowStockGrams} g`
                        : `Vacío = ${storeConfig.thresholds.lowStockUnit}`
                    }
                    disabled={isSaving}
                  />
                  <span className="field-hint">
                    {parsedMinStock !== null
                      ? weighted
                        ? `Avisará "Queda poco" desde ${formatGrams(parsedMinStock)}.`
                        : `Avisará "Queda poco" desde ${formatStockAmount(parsedMinStock, pricingMode)}.`
                      : `Si lo deja vacío, avisará desde ${defaultMinStockLabel}.`}
                  </span>
                </div>

                <div className="field">
                  <label htmlFor="product-supplier" className="field-label">
                    Proveedor (quién lo trae)
                  </label>
                  <input
                    id="product-supplier"
                    type="text"
                    className="input"
                    value={supplierName}
                    onChange={(event) => setSupplierName(event.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                      }
                    }}
                    placeholder="Ej: Coca-Cola, CCU, Feria, Panadería"
                    maxLength={120}
                    disabled={isSaving}
                  />
                  <div className="preset-row">
                    {supplierChips.map((chip) => {
                      const isSelected =
                        normalizedCurrentSupplier !== '' &&
                        normalizeSupplierKey(chip) ===
                          normalizedCurrentSupplier;
                      return (
                        <button
                          key={chip}
                          type="button"
                          className={`chip-btn chip-btn--sm ${
                            isSelected ? 'chip-btn--active' : ''
                          }`}
                          onClick={() =>
                            setSupplierName(isSelected ? '' : chip)
                          }
                          disabled={isSaving}
                        >
                          {chip}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {!weighted && (
                  <div className="field">
                    <label htmlFor="product-pack-size" className="field-label">
                      Unidades por caja o pack
                    </label>
                    <input
                      id="product-pack-size"
                      type="text"
                      inputMode="numeric"
                      maxLength={5}
                      className="input input--numeric"
                      value={defaultPackSizeInput}
                      onChange={(event) =>
                        setDefaultPackSizeInput(
                          event.target.value.replace(/[^\d]/g, '').slice(0, 5)
                        )
                      }
                      placeholder="Ej: 6, 12, 24"
                      disabled={isSaving}
                    />
                    <div className="preset-row">
                      {PACK_SIZE_PRESETS.map((size) => (
                        <button
                          key={size}
                          type="button"
                          className={`chip-btn chip-btn--sm ${
                            defaultPackSizeInput === String(size)
                              ? 'chip-btn--active'
                              : ''
                          }`}
                          onClick={() =>
                            setDefaultPackSizeInput(
                              defaultPackSizeInput === String(size)
                                ? ''
                                : String(size)
                            )
                          }
                          disabled={isSaving}
                        >
                          ×{size}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {!weighted && (
                  <div className="scanner-binder-box" style={{ marginTop: 4 }}>
                    <span className="field-label">
                      Precio por mayor / Promo por volumen (opcional)
                    </span>
                    <div className="form-grid-2">
                      <div className="field">
                        <label
                          htmlFor="product-wholesale-min"
                          className="field-hint"
                        >
                          Desde (cantidad mínima)
                        </label>
                        <input
                          id="product-wholesale-min"
                          type="text"
                          inputMode="numeric"
                          maxLength={5}
                          className="input input--numeric"
                          value={wholesaleMinQtyInput}
                          onChange={(e) =>
                            setWholesaleMinQtyInput(
                              e.target.value.replace(/[^\d]/g, '').slice(0, 5)
                            )
                          }
                          placeholder="Ej: 6"
                          disabled={isSaving}
                        />
                      </div>
                      <div className="field">
                        <label
                          htmlFor="product-wholesale-price"
                          className="field-hint"
                        >
                          Precio c/u llevando volumen ($)
                        </label>
                        <input
                          id="product-wholesale-price"
                          type="text"
                          inputMode="numeric"
                          maxLength={9}
                          className="input input--numeric"
                          value={wholesalePriceInput}
                          onChange={(e) =>
                            setWholesalePriceInput(
                              e.target.value.replace(/[^\d]/g, '').slice(0, 9)
                            )
                          }
                          placeholder="Ej: 1500"
                          disabled={isSaving}
                        />
                      </div>
                    </div>
                    {(() => {
                      const wp = parseDigitsToInt(wholesalePriceInput);
                      const wm = parseDigitsToInt(wholesaleMinQtyInput);
                      if (!wp || !wm || !parsedSalePrice || wp <= 0 || wm < 2) {
                        return (
                          <span className="field-hint">
                            Ideal para familias, obras o negocios. Se aplica
                            automáticamente en el mostrador.
                          </span>
                        );
                      }
                      const savings = parsedSalePrice - wp;
                      const belowCost = parsedCost > 0 && wp <= parsedCost;
                      return (
                        <span
                          className={`field-hint tabular-nums ${
                            belowCost
                              ? 'text-danger-strong'
                              : 'text-success-strong'
                          }`}
                        >
                          {belowCost
                            ? `Atención: ${formatClp(wp)} queda en o bajo el costo (${formatClp(parsedCost)}).`
                            : savings > 0
                              ? `Llevando ${wm}+: ahorra ${formatClp(savings)} c/u (${formatClp(savings * wm)} en ${wm} u.).`
                              : 'El precio por mayor debe ser menor al precio normal.'}
                        </span>
                      );
                    })()}
                  </div>
                )}

                <div className="form-grid-2">
                  <div className="field">
                    <label htmlFor="product-expiry-date" className="field-label">
                      Próximo vencimiento (perecibles, opcional)
                    </label>
                    <input
                      id="product-expiry-date"
                      type="date"
                      className="input"
                      value={nextExpiryDate}
                      onChange={(e) => setNextExpiryDate(e.target.value)}
                      disabled={isSaving}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="product-expiry-days" className="field-label">
                      Avisar con anticipación
                    </label>
                    <select
                      id="product-expiry-days"
                      className="input"
                      value={expiryAlertDays}
                      onChange={(e) => setExpiryAlertDays(Number(e.target.value))}
                      disabled={isSaving || nextExpiryDate === ''}
                    >
                      <option value={3}>3 días antes</option>
                      <option value={5}>5 días antes</option>
                      <option value={7}>7 días antes</option>
                      <option value={15}>15 días antes</option>
                      <option value={30}>30 días antes</option>
                    </select>
                  </div>
                </div>

                {editingProduct && (
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={active}
                      onChange={(event) => setActive(event.target.checked)}
                      disabled={isSaving}
                    />
                    <span>Disponible para la venta</span>
                  </label>
                )}
              </div>
            )}
          </div>

          {!editingProduct && (
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={keepFlavorAttrs}
                onChange={(event) => setKeepFlavorAttrs(event.target.checked)}
                disabled={isSaving}
              />
              <span>
                Mismo precio, marca y tamaño al usar «Guardar y agregar otro»
                (ideal para sabores)
              </span>
            </label>
          )}

          <div className="modal-actions">
            <button
              type="button"
              className="btn btn--secondary"
              onClick={requestClose}
              disabled={isSaving}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="btn btn--success"
              onClick={() => {
                saveAndContinueRef.current = false;
              }}
              disabled={isSaving}
            >
              {isSaving
                ? 'Guardando…'
                : editingProduct
                  ? 'Guardar cambios'
                  : 'Agregar producto'}
            </button>
            {!editingProduct && (
              <button
                type="submit"
                className="btn btn--primary"
                onClick={() => {
                  saveAndContinueRef.current = true;
                }}
                disabled={isSaving}
              >
                {isSaving ? 'Guardando…' : 'Guardar y agregar otro'}
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
