import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { CategoryId, HeroBanner } from '../types';
import { useResolvedMediaUrl } from '../utils/mediaStore';

interface HeroBannerSliderProps {
  banners: HeroBanner[];
  onExploreCategory: (category: CategoryId) => void;
  onOpenLinkedProduct: (productId: string) => void;
}

const FALLBACK_GRADIENTS: string[] = [
  'bg-gradient-to-r from-[#880E4F] via-[#AD1457] to-[#D81B60]',
  'bg-gradient-to-r from-[#5B0B31] via-[#9C144E] to-[#C2185B]',
  'bg-gradient-to-r from-[#4A0724] via-[#880E4F] to-[#B81457]',
];

const AUTO_SLIDE_MS = 3000;
const SWIPE_THRESHOLD_PX = 36;

interface BannerSlideItemProps {
  banner: HeroBanner;
  index: number;
  isCurrent: boolean;
  onAction: (banner: HeroBanner) => void;
}

const BannerSlideItem: React.FC<BannerSlideItemProps> = React.memo(({
  banner,
  index,
  isCurrent,
  onAction,
}) => {
  const resolvedImage = useResolvedMediaUrl(banner.image);
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [resolvedImage]);

  const hasValidImage = Boolean(resolvedImage) && !imgFailed;
  const fallbackBg = FALLBACK_GRADIENTS[index % FALLBACK_GRADIENTS.length];

  return (
    <div
      aria-hidden={!isCurrent}
      onClick={() => onAction(banner)}
      className={`relative w-full min-w-full shrink-0 h-[138px] sm:h-[188px] md:h-[214px] overflow-hidden cursor-pointer ${fallbackBg}`}
    >
      {/* Full-bleed Campaign Photography */}
      {hasValidImage && (
        <img
          src={resolvedImage}
          alt={banner.title}
          loading={index === 0 ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setImgFailed(true)}
          className="absolute inset-0 w-full h-full object-cover object-center transition-transform duration-700 ease-out"
        />
      )}

      {/* Measured Contrast Scrim so Typography Always Meets WCAG AA */}
      <div
        className={`absolute inset-0 ${
          hasValidImage
            ? 'bg-gradient-to-r from-[#36051B]/92 via-[#6A0A36]/75 to-[#36051B]/15'
            : 'bg-gradient-to-r from-black/25 via-transparent to-black/15'
        }`}
      />

      {/* Editorial Left Copy + Crisp White Shop Now Action */}
      <div className="relative z-10 h-full max-w-[74%] sm:max-w-[58%] px-3.5 sm:px-7 py-3 sm:py-5 flex flex-col justify-center">
        {banner.tag && (
          <p className="text-[10px] sm:text-xs font-extrabold tracking-wide text-[#FFE500] truncate">
            {banner.tag}
          </p>
        )}
        <h2 className="font-display font-extrabold text-[15px] sm:text-xl md:text-2xl text-white leading-tight line-clamp-2 mt-0.5 [text-wrap:balance] drop-shadow-xs">
          {banner.title}
        </h2>
        {banner.subtitle && (
          <p className="text-[11px] sm:text-xs text-pink-100/95 line-clamp-1 sm:line-clamp-2 mt-0.5">
            {banner.subtitle}
          </p>
        )}
        <div className="mt-2 sm:mt-3 flex items-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onAction(banner);
            }}
            className="h-8 sm:h-9 min-h-0 px-3 sm:px-4 rounded-lg bg-white hover:bg-pink-50 active:scale-[0.98] text-[#AD1457] text-[11px] sm:text-xs font-extrabold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFE500] cursor-pointer touch-manipulation"
          >
            <span>{banner.ctaLabel || 'Shop Now'}</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" />
          </button>
        </div>
      </div>
    </div>
  );
});

