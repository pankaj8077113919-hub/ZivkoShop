import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ChevronRight } from 'lucide-react';
import { formatINR } from '../data/products';
import { CategoryConfig, CategoryId, Product } from '../types';
import {
  DISTINCT_CATEGORY_IMAGES,
  resolveCategoryThumbnail,
} from '../utils/categoryThumbnails';
import { ProductVisual } from './ProductVisual';

interface CategoriesModalProps {
  isOpen: boolean;
  categories: CategoryConfig[];
  products: Product[];
  selectedCategory: CategoryId;
  onSelectCategory: (cat: CategoryId, subCategory?: string) => void;
  onOpenProduct?: (product: Product) => void;
  onClose: () => void;
}

const FALLBACK_CATEGORY_IMAGES: Record<string, string> = DISTINCT_CATEGORY_IMAGES;

const SIDEBAR_LABELS: Record<string, string> = {
  All: 'For You',
  'Winter Wear': 'Winter',
  Women: "Women's",
  Men: "Men's",
  Kids: 'Kids',
  Footwear: 'Footwear',
  Groceries: 'Grocery',
  Fashion: 'Fashion',
};

function getProductThumb(p?: Product, fallback = FALLBACK_CATEGORY_IMAGES.All) {
  return (
    p?.colors?.[0]?.photos?.[0]?.url ||
    p?.colors?.[0]?.image ||
    p?.image ||
    p?.images?.[0] ||
    fallback
  );
}

