import { useEffect, useMemo, useRef, useState } from 'react';
import type { Product } from '../types/domain';
import {
  formatClp,
  formatPriceWithUnit,
  hasPackSelling,
  normalizeSearchText,
} from '../utils/format';
import { useModalDialog } from '../utils/useModalDialog';

interface PriceTagsModalProps {
  open: boolean;
  products: Product[];
  storeName: string;
  onClose: () => void;
}

type TagPresetMode = 'recent7' | 'all' | 'manual';
type TagSizeMode = 'standard' | 'large';

const MS_PER_DAY = 86_400_000;

export function PriceTagsModal({
  open,
  products,
  storeName,
  onClose,
}: PriceTagsModalProps) {
  const [presetMode, setPresetMode] = useState<TagPresetMode>('recent7');
  const [sizeMode, setSizeMode] = useState<TagSizeMode>('standard');
  const [search, setSearch] = useState('');
  const [manualIds, setManualIds] = useState<Set<number>>(new Set());
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalDialog({
    open,
    onClose,
    dialogRef,
  });

  const activeProducts = useMemo(
    () =>
      products
        .filter((p) => p.active)
        .sort((a, b) => a.name.localeCompare(b.name, 'es-CL')),
    [products]
  );

  const recent7Products = useMemo(() => {
    const cutoffMs = Date.now() - 7 * MS_PER_DAY;
    return activeProducts.filter((p) => {
      const ts = Date.parse(p.updatedAt);
      return Number.isFinite(ts) && ts >= cutoffMs;
    });
  }, [activeProducts]);

  const filteredManualList = useMemo(() => {
    const q = normalizeSearchText(search);
    if (!q) return activeProducts;
    return activeProducts.filter((p) =>
      normalizeSearchText(
        `${p.name} ${p.brand ?? ''} ${p.formatLabel ?? ''} ${p.barcode ?? ''} ${p.packBarcode ?? ''}`
      ).includes(q)
    );
  }, [activeProducts, search]);

  const selectedTags = useMemo(() => {
    if (presetMode === 'recent7') return recent7Products;
    if (presetMode === 'all') return activeProducts;
    return activeProducts.filter((p) => manualIds.has(p.id));
  }, [presetMode, recent7Products, activeProducts, manualIds]);

  useEffect(() => {
    return () => {
      document.body.classList.remove('printing-price-tags');
    };
  }, []);

  if (!open) {
    return null;
  }

  const handleToggleManual = (id: number) => {
    setManualIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handlePrint = () => {
    document.body.classList.add('printing-price-tags');
    const cleanup = () => {
      document.body.classList.remove('printing-price-tags');
      window.removeEventListener('afterprint', cleanup);
    };
    window.addEventListener('afterprint', cleanup);
    window.print();
    window.setTimeout(cleanup, 2000);
  };

  return (
    <div
      className="modal-backdrop price-tags-modal-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="modal-card modal-card--wide price-tags-modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="price-tags-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header no-print">
          <div>
            <h2 id="price-tags-modal-title" className="modal-title">
              Carteles de precio (Hoja A4)
            </h2>
            <p className="panel-subtitle">
              Imprima etiquetas claras para recortar y mantener la góndola al
              día con el valor real de caja.
            </p>
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={onClose}
          >
            Cerrar
          </button>
        </div>

        <div className="form-stack no-print">
          <div className="filter-band-row" style={{ justifyContent: 'space-between' }}>
            <div className="filter-pills">
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  presetMode === 'recent7' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setPresetMode('recent7')}
              >
                Actualizados 7 días ({recent7Products.length})
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  presetMode === 'all' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setPresetMode('all')}
              >
                Todos los activos ({activeProducts.length})
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  presetMode === 'manual' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setPresetMode('manual')}
              >
                Elegir manual ({manualIds.size})
              </button>
            </div>

            <div className="filter-pills">
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  sizeMode === 'standard' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setSizeMode('standard')}
              >
                Estándar (3 col.)
              </button>
              <button
                type="button"
                className={`chip-btn chip-btn--sm ${
                  sizeMode === 'large' ? 'chip-btn--active' : ''
                }`}
                onClick={() => setSizeMode('large')}
              >
                Grande (2 col.)
              </button>
            </div>
          </div>

          {presetMode === 'manual' && (
            <div className="scanner-binder-box">
              <input
                type="search"
                className="input"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar producto para incluir en la hoja…"
              />
              <div className="scanner-binder-list">
                {filteredManualList.slice(0, 60).map((p) => (
                  <label
                    key={p.id}
                    className="scanner-binder-item"
                    style={{ cursor: 'pointer' }}
                  >
                    <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={manualIds.has(p.id)}
                        onChange={() => handleToggleManual(p.id)}
                      />
                      <strong>{p.name}</strong>
                      {p.formatLabel && (
                        <span className="pill pill--format">{p.formatLabel}</span>
                      )}
                    </span>
                    <span className="mono-text">
                      {formatPriceWithUnit(p.salePriceClp, p.pricingMode)}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div
          className={`price-tags-print-sheet price-tags-print-sheet--${sizeMode}`}
          aria-label="Vista previa de carteles A4"
        >
          {selectedTags.length === 0 ? (
            <p className="empty-inline no-print">
              No hay productos seleccionados para imprimir. Elija «Todos los
              activos» o «Elegir manual».
            </p>
          ) : (
            selectedTags.map((product) => (
              <div key={product.id} className="price-tag-card">
                <span className="price-tag-store">{storeName}</span>
                <strong className="price-tag-name">{product.name}</strong>
                {(product.brand || product.formatLabel) && (
                  <span className="price-tag-meta">
                    {[product.brand, product.formatLabel]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
                <div className="price-tag-price tabular-nums">
                  {formatPriceWithUnit(product.salePriceClp, product.pricingMode)}
                </div>
                {hasPackSelling(product) && product.packSalePriceClp && (
                  <div className="price-tag-wholesale tabular-nums">
                    {product.packLabel ?? 'Caja'} ×{product.defaultPackSize}:{' '}
                    {formatClp(product.packSalePriceClp)}
                  </div>
                )}
                {product.wholesaleMinQty && product.wholesalePriceClp && (
                  <div className="price-tag-wholesale tabular-nums">
                    Llevando {product.wholesaleMinQty}+:{' '}
                    {formatClp(product.wholesalePriceClp)} c/u
                  </div>
                )}
                {product.barcode && (
                  <span className="price-tag-code mono-text">
                    {product.barcode}
                  </span>
                )}
              </div>
            ))
          )}
        </div>

        <div className="modal-actions no-print">
          <button
            type="button"
            className="btn btn--secondary"
            onClick={onClose}
          >
            Cerrar
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handlePrint}
            disabled={selectedTags.length === 0}
          >
            Imprimir carteles A4 ({selectedTags.length})
          </button>
        </div>
      </div>
    </div>
  );
}