export const HeroBannerSlider: React.FC<HeroBannerSliderProps> = React.memo(({
  banners,
  onExploreCategory,
  onOpenLinkedProduct,
}) => {
  const activeBanners = useMemo(
    () => banners.filter((b) => b.active !== false),
    [banners]
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const [isPaused, setIsPaused] = useState(false);

  const touchStartXRef = useRef<number | null>(null);
  const touchStartYRef = useRef<number | null>(null);
  const didSwipeRef = useRef(false);
  const swipeResetTimerRef = useRef<number | null>(null);

  const slideCount = activeBanners.length;
  const currentIndex = slideCount > 0 ? activeIndex % slideCount : 0;

  const goToNext = useCallback(() => {
    if (slideCount <= 1) return;
    setActiveIndex((prev) => (prev + 1) % slideCount);
  }, [slideCount]);

  const goToPrev = useCallback(() => {
    if (slideCount <= 1) return;
    setActiveIndex((prev) => (prev - 1 + slideCount) % slideCount);
  }, [slideCount]);

  // Auto-advance every 3 seconds (pauses during pointer hover or touch swipe)
  useEffect(() => {
    if (slideCount <= 1 || isPaused) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % slideCount);
    }, AUTO_SLIDE_MS);
    return () => window.clearInterval(timer);
  }, [slideCount, isPaused]);

  useEffect(() => {
    return () => {
      if (swipeResetTimerRef.current) {
        window.clearTimeout(swipeResetTimerRef.current);
      }
    };
  }, []);

  if (slideCount === 0) return null;

  const handleBannerAction = (banner: HeroBanner) => {
    if (didSwipeRef.current) {
      didSwipeRef.current = false;
      return;
    }
    if (banner.linkedProductId) {
      onOpenLinkedProduct(banner.linkedProductId);
    } else {
      onExploreCategory(banner.targetCategory || 'All');
    }
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length !== 1) return;
    touchStartXRef.current = e.touches[0].clientX;
    touchStartYRef.current = e.touches[0].clientY;
    didSwipeRef.current = false;
    setIsPaused(true);
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    setIsPaused(false);
    if (
      touchStartXRef.current === null ||
      touchStartYRef.current === null ||
      e.changedTouches.length === 0
    ) {
      return;
    }
    const deltaX = e.changedTouches[0].clientX - touchStartXRef.current;
    const deltaY = e.changedTouches[0].clientY - touchStartYRef.current;
    touchStartXRef.current = null;
    touchStartYRef.current = null;

    if (
      Math.abs(deltaX) >= SWIPE_THRESHOLD_PX &&
      Math.abs(deltaX) > Math.abs(deltaY)
    ) {
      didSwipeRef.current = true;
      if (deltaX < 0) {
        goToNext();
      } else {
        goToPrev();
      }
      if (swipeResetTimerRef.current) {
        window.clearTimeout(swipeResetTimerRef.current);
      }
      swipeResetTimerRef.current = window.setTimeout(() => {
        didSwipeRef.current = false;
        swipeResetTimerRef.current = null;
      }, 250);
    }
  };

  return (
    <section
      aria-label="Featured store promotional offers"
      className="w-full max-w-7xl mx-auto px-2 sm:px-6 pt-1.5 sm:pt-2.5 pb-0.5"
    >
      <div
        className="relative w-full group"
        onMouseEnter={() => setIsPaused(true)}
        onMouseLeave={() => setIsPaused(false)}
      >
        <div
          className="w-full overflow-hidden rounded-2xl border border-white/25 shadow-md touch-pan-y select-none bg-[#880E4F]"
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
        >
          <div
            className="flex w-full transition-transform duration-500 ease-out will-change-transform"
            style={{ transform: `translateX(-${currentIndex * 100}%)` }}
          >
            {activeBanners.map((banner, idx) => (
              <BannerSlideItem
                key={banner.id}
                banner={banner}
                index={idx}
                isCurrent={idx === currentIndex}
                onAction={handleBannerAction}
              />
            ))}
          </div>
        </div>

        {/* Desktop Previous / Next Controls */}
        {slideCount > 1 && (
          <>
            <button
              type="button"
              onClick={goToPrev}
              aria-label="Previous offer banner"
              className="hidden sm:flex absolute left-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 min-h-0 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/25 items-center justify-center transition-colors cursor-pointer touch-manipulation"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={goToNext}
              aria-label="Next offer banner"
              className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 z-20 w-9 h-9 min-h-0 rounded-full bg-black/45 hover:bg-black/70 text-white border border-white/25 items-center justify-center transition-colors cursor-pointer touch-manipulation"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}
      </div>

      {/* Tiny, Neat Compact Horizontal Pagination Dots (6px height) */}
      {slideCount > 1 && (
        <div
          className="flex items-center justify-center gap-1.5 pt-1.5 pb-0.5"
          role="tablist"
          aria-label="Promotional banner slides"
        >
          {activeBanners.map((b, idx) => (
            <button
              key={b.id}
              type="button"
              role="tab"
              aria-selected={idx === currentIndex}
              aria-label={`Slide ${idx + 1}: ${b.title}`}
              onClick={() => setActiveIndex(idx)}
              className="h-3 min-h-0 px-0.5 inline-flex items-center justify-center bg-transparent border-0 cursor-pointer focus-visible:outline-none"
            >
              <span
                className={`block h-[6px] rounded-full transition-all duration-300 ${
                  idx === currentIndex
                    ? 'w-5 bg-white shadow-xs'
                    : 'w-[6px] bg-white/45 hover:bg-white/75'
                }`}
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );
});
