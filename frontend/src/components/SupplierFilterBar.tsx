import { normalizeSupplierKey } from '../utils/format';

interface SupplierFilterBarProps {
  suppliers: string[];
  hasUnassigned: boolean;
  selectedSupplier: string;
  ariaLabel?: string;
  onSelect: (supplierKey: string) => void;
}

const COMPACT_SELECT_THRESHOLD = 8;

export function SupplierFilterBar({
  suppliers,
  hasUnassigned,
  selectedSupplier,
  ariaLabel = 'Filtrar por proveedor',
  onSelect,
}: SupplierFilterBarProps) {
  if (suppliers.length === 0) {
    return null;
  }

  // Keep large multi-provider catalogs (10–30+ suppliers) compact instead of wrapping multiple pill rows
  if (suppliers.length > COMPACT_SELECT_THRESHOLD) {
    return (
      <div className="supplier-filter-bar" role="group" aria-label={ariaLabel}>
        <span className="filter-bar-label">Proveedor:</span>
        <div className="filter-pills">
          <button
            type="button"
            className={`chip-btn chip-btn--sm ${
              selectedSupplier === 'all' ? 'chip-btn--active' : ''
            }`}
            onClick={() => onSelect('all')}
          >
            Todos
          </button>
          <select
            className="input sup-cat-select"
            aria-label={ariaLabel}
            value={selectedSupplier}
            onChange={(e) => onSelect(e.target.value)}
          >
            <option value="all">Elegir proveedor ({suppliers.length})</option>
            {suppliers.map((supplier) => {
              const key = normalizeSupplierKey(supplier);
              return (
                <option key={key} value={key}>
                  {supplier}
                </option>
              );
            })}
            {hasUnassigned && (
              <option value="__none__">Sin proveedor</option>
            )}
          </select>
          {hasUnassigned && (
            <button
              type="button"
              className={`chip-btn chip-btn--sm ${
                selectedSupplier === '__none__' ? 'chip-btn--active' : ''
              }`}
              onClick={() => onSelect('__none__')}
            >
              Sin proveedor
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="supplier-filter-bar" role="group" aria-label={ariaLabel}>
      <span className="filter-bar-label">Proveedor:</span>
      <div className="filter-pills">
        <button
          type="button"
          className={`chip-btn chip-btn--sm ${
            selectedSupplier === 'all' ? 'chip-btn--active' : ''
          }`}
          onClick={() => onSelect('all')}
        >
          Todos
        </button>
        {suppliers.map((supplier) => {
          const key = normalizeSupplierKey(supplier);
          return (
            <button
              key={key}
              type="button"
              className={`chip-btn chip-btn--sm ${
                selectedSupplier === key ? 'chip-btn--active' : ''
              }`}
              onClick={() => onSelect(key)}
            >
              {supplier}
            </button>
          );
        })}
        {hasUnassigned && (
          <button
            type="button"
            className={`chip-btn chip-btn--sm ${
              selectedSupplier === '__none__' ? 'chip-btn--active' : ''
            }`}
            onClick={() => onSelect('__none__')}
          >
            Sin proveedor
          </button>
        )}
      </div>
    </div>
  );
}
