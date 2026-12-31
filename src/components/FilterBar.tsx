import React, { useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { formatINR } from '../data/products';
import { Product, StoreSettings } from '../types';

export interface ActiveFilters {
  color: string;
  size: string;
  maxPrice: number;
  minDiscount: number;
  minRating?: number;
}

interface FilterBarProps {
  products: Product[];
  filters: ActiveFilters;
  storeSettings: StoreSettings;
  onChange: (next: ActiveFilters) => void;
  onReset: () => void;
}

export const FilterBar: React.FC<FilterBarProps> = React.memo(({
  products,
  filters,
  storeSettings,
  onChange,
  onReset,
}) => {
  const [expanded, setExpanded] = useState(false);

  const cfg = storeSettings.filterConfig;
  const isDark = storeSettings.themeMode === 'dark';

  const availableColors = useMemo(() => {
    const map = new Map<string, string>();
    products.forEach((p) => {
      p.colors.forEach((c) => {
        if (c.name && !map.has(c.name)) {
          map.set(c.name, c.hex);
        }
      });
    });
    return Array.from(map.entries())
      .map(([name, hex]) => ({ name, hex }))
      .slice(0, 14);
  }, [products]);

  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => p.sizes.forEach((s) => set.add(s)));
    return Array.from(set).slice(0, 14);
  }, [products]);

  if (!storeSettings.featureFlags.multiFilterSystem) return null;

  const hasAnyFilterEnabled =
    cfg.showColorFilter ||
    cfg.showSizeFilter ||
    cfg.showPriceFilter ||
    cfg.showDiscountFilter ||
    cfg.showRatingFilter !== false;

  if (!hasAnyFilterEnabled) return null;

  const activeCount =
    (filters.color ? 1 : 0) +
    (filters.size ? 1 : 0) +
    (filters.maxPrice < cfg.maxPriceCap ? 1 : 0) +
    (filters.minDiscount > 0 ? 1 : 0) +
    ((filters.minRating || 0) > 0 ? 1 : 0);

  return (
    <div className="mb-1.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className={`h-8 px-2.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer touch-manipulation ${
            isDark
              ? 'bg-[#182032] border-white/15 text-white hover:bg-slate-800'
              : 'bg-white border-white/80 text-gray-900 hover:bg-pink-50'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          <span>Filters</span>
          {activeCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#FFE500] text-[#0F172A] text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums">
              {activeCount}
            </span>
          )}
          {expanded ? (
            <ChevronUp className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>

        {/* Quick Active Filter Chips */}
        {filters.color && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, color: '' })}
            className="h-8 px-2.5 rounded-lg bg-[#2874F0] text-white text-xs font-bold shadow-2xs"
          >
            Color: {filters.color} ✕
          </button>
        )}
        {filters.size && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, size: '' })}
            className="h-8 px-2.5 rounded-lg bg-[#2874F0] text-white text-xs font-bold shadow-2xs"
          >
            Size: {filters.size} ✕
          </button>
        )}
        {filters.maxPrice < cfg.maxPriceCap && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, maxPrice: cfg.maxPriceCap })}
            className="h-8 px-2.5 rounded-lg bg-[#FB641B] text-white text-xs font-bold tabular-nums shadow-2xs"
          >
            Under {formatINR(filters.maxPrice)} ✕
          </button>
        )}
        {filters.minDiscount > 0 && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, minDiscount: 0 })}
            className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-bold tabular-nums shadow-2xs"
          >
            {filters.minDiscount}%+ OFF ✕
          </button>
        )}
        {(filters.minRating || 0) > 0 && (
          <button
            type="button"
            onClick={() => onChange({ ...filters, minRating: 0 })}
            className="h-8 px-2.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-extrabold tabular-nums shadow-2xs"
          >
            {filters.minRating}★+ Rating ✕
          </button>
        )}

        {activeCount > 0 && (
          <button
            type="button"
            onClick={onReset}
            className={`h-8 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
              isDark
                ? 'text-[#FFE500] hover:bg-white/10'
                : 'text-white hover:bg-white/15'
            }`}
          >
            <RotateCcw className="w-3 h-3" />
            <span>Reset</span>
          </button>
        )}
      </div>

      {expanded && (
        <div
          className={`mt-2.5 p-4 rounded-xl border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 shadow-xs ${
            isDark
              ? 'bg-[#182032] border-white/15 text-white'
              : 'bg-white border-slate-200 text-slate-900'
          }`}
        >
          {/* Color Filter */}
          {cfg.showColorFilter && availableColors.length > 0 && (
            <div>
              <p
                className={`text-[11px] font-extrabold uppercase tracking-wide mb-2 ${
                  isDark ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Color
              </p>
              <div className="flex flex-wrap gap-1.5">
                {availableColors.map((c) => {
                  const selected = filters.color === c.name;
                  return (
                    <button
                      key={c.name}
                      type="button"
                      onClick={() =>
                        onChange({ ...filters, color: selected ? '' : c.name })
                      }
                      className={`h-7 px-2 rounded-md border text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors ${
                        selected
                          ? isDark
                            ? 'bg-[#FFE500] text-[#0F172A] border-[#FFE500]'
                            : 'bg-[#2874F0] text-white border-[#2874F0]'
                          : isDark
                            ? 'bg-white/10 border-white/10 text-slate-200'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-blue-50'
                      }`}
                    >
                      <span
                        className="w-3 h-3 rounded-full border border-black/20 shrink-0"
                        style={{ backgroundColor: c.hex }}
                      />
                      <span className="truncate max-w-[90px]">{c.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Size Filter */}
          {cfg.showSizeFilter && availableSizes.length > 0 && (
            <div>
              <p
                className={`text-[11px] font-extrabold uppercase tracking-wide mb-2 ${
                  isDark ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Size
              </p>
              <div className="flex flex-wrap gap-1.5">
                {availableSizes.map((sz) => {
                  const selected = filters.size === sz;
                  return (
                    <button
                      key={sz}
                      type="button"
                      onClick={() =>
                        onChange({ ...filters, size: selected ? '' : sz })
                      }
                      className={`h-7 px-2.5 rounded-md border text-[11px] font-bold transition-colors ${
                        selected
                          ? isDark
                            ? 'bg-[#FFE500] text-[#0F172A] border-[#FFE500]'
                            : 'bg-[#2874F0] text-white border-[#2874F0]'
                          : isDark
                            ? 'bg-white/10 border-white/10 text-slate-200'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-blue-50'
                      }`}
                    >
                      {sz}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Price Range Filter */}
          {cfg.showPriceFilter && (
            <div>
              <div className="flex items-center justify-between mb-2">
                <p
                  className={`text-[11px] font-extrabold uppercase tracking-wide ${
                    isDark ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  Max Price
                </p>
                <span className="text-xs font-extrabold tabular-nums text-[#2874F0] dark:text-[#FFE500]">
                  {filters.maxPrice >= cfg.maxPriceCap
                    ? 'Any Price'
                    : `Up to ${formatINR(filters.maxPrice)}`}
                </span>
              </div>
              <input
                type="range"
                min={200}
                max={cfg.maxPriceCap}
                step={100}
                value={Math.min(filters.maxPrice, cfg.maxPriceCap)}
                onChange={(e) =>
                  onChange({ ...filters, maxPrice: Number(e.target.value) })
                }
                className="w-full accent-[#2874F0] cursor-pointer"
              />
              <div className="flex flex-wrap gap-1.5 mt-2">
                {[499, 999, 1499, 2499]
                  .filter((p) => p <= cfg.maxPriceCap)
                  .map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...filters,
                          maxPrice:
                            filters.maxPrice === preset
                              ? cfg.maxPriceCap
                              : preset,
                        })
                      }
                      className={`h-7 px-2 rounded-md border text-[11px] font-bold tabular-nums ${
                        filters.maxPrice === preset
                          ? isDark
                            ? 'bg-[#FFE500] text-[#0F172A] border-[#FFE500]'
                            : 'bg-[#FB641B] text-white border-[#FB641B]'
                          : isDark
                            ? 'bg-white/10 border-white/10 text-slate-200'
                            : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-orange-50'
                      }`}
                    >
                      ≤ {formatINR(preset)}
                    </button>
                  ))}
              </div>
            </div>
          )}

          {/* Discount % Filter */}
          {cfg.showDiscountFilter && (
            <div>
              <p
                className={`text-[11px] font-extrabold uppercase tracking-wide mb-2 ${
                  isDark ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Discount %
              </p>
              <div className="flex flex-wrap gap-1.5">
                {(cfg.discountSteps || [10, 25, 40, 50]).map((pct) => {
                  const selected = filters.minDiscount === pct;
                  return (
                    <button
                      key={pct}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...filters,
                          minDiscount: selected ? 0 : pct,
                        })
                      }
                      className={`h-7 px-2.5 rounded-md border text-[11px] font-bold tabular-nums transition-colors ${
                        selected
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : isDark
                            ? 'bg-white/10 border-white/10 text-slate-200'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100'
                      }`}
                    >
                      {pct}%+ OFF
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Customer Rating Filter */}
          {cfg.showRatingFilter !== false && (
            <div>
              <p
                className={`text-[11px] font-extrabold uppercase tracking-wide mb-2 ${
                  isDark ? 'text-slate-300' : 'text-slate-500'
                }`}
              >
                Customer Rating (रेटिंग)
              </p>
              <div className="flex flex-wrap gap-1.5">
                {[4, 3.5, 3].map((rVal) => {
                  const selected = filters.minRating === rVal;
                  return (
                    <button
                      key={rVal}
                      type="button"
                      onClick={() =>
                        onChange({
                          ...filters,
                          minRating: selected ? 0 : rVal,
                        })
                      }
                      className={`h-7 px-2.5 rounded-md border text-[11px] font-bold tabular-nums transition-colors ${
                        selected
                          ? 'bg-amber-500 text-slate-950 border-amber-500'
                          : isDark
                            ? 'bg-white/10 border-white/10 text-slate-200'
                            : 'bg-amber-50 border-amber-200 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {rVal}★ &amp; above
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