export const CategoriesModal: React.FC<CategoriesModalProps> = ({
  isOpen,
  categories,
  products,
  selectedCategory,
  onSelectCategory,
  onOpenProduct,
  onClose,
}) => {
  const [activeSideId, setActiveSideId] = useState<string>(
    selectedCategory || 'All'
  );

  useEffect(() => {
    if (isOpen) {
      setActiveSideId(selectedCategory || 'All');
    }
  }, [isOpen, selectedCategory]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const categoryList = useMemo(() => {
    const visible = (categories || []).filter((c) => c.visible);
    return visible.map((cat) => {
      const matching =
        cat.id === 'All'
          ? products
          : products.filter(
              (p) =>
                p.primaryCategory === cat.id ||
                (Array.isArray(p.categories) && p.categories.includes(cat.id))
            );
      return {
        ...cat,
        shortLabel: SIDEBAR_LABELS[cat.id] || cat.label,
        thumb: resolveCategoryThumbnail(cat.id, products),
        products: matching,
      };
    });
  }, [categories, products]);

  const activeCategory = useMemo(
    () =>
      categoryList.find((c) => c.id === activeSideId) ||
      categoryList[0] ||
      null,
    [categoryList, activeSideId]
  );

  if (!isOpen) return null;

  const subCatTiles = (activeCategory?.subCategories || []).map((sub, idx) => {
    const subMatch = activeCategory?.products.find(
      (p) =>
        p.subCategory?.toLowerCase() === sub.toLowerCase() ||
        p.title.toLowerCase().includes(sub.toLowerCase())
    );
    const fallbackProd =
      activeCategory?.products[idx % Math.max(1, activeCategory.products.length)];
    return {
      name: sub,
      thumb: getProductThumb(
        subMatch || fallbackProd,
        activeCategory?.thumb || FALLBACK_CATEGORY_IMAGES.All
      ),
    };
  });

  const featuredItems = (activeCategory?.products || []).slice(0, 12);

  return (
    <div
      role="region"
      aria-label="Shop by Category"
      className="w-full max-w-full h-screen bg-[#D81B60] text-white relative z-10 flex flex-col box-border overflow-hidden"
    >
      {/* Deep Dark Pink Sticky Top Bar */}
      <div className="sticky top-0 z-30 w-full bg-[#D81B60] text-white border-b border-white/20 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 shrink-0">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-bold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>
        <h2 className="font-display font-extrabold text-base text-white truncate">
          Categories
        </h2>
        <div className="w-10 shrink-0" aria-hidden="true" />
      </div>

      {/* 2-Pane Visual Category Browser */}
      <div className="flex-1 flex min-h-0 overflow-hidden w-full max-w-6xl mx-auto">
        {/* Left Vertical Category Sidebar */}
        <aside
          aria-label="Category list"
          className="w-[88px] sm:w-32 shrink-0 bg-[#C2185B] border-r border-white/20 overflow-y-auto no-scrollbar pb-10"
        >
          {categoryList.map((cat) => {
            const isSelected = activeCategory?.id === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setActiveSideId(cat.id)}
                className={`relative w-full py-3 px-1.5 flex flex-col items-center gap-1.5 border-b border-white/15 transition-colors cursor-pointer touch-manipulation ${
                  isSelected
                    ? 'bg-[#D81B60] text-white'
                    : 'text-pink-100 hover:bg-white/10'
                }`}
              >
                {isSelected && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-2 bottom-2 w-1 rounded-r-full bg-white"
                  />
                )}
                <div
                  className={`w-12 h-12 sm:w-14 sm:h-14 rounded-xl overflow-hidden bg-white shrink-0 shadow-2xs ${
                    isSelected
                      ? 'ring-2 ring-white ring-offset-2 ring-offset-[#D81B60]'
                      : 'border border-white/35'
                  }`}
                >
                  <img
                    src={cat.thumb}
                    alt={cat.shortLabel}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                    decoding="async"
                  />
                </div>
                <span
                  className={`text-[11px] leading-tight text-center line-clamp-2 ${
                    isSelected ? 'font-extrabold text-white' : 'font-medium text-pink-50'
                  }`}
                >
                  {cat.shortLabel}
                </span>
              </button>
            );
          })}
        </aside>

        {/* Right Pane: 3-Column Visual Sub-Category & Product Grid on Deep Dark Pink */}
        <div className="flex-1 min-w-0 bg-[#D81B60] overflow-y-auto px-3 sm:px-5 py-4 pb-12 space-y-6">
          {activeCategory && (
            <>
              {/* Active Category Header + View All */}
              <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/20">
                <div className="min-w-0">
                  <h3 className="font-display font-extrabold text-sm sm:text-base text-white truncate">
                    {activeCategory.label}
                  </h3>
                  <p className="text-[11px] text-pink-100 font-medium">
                    {activeCategory.products.length} items available
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onSelectCategory(activeCategory.id as CategoryId, '');
                    onClose();
                  }}
                  className="min-h-[38px] px-3 rounded-full bg-white text-[#D81B60] hover:bg-pink-50 text-xs font-extrabold inline-flex items-center gap-0.5 shrink-0 shadow-2xs cursor-pointer touch-manipulation"
                >
                  <span>View All</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Sub-Categories 3-Column Visual Grid */}
              {subCatTiles.length > 0 && (
                <section aria-label="Sub-categories">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-pink-100 mb-2.5">
                    Shop by Type
                  </p>
                  <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
                    {subCatTiles.map((sub) => (
                      <button
                        key={sub.name}
                        type="button"
                        onClick={() => {
                          onSelectCategory(
                            activeCategory.id as CategoryId,
                            sub.name
                          );
                          onClose();
                        }}
                        className="flex flex-col items-center gap-1.5 text-center p-1.5 rounded-xl bg-white border border-white/30 shadow-xs cursor-pointer touch-manipulation group"
                      >
                        <div className="w-full aspect-square rounded-lg overflow-hidden bg-gray-50 border border-gray-100">
                          <img
                            src={sub.thumb}
                            alt={sub.name}
                            loading="lazy"
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            decoding="async"
                          />
                        </div>
                        <span className="text-[11px] sm:text-xs font-semibold text-gray-900 line-clamp-2 leading-tight px-0.5">
                          {sub.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Popular Products 3-Column Visual Grid */}
              {featuredItems.length > 0 && (
                <section aria-label="Popular products">
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-pink-100 mb-2.5">
                    Popular in {activeCategory.shortLabel}
                  </p>
                  <div className="grid grid-cols-3 gap-2.5 sm:gap-3.5">
                    {featuredItems.map((prod) => (
                      <button
                        key={prod.id}
                        type="button"
                        onClick={() => {
                          if (onOpenProduct) {
                            onClose();
                            onOpenProduct(prod);
                          } else {
                            onSelectCategory(
                              activeCategory.id as CategoryId,
                              ''
                            );
                            onClose();
                          }
                        }}
                        className="flex flex-col items-center gap-1 text-center p-1.5 rounded-xl bg-white border border-white/30 shadow-xs cursor-pointer touch-manipulation"
                      >
                        <div className="w-full aspect-square rounded-lg overflow-hidden bg-slate-50 border border-gray-100">
                          <ProductVisual
                            product={prod}
                            imageOverride={getProductThumb(prod, '') || undefined}
                            fit="cover"
                            className="w-full h-full"
                          />
                        </div>
                        <span className="text-[11px] font-medium text-gray-800 line-clamp-1 w-full px-0.5">
                          {prod.title}
                        </span>
                        <span className="text-[11px] font-extrabold text-gray-900 tabular-nums">
                          {formatINR(prod.price)}
                        </span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
