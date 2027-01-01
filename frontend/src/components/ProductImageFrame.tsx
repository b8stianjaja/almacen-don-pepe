import { memo, useEffect, useState } from 'react';
import type { CategoryIconKey, ProductCategory } from '../types/domain';
import { getCategoryMeta } from '../utils/format';
import { CameraIcon } from './Icons';

interface ProductImageFrameProps {
  imageUrl?: string | null;
  category: ProductCategory;
  productName: string;
  size?: 'thumb' | 'tile' | 'card' | 'dropzone';
  showPlaceholderPrompt?: boolean;
  promptLabel?: string;
}

export function CategoryIconArt({
  iconKey,
  compact = false,
}: {
  iconKey: CategoryIconKey;
  compact?: boolean;
}) {
  const iconSize = compact ? 22 : 48;
  const strokeWidth = compact ? 1.85 : 1.55;

  switch (iconKey) {
    case 'bread':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M8 29c0-8.8 7.2-15 16-15s16 6.2 16 15c0 3.3-2.5 5-6 5H14c-3.5 0-6-1.7-6-5Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M17 19c1.2 2.4 1.6 4.8 1.2 7.5M24 17c1.2 2.8 1.6 5.8 1.2 8.8M31 19c1.1 2.4 1.5 4.8 1.1 7.5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'produce':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M12 36c0-13.5 9.5-23.5 24-24 0 14.5-10 24-24 24Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M12 36 31 17M19 29h7M24 24v-6"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'fruit':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M24 16c-5-2.5-12 0-12 9 0 7.5 5.4 14 12 14s12-6.5 12-14c0-9-7-11.5-12-9Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 16c0-3.5 2-6.5 5.5-7.5M24 13c-1.5-2.5-4.5-3.5-7-3"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'drink':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M20 9h8v5l3.5 4.8A5 5 0 0 1 32.5 22v14.5a3.5 3.5 0 0 1-3.5 3.5H19a3.5 3.5 0 0 1-3.5-3.5V22a5 5 0 0 1 1-3.2L20 14V9Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M15.8 25h16.4M15.8 32h16.4M19 9h10"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'candy':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <circle
            cx="24"
            cy="24"
            r="9.5"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <path
            d="m14.8 21.5-6.8-3.5 1.8 6-1.8 6 6.8-3.5M33.2 21.5l6.8-3.5-1.8 6 1.8 6-6.8-3.5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'snack':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M14 10h20l2 28H12l2-28Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M13 15h22M13 33h22M20 24h8"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'groceries':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="13"
            y="14"
            width="22"
            height="25"
            rx="4"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <path
            d="M16 14v-3.5A1.5 1.5 0 0 1 17.5 9h13a1.5 1.5 0 0 1 1.5 1.5V14M18 23h12M18 29h8"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
    case 'toy':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="10"
            y="19"
            width="28"
            height="19"
            rx="4"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <path
            d="M15 19v-4h6v4M27 19v-4h6v4M24 25v7M20.5 28.5h7"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'electronics':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <rect
            x="16"
            y="14"
            width="16"
            height="17"
            rx="3.5"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
          />
          <path
            d="M20 9v5M28 9v5M24 31v5a3 3 0 0 0 3 3h5M25.5 19l-3 4h4l-2 4"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'cosmetics':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M18 22h12v15a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3V22Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M20 22v-6.5l8-4V22M18 29h12"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case 'cleaning':
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M18 18h11l3 9v10a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3V27l2-9Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M21 18v-5h6l4 2M15 12h6M34 10l2-2M36 15h3"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    default:
      return (
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 48 48"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M10 22h28l-2.6 14.5A3 3 0 0 1 32.4 39H15.6a3 3 0 0 1-3-2.5L10 22Z"
            fill="currentColor"
            fillOpacity="0.14"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
          <path
            d="M17 22l4.5-9.5M31 22l-4.5-9.5M19 28v5M24 28v5M29 28v5"
            stroke="currentColor"
            strokeWidth={strokeWidth}
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export const ProductImageFrame = memo(function ProductImageFrame({
  imageUrl = null,
  category,
  productName,
  size = 'tile',
  showPlaceholderPrompt = false,
  promptLabel = 'Agregar foto del producto',
}: ProductImageFrameProps) {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [imageUrl]);

  const showPhoto = Boolean(imageUrl) && !imageFailed;
  const compact = size === 'thumb';
  const meta = getCategoryMeta(category);

  return (
    <div
      className={`product-media product-media--${size} product-media--tone-${meta.colorToken} ${
        showPhoto ? 'product-media--has-photo' : 'product-media--placeholder'
      }`}
    >
      {showPhoto && imageUrl ? (
        <img
          src={imageUrl}
          alt={productName}
          className="product-media-img"
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <div className="product-media-placeholder-inner">
          <span className="product-media-art">
            <CategoryIconArt iconKey={meta.iconKey} compact={compact} />
          </span>
          {!compact && (
            <span className="product-media-caption">
              {showPlaceholderPrompt ? (
                <>
                  <CameraIcon size={14} />
                  <span>{promptLabel}</span>
                </>
              ) : (
                meta.name
              )}
            </span>
          )}
        </div>
      )}
    </div>
  );
});
