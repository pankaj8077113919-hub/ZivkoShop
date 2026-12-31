import React from 'react';
import { History } from 'lucide-react';
import { formatINR } from '../data/products';
import { Product, StoreSettings } from '../types';
import { ProductVisual } from './ProductVisual';

interface RecentlyViewedStripProps {
  products: Product[];
  storeSettings: StoreSettings;
  onOpenProduct: (product: Product) => void;
}

export const RecentlyViewedStrip: React.FC<RecentlyViewedStripProps> = React.memo(({
  products,
  storeSettings,
  onOpenProduct,
}) => {
  if (!storeSettings.featureFlags.recentlyViewed || products.length === 0) {
    return null;
  }

  const isDark = storeSettings.themeMode === 'dark';

  return (
    <section
      aria-label="Recently viewed products"
      className="w-full max-w-7xl mx-auto px-2.5 sm:px-6 pt-5 sm:pt-8"
    >
      <div className="flex items-center justify-between gap-2 mb-3">
        <h2 className="font-display font-extrabold text-base sm:text-lg flex items-center gap-2 text-white">
          <span className="w-7 h-7 rounded-lg bg-white text-[#D81B60] inline-flex items-center justify-center shadow-2xs">
            <History className="w-4 h-4" />
          </span>
          <span>Recently Viewed</span>
        </h2>
        <span className="text-xs font-semibold text-pink-100">
          {products.length} {products.length === 1 ? 'item' : 'items'}
        </span>
      </div>

      <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
        {products.map((product) => {
          const thumb =
            product.colors?.[0]?.photos?.[0]?.url ||
            product.colors?.[0]?.image ||
            product.image ||
            product.images?.[0];
          return (
            <button
              key={product.id}
              type="button"
              onClick={() => onOpenProduct(product)}
              className={`w-[155px] sm:w-[175px] shrink-0 rounded-xl border overflow-hidden text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${
                isDark
                  ? 'bg-[#182032] border-white/10 text-white'
                  : 'bg-white border-slate-200 text-slate-900 shadow-2xs'
              }`}
            >
              <div
                className={`aspect-[4/3] w-full overflow-hidden ${
                  isDark ? 'bg-slate-800' : 'bg-slate-50'
                }`}
              >
                <ProductVisual
                  product={product}
                  imageOverride={thumb || undefined}
                  fit="cover"
                  className="w-full h-full"
                />
              </div>
              <div className="p-2.5">
                <p className="text-xs font-bold line-clamp-1">
                  {product.title}
                </p>
                <div className="flex items-baseline gap-1.5 mt-1 tabular-nums">
                  <span className="text-xs sm:text-sm font-extrabold">
                    {formatINR(product.price)}
                  </span>
                  {product.discountPercent > 0 && (
                    <span className="text-[10px] font-extrabold text-emerald-600">
                      {product.discountPercent}% OFF
                    </span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
});
