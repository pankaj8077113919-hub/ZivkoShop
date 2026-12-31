import React, { useMemo, useState } from 'react';
import { Check, Heart, Plus, ShoppingBag, Star } from 'lucide-react';
import { formatINR } from '../data/products';
import { Product, StoreSettings } from '../types';
import {
  getVariantAvailableStock,
  isProductEffectivelyInStock,
} from '../utils/inventory';
import { ProductVisual } from './ProductVisual';

interface ProductCardProps {
  product: Product;
  cartQuantity: number;
  isWishlisted: boolean;
  storeSettings: StoreSettings;
  onToggleWishlist: (productId: string) => void;
  onAddToCart: (product: Product, size: string, color: string) => void;
  onOpenDetail: (
    product: Product,
    initialColor?: string,
    initialSize?: string
  ) => void;
}

export const ProductCard: React.FC<ProductCardProps> = React.memo(({
  product,
  cartQuantity,
  isWishlisted,
  storeSettings,
  onToggleWishlist,
  onAddToCart,
  onOpenDetail,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  const isDark = storeSettings.themeMode === 'dark';

  const effectiveInStock = isProductEffectivelyInStock(product);

  // Pick first available in-stock color & size for quick 1-tap Add to Cart
  const availableVariant = useMemo(() => {
    const colors = product.colors?.length ? product.colors : [undefined];
    const sizes = product.sizes?.length ? product.sizes : ['Free Size'];
    for (const c of colors) {
      const cName = c?.name || 'Standard';
      for (const sz of sizes) {
        const stock = getVariantAvailableStock(product, cName, sz);
        if (stock === null || stock > 0) {
          return { color: c, colorName: cName, size: sz };
        }
      }
    }
    return {
      color: product.colors[0],
      colorName: product.colors[0]?.name || 'Standard',
      size: product.sizes[0] || 'Free Size',
    };
  }, [product]);

  const defaultColor = availableVariant.color || product.colors[0];
  const chosenColorName = availableVariant.colorName;
  const chosenSize = availableVariant.size;

  const colorCover = defaultColor?.photos?.[0]?.url || defaultColor?.image;
  const activeImage =
    (storeSettings.featureFlags.colorWiseGallery ? colorCover : undefined) ||
    product.image ||
    product.images?.[0];

  const qualifiesFreeDelivery =
    storeSettings.allDeliveryFree === true ||
    storeSettings.deliveryFee === 0 ||
    product.price >= storeSettings.freeDeliveryThreshold;

  const displayRating = product.rating > 0 ? product.rating.toFixed(1) : '4.3';
  const displayReviewsCount =
    product.reviewCount && product.reviewCount > 0
      ? product.reviewCount
      : 124;

  const handleOpen = () => {
    onOpenDetail(product, chosenColorName, chosenSize);
  };

  return (
    <article
      onClick={handleOpen}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleOpen();
        }
      }}
      aria-label={`${product.title}, ${formatINR(product.price)}`}
      className={`pmm-card-contain w-full min-w-0 rounded-lg border overflow-hidden flex flex-col cursor-pointer touch-manipulation transition-shadow duration-150 sm:hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F43397] ${
        isDark
          ? 'bg-[#182032] border-white/10 text-white'
          : 'bg-white border-gray-100 text-gray-900'
      }`}
    >
      {/* Large Square Product Photo */}
      <div
        className={`relative aspect-square w-full overflow-hidden ${
          isDark ? 'bg-slate-800' : 'bg-gray-50'
        }`}
      >
        {activeImage && !imgFailed ? (
          <img
            src={activeImage}
            alt={product.title}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <ProductVisual
            product={product}
            activeColorHex={defaultColor?.hex || product.accentColor}
            className="w-full h-full"
          />
        )}

        {/* Subtle Floating Round Wishlist Heart (Top-Right) */}
        {storeSettings.featureFlags.wishlistEnabled && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWishlist(product.id);
            }}
            aria-label={
              isWishlisted
                ? `Remove ${product.title} from wishlist`
                : `Add ${product.title} to wishlist`
            }
            className="pointer-events-auto absolute top-2 right-2 z-10 w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-white/90 hover:bg-white text-gray-600 flex items-center justify-center shadow-xs active:scale-95 cursor-pointer touch-manipulation"
          >
            <Heart
              className={`w-4 h-4 ${
                isWishlisted
                  ? 'fill-[#F43397] text-[#F43397]'
                  : 'text-gray-500'
              }`}
            />
          </button>
        )}

        {/* Compact Corner Cart-Add Button (Bottom-Right of Photo) */}
        {effectiveInStock && (
          <button
            type="button"
            data-sound="cart-add"
            onClick={(e) => {
              e.stopPropagation();
              onAddToCart(product, chosenSize, chosenColorName);
            }}
            aria-label={`Add ${product.title} to cart`}
            className={`pointer-events-auto absolute bottom-2 right-2 z-10 h-8 min-w-[32px] px-2 rounded-full flex items-center justify-center gap-0.5 shadow-sm active:scale-95 cursor-pointer touch-manipulation border ${
              cartQuantity > 0
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white/95 text-gray-900 border-gray-200 hover:border-[#F43397] hover:text-[#F43397]'
            }`}
          >
            {cartQuantity > 0 ? (
              <>
                <Check className="w-3.5 h-3.5 stroke-[2.5]" />
                <span className="text-[11px] font-bold tabular-nums">
                  {cartQuantity}
                </span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                <ShoppingBag className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        )}

        {/* Subtle Out-of-Stock Overlay */}
        {!effectiveInStock && (
          <div className="absolute inset-0 bg-black/45 flex items-center justify-center pointer-events-none">
            <span className="px-2.5 py-1 rounded bg-white text-gray-900 text-[11px] font-bold">
              Out of Stock
            </span>
          </div>
        )}
      </div>

      {/* Minimal Clean Card Text Info */}
      <div className="p-2.5 sm:p-3 flex flex-col gap-1 min-w-0">
        {/* 1-Line Truncated Product Title */}
        <h3
          className={`text-xs sm:text-[13px] font-medium truncate leading-snug ${
            isDark ? 'text-slate-100' : 'text-gray-700'
          }`}
        >
          {product.title}
        </h3>

        {/* Price + Strikethrough MRP + Green % OFF on One Neat Line */}
        <div className="flex items-baseline gap-1.5 flex-wrap tabular-nums">
          <span
            className={`font-display font-extrabold text-[15px] sm:text-base leading-none ${
              isDark ? 'text-white' : 'text-gray-900'
            }`}
          >
            {formatINR(product.price)}
          </span>
          {product.mrp > product.price && (
            <>
              <span className="text-[11px] text-gray-400 line-through leading-none">
                {formatINR(product.mrp)}
              </span>
              <span className="text-[11px] font-bold text-emerald-600 leading-none">
                {product.discountPercent}% OFF
              </span>
            </>
          )}
        </div>
        {product.sellerShopName && (
          <p
            className={`text-[10px] sm:text-[11px] font-semibold truncate ${
              isDark ? 'text-teal-300' : 'text-teal-700'
            }`}
          >
            🏪 Sold by: {product.sellerShopName}
          </p>
        )}

        {/* Subtle Free Delivery Text Tag */}
        <p
          className={`text-[11px] font-medium leading-none mt-0.5 ${
            isDark ? 'text-slate-400' : 'text-gray-500'
          }`}
        >
          {qualifiesFreeDelivery
            ? 'Free Delivery'
            : `Delivery in ${product.deliveryDays || '3-5 days'}`}
        </p>

        {/* Compact Green Star Rating Badge + Reviews Count */}
        <div className="flex items-center gap-1.5 mt-1">
          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums leading-none">
            <span>{displayRating}</span>
            <Star className="w-2.5 h-2.5 fill-current" />
          </span>
          <span className="text-[11px] text-gray-400 tabular-nums leading-none">
            ({displayReviewsCount})
          </span>
        </div>
      </div>
    </article>
  );
});
