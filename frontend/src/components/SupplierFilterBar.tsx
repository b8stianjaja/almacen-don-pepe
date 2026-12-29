import { normalizeSupplierKey } from '../utils/format';

interface SupplierFilterBarProps {
  suppliers: string[];
  hasUnassigned: boolean;
  selectedSupplier: string;
  ariaLabel?: string;
  onSelect: (supplierKey: string) => void;
}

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
