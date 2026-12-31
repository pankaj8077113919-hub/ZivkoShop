import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  ShoppingBag,
  Star,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { CategoryId, Product, VideoAd } from '../types';
import { useResolvedMediaUrl } from '../utils/mediaStore';

interface VideoAdsShowcaseProps {
  videoAds: VideoAd[];
  products: Product[];
  onOpenProduct: (product: Product) => void;
  onBuyNow: (product: Product) => void;
  onExploreCategory: (category: CategoryId) => void;
}

const BUILTIN_REEL_FRAMES: Record<string, string[]> = {
  'reel://winter-jackets': [
    '/src/assets/images/prod_winter_jacket_1796967191518.jpg',
    '/src/assets/images/banner_winter_mega_sale_1797243898269.jpg',
    '/src/assets/images/cat_winter_sweater_1797159132398.jpg',
  ],
  'reel://festive-ethnic': [
    '/src/assets/images/prod_women_fashion_1796967193655.jpg',
    '/src/assets/images/banner_festive_ethnic_1797243898245.jpg',
    '/src/assets/images/cat_women_saree_1797159131337.jpg',
  ],
  'reel://footwear-deals': [
    '/src/assets/images/prod_leather_loafers_1797067183789.jpg',
    '/src/assets/images/banner_footwear_deals_1797243897631.jpg',
    '/src/assets/images/prod_running_shoes_1796967194006.jpg',
  ],
  'reel://home-bedding': [
    '/src/assets/images/prod_home_bedding_1796967194654.jpg',
    '/src/assets/images/hero_luxury_mart_1797067182216.jpg',
    '/src/assets/images/prod_men_shirt_1796967194193.jpg',
  ],
};

export function getLinkedProducts(ad: VideoAd, products: Product[]): Product[] {
  if (!ad || !Array.isArray(products)) return [];
  const ids = new Set<string>();
  if (ad.linkedProductId) ids.add(ad.linkedProductId);
  if (Array.isArray(ad.linkedProductIds)) {
    ad.linkedProductIds.forEach((id) => {
      if (id) ids.add(id);
    });
  }
  const matched: Product[] = [];
  ids.forEach((id) => {
    const found = products.find((p) => p && p.id === id);
    if (found) matched.push(found);
  });
  return matched;
}

export function getProductThumbnail(product: Product): string | undefined {
  if (!product) return undefined;
  return (
    product.colors?.[0]?.photos?.[0]?.url ||
    product.colors?.[0]?.image ||
    product.image ||
    product.images?.[0]
  );
}

function extractYouTubeEmbedUrl(url: string, muted: boolean): string | null {
  try {
    const parsed = new URL(url);
    let videoId = '';
    if (parsed.hostname.includes('youtu.be')) {
      videoId = parsed.pathname.replace('/', '').trim();
    } else if (parsed.hostname.includes('youtube.com')) {
      if (parsed.pathname.startsWith('/shorts/')) {
        videoId = parsed.pathname.replace('/shorts/', '').split('/')[0];
      } else if (parsed.pathname.startsWith('/embed/')) {
        videoId = parsed.pathname.replace('/embed/', '').split('/')[0];
      } else {
        videoId = parsed.searchParams.get('v') || '';
      }
    }
    if (!videoId) return null;
    return `https://www.youtube.com/embed/${videoId}?autoplay=1&mute=${muted ? 1 : 0}&loop=1&playlist=${videoId}&controls=0&playsinline=1&rel=0`;
  } catch {
    return null;
  }
}

export interface ReelMediaSurfaceProps {
  ad: VideoAd;
  linkedProducts: Product[];
  isMuted: boolean;
  isPlaying: boolean;
  large?: boolean;
  hideProgressBar?: boolean;
}

/**
 * Plays native uploaded/URL MP4/WebM videos smoothly (autoPlay, muted, loop, playsInline),
 * YouTube Shorts/Video embeds, or multi-frame animated showcase reels for built-in store ads.
 */
export const ReelMediaSurface: React.FC<ReelMediaSurfaceProps> = ({
  ad,
  linkedProducts,
  isMuted,
  isPlaying,
  large = false,
  hideProgressBar = false,
}) => {
  const safeVideoUrl = typeof ad?.videoUrl === 'string' ? ad.videoUrl : '';
  const isBuiltinReel = safeVideoUrl.startsWith('reel://');
  const resolvedVideoUrl = useResolvedMediaUrl(
    isBuiltinReel || !safeVideoUrl ? undefined : safeVideoUrl
  );
  const resolvedPoster = useResolvedMediaUrl(ad?.posterImage);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoFailed, setVideoFailed] = useState(false);
  const [frameIndex, setFrameIndex] = useState(0);
  const [progressPct, setProgressPct] = useState(0);

  const youtubeEmbed = useMemo(() => {
    if (!resolvedVideoUrl || isBuiltinReel) return null;
    return extractYouTubeEmbedUrl(resolvedVideoUrl, isMuted);
  }, [resolvedVideoUrl, isBuiltinReel, isMuted]);

  const reelFrames = useMemo(() => {
    const preset = BUILTIN_REEL_FRAMES[safeVideoUrl] || [];
    const productPhotos: string[] = [];
    if (Array.isArray(linkedProducts)) {
      linkedProducts.forEach((p) => {
        if (!p) return;
        const primary = getProductThumbnail(p);
        if (primary) productPhotos.push(primary);
        if (Array.isArray(p.images)) {
          p.images.forEach((img) => {
            if (img) productPhotos.push(img);
          });
        }
        if (Array.isArray(p.colors)) {
          p.colors.forEach((c) => {
            if (c?.image) productPhotos.push(c.image);
            if (Array.isArray(c?.photos)) {
              c.photos.forEach((ph) => {
                if (ph?.url) productPhotos.push(ph.url);
              });
            }
          });
        }
      });
    }
    const combined = [
      ...(resolvedPoster ? [resolvedPoster] : []),
      ...preset,
      ...productPhotos,
    ];
    return Array.from(new Set(combined));
  }, [safeVideoUrl, linkedProducts, resolvedPoster]);

  useEffect(() => {
    setVideoFailed(false);
  }, [resolvedVideoUrl]);

  // Sync mute & play/pause state on real HTML5 <video>
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.defaultMuted = isMuted;
    el.muted = isMuted;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isMuted, isPlaying, resolvedVideoUrl]);

  // Smooth looping frame progression for built-in showcase reels or fallback
  const useAnimatedReel =
    isBuiltinReel || !resolvedVideoUrl || videoFailed;

  useEffect(() => {
    if (!useAnimatedReel || !isPlaying) return;
    const stepMs = 350;
    const cycleMs = 2450;
    let elapsed = 0;

    const timer = window.setInterval(() => {
      elapsed += stepMs;
      if (elapsed >= cycleMs) {
        elapsed = 0;
        setFrameIndex((prev) =>
          reelFrames.length > 0 ? (prev + 1) % reelFrames.length : 0
        );
      }
      setProgressPct(Math.min(100, Math.round((elapsed / cycleMs) * 100)));
    }, stepMs);

    return () => window.clearInterval(timer);
  }, [useAnimatedReel, isPlaying, reelFrames.length]);

  if (youtubeEmbed) {
    return (
      <iframe
        src={youtubeEmbed}
        title={ad.title}
        allow="autoplay; encrypted-media; picture-in-picture"
        className="w-full h-full border-0 pointer-events-none scale-[1.06]"
      />
    );
  }

  if (!useAnimatedReel && resolvedVideoUrl) {
    return (
      <video
        ref={videoRef}
        src={resolvedVideoUrl}
        poster={resolvedPoster}
        autoPlay={isPlaying}
        muted={isMuted}
        loop
        playsInline
        preload={isPlaying ? 'metadata' : 'none'}
        onLoadedData={() => {
          const el = videoRef.current;
          if (!el) return;
          el.defaultMuted = isMuted;
          el.muted = isMuted;
          if (isPlaying) {
            el.play().catch(() => {});
          } else {
            el.pause();
          }
        }}
        onError={() => setVideoFailed(true)}
        className="w-full h-full object-cover"
      />
    );
  }

  const activeFrame =
    reelFrames[frameIndex % Math.max(1, reelFrames.length)] || resolvedPoster;

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#220614]">
      {activeFrame ? (
        <img
          key={ad.id}
          src={activeFrame}
          alt={ad.title}
          loading={large ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          className={`w-full h-full object-cover transition-transform duration-[2450ms] ease-linear will-change-transform ${
            isPlaying
              ? frameIndex % 2 === 0
                ? 'scale-110 translate-x-1'
                : 'scale-105 -translate-x-1'
              : 'scale-100'
          }`}
        />
      ) : (
        <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[#880E4F] to-[#3B0620]">
          <Film className="w-8 h-8 text-[#FFE500] mb-2" />
          <p className="font-display font-bold text-sm text-white">{ad.title}</p>
        </div>
      )}

      {/* Subtle Reel Progress Bar at Top */}
      {!hideProgressBar && (
        <div
          className={`absolute top-2 inset-x-2.5 z-20 flex gap-1 ${
            large ? 'top-3 inset-x-4' : ''
          }`}
        >
          {(reelFrames.length > 0 ? reelFrames : ['single']).map((_, idx) => {
            const currentIdx = frameIndex % Math.max(1, reelFrames.length);
            const width =
              idx < currentIdx ? 100 : idx === currentIdx ? progressPct : 0;
            return (
              <div
                key={idx}
                className="flex-1 h-[3px] rounded-full bg-white/30 overflow-hidden"
              >
                <div
                  className="h-full bg-white transition-all duration-300 ease-linear"
                  style={{ width: `${width}%` }}
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

interface VideoReelCardProps {
  ad: VideoAd;
  products: Product[];
  isActive: boolean;
  onOpenFullScreen: () => void;
  onOpenProduct: (product: Product) => void;
  onBuyNow: (product: Product) => void;
  onExploreCategory: (category: CategoryId) => void;
}

const VideoReelCard: React.FC<VideoReelCardProps> = React.memo(({
  ad,
  products,
  isActive,
  onOpenFullScreen,
  onOpenProduct,
  onBuyNow,
  onExploreCategory,
}) => {
  const [isMuted, setIsMuted] = useState(true);
  const linkedProducts = useMemo(
    () => getLinkedProducts(ad, products),
    [ad, products]
  );
  const primaryProduct = linkedProducts[0];

  return (
    <article
      data-reel-id={ad.id}
      className="relative w-[138px] sm:w-[152px] h-[220px] sm:h-[236px] shrink-0 snap-start rounded-2xl overflow-hidden border border-white/25 bg-[#1B0410] shadow-md flex flex-col"
    >
      {/* Playable Video / Reel Surface */}
      <div
        onClick={onOpenFullScreen}
        className="absolute inset-0 cursor-pointer"
        role="button"
        tabIndex={0}
        aria-label={`Watch ${ad.title} video reel`}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenFullScreen();
          }
        }}
      >
        <ReelMediaSurface
          ad={ad}
          linkedProducts={linkedProducts}
          isMuted={isMuted}
          isPlaying={isActive}
        />
      </div>

      {/* Measured Bottom Scrim */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[66%] bg-gradient-to-t from-black/95 via-black/60 to-transparent" />

      {/* Top Controls Row: Compact Offer Label + Mute/Unmute Toggle */}
      <div className="relative z-20 flex items-center justify-between gap-1 px-2 pt-3">
        <span className="px-1.5 py-0.5 rounded bg-black/65 backdrop-blur-xs text-[9px] font-extrabold text-[#FFE500] tracking-wide truncate max-w-[86px]">
          {ad.badge || 'VIDEO'}
        </span>

        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setIsMuted((prev) => !prev);
          }}
          aria-label={isMuted ? 'Unmute video ad' : 'Mute video ad'}
          className="w-6 h-6 min-h-0 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/25 flex items-center justify-center transition-colors cursor-pointer touch-manipulation shrink-0"
        >
          {isMuted ? (
            <VolumeX className="w-3 h-3" />
          ) : (
            <Volume2 className="w-3 h-3 text-[#FFE500]" />
          )}
        </button>
      </div>

      {/* Bottom Copy + Compact Non-Clipping Product Strip */}
      <div className="relative z-20 mt-auto p-1.5 space-y-1.5">
        <div
          onClick={onOpenFullScreen}
          className="cursor-pointer px-0.5"
        >
          <h3 className="font-display font-extrabold text-[11px] sm:text-xs text-white leading-tight line-clamp-1 drop-shadow-xs">
            {ad.title}
          </h3>
        </div>

        {primaryProduct ? (
          <div className="p-1.5 rounded-xl bg-white text-slate-900 shadow-sm space-y-1">
            <button
              type="button"
              onClick={() => onOpenProduct(primaryProduct)}
              className="w-full min-h-0 block text-left cursor-pointer"
            >
              <p className="text-[10px] font-bold text-slate-900 leading-tight truncate">
                {primaryProduct.title}
              </p>
            </button>
            <div className="flex items-center justify-between gap-1">
              <button
                type="button"
                onClick={() => onOpenProduct(primaryProduct)}
                className="min-h-0 text-[11px] font-extrabold text-[#AD1457] tabular-nums whitespace-nowrap cursor-pointer"
              >
                {formatINR(primaryProduct.price)}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onBuyNow(primaryProduct);
                }}
                className="h-[22px] min-h-0 px-2 rounded-full bg-[#D81B60] hover:bg-[#AD1457] active:scale-[0.97] text-white text-[9.5px] font-extrabold leading-none inline-flex items-center justify-center whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
              >
                Buy Now
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => onExploreCategory(ad.targetCategory || 'All')}
            className="w-full h-7 min-h-0 px-2 rounded-lg bg-white hover:bg-pink-50 text-[#AD1457] text-[10px] font-extrabold inline-flex items-center justify-center gap-1 shadow-sm cursor-pointer touch-manipulation"
          >
            <ShoppingBag className="w-3 h-3 shrink-0" />
            <span className="truncate">Shop Now</span>
          </button>
        )}
      </div>
    </article>
  );
});

export const VideoAdsShowcase: React.FC<VideoAdsShowcaseProps> = React.memo(({
  videoAds,
  products,
  onOpenProduct,
  onBuyNow,
  onExploreCategory,
}) => {
  const activeVideos = useMemo(
    () => videoAds.filter((v) => v.active !== false),
    [videoAds]
  );

  const railRef = useRef<HTMLDivElement | null>(null);
  const [fullScreenIdx, setFullScreenIdx] = useState<number | null>(null);
  const [activeReelId, setActiveReelId] = useState<string | null>(
    () => activeVideos[0]?.id || null
  );

  // Enforce single active muted reel in viewport to save mobile memory & bandwidth
  useEffect(() => {
    const rail = railRef.current;
    if (!rail || activeVideos.length === 0) return;
    if (!activeVideos.some((v) => v.id === activeReelId)) {
      setActiveReelId(activeVideos[0].id);
    }
    if (typeof IntersectionObserver === 'undefined') return;
    const ratios = new Map<string, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          const id = (entry.target as HTMLElement).dataset.reelId;
          if (!id) return;
          ratios.set(id, entry.isIntersecting ? entry.intersectionRatio : 0);
        });
        let bestId = '';
        let bestRatio = 0;
        ratios.forEach((ratio, id) => {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestId = id;
          }
        });
        if (bestId && bestRatio >= 0.45) {
          setActiveReelId(bestId);
        }
      },
      { root: rail, threshold: [0, 0.45, 0.75, 1] }
    );
    const cards = rail.querySelectorAll<HTMLElement>('[data-reel-id]');
    cards.forEach((card) => observer.observe(card));
    return () => observer.disconnect();
  }, [activeVideos, activeReelId]);

  if (activeVideos.length === 0) return null;

  const scrollRail = (dir: -1 | 1) => {
    if (!railRef.current) return;
    railRef.current.scrollBy({ left: dir * 260, behavior: 'smooth' });
  };

  return (
    <section
      aria-label="Trending Deals and Video Ads"
      className="w-full max-w-7xl mx-auto px-2 sm:px-6 pt-1.5 pb-1.5"
    >
      {/* Clean White Section Header */}
      <div className="flex items-center justify-between gap-2 mb-1.5 px-0.5">
        <div className="flex items-baseline gap-2 min-w-0">
          <h2 className="font-display font-extrabold text-sm sm:text-base text-white truncate">
            Trending Deals &amp; Video Ads
          </h2>
          <span className="text-[11px] text-pink-100 font-medium whitespace-nowrap shrink-0">
            {activeVideos.length} {activeVideos.length === 1 ? 'reel' : 'reels'}
          </span>
        </div>

        {activeVideos.length > 2 && (
          <div className="hidden sm:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollRail(-1)}
              aria-label="Scroll video ads left"
              className="w-7 h-7 min-h-0 rounded-lg bg-white/15 hover:bg-white/25 text-white border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollRail(1)}
              aria-label="Scroll video ads right"
              className="w-7 h-7 min-h-0 rounded-lg bg-white/15 hover:bg-white/25 text-white border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Horizontal Auto-Playing Video Reel Strip (single active muted reel) */}
      <div
        ref={railRef}
        className="flex items-stretch gap-2 sm:gap-3 overflow-x-auto no-scrollbar snap-x snap-mandatory pb-0.5"
      >
        {activeVideos.map((ad, idx) => (
          <VideoReelCard
            key={ad.id}
            ad={ad}
            products={products}
            isActive={fullScreenIdx === null && activeReelId === ad.id}
            onOpenFullScreen={() => {
              setFullScreenIdx(idx);
            }}
            onOpenProduct={onOpenProduct}
            onBuyNow={onBuyNow}
            onExploreCategory={onExploreCategory}
          />
        ))}
      </div>

      {/* Full-Screen Shoppable Video Reel Player */}
      {fullScreenIdx !== null && (
        <FullScreenVideoReelModal
          reels={activeVideos}
          initialIndex={fullScreenIdx}
          products={products}
          onClose={() => setFullScreenIdx(null)}
          onOpenProduct={onOpenProduct}
          onBuyNow={onBuyNow}
          onExploreCategory={onExploreCategory}
        />
      )}
    </section>
  );
});

export interface FullScreenVideoReelModalProps {
  reels: VideoAd[];
  initialIndex: number;
  products: Product[];
  onClose: () => void;
  onOpenProduct: (product: Product) => void;
  onBuyNow: (product: Product) => void;
  onExploreCategory?: (category: CategoryId) => void;
}

export const FullScreenVideoReelModal: React.FC<
  FullScreenVideoReelModalProps
> = ({
  reels,
  initialIndex,
  products,
  onClose,
  onOpenProduct,
  onBuyNow,
  onExploreCategory,
}) => {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);
  const [modalMuted, setModalMuted] = useState(false);
  const [modalPlaying, setModalPlaying] = useState(true);

  useEffect(() => {
    setCurrentIndex(initialIndex);
    setModalMuted(false);
    setModalPlaying(true);
  }, [initialIndex]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  if (reels.length === 0) return null;

  const activeModalAd = reels[currentIndex % reels.length];
  const activeModalProducts = getLinkedProducts(activeModalAd, products);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activeModalAd.title}
      className="fixed inset-0 z-[80] bg-black/90 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4"
    >
      <div className="relative w-full max-w-md h-[88vh] max-h-[760px] rounded-3xl overflow-hidden bg-[#18030E] border border-white/20 shadow-2xl flex flex-col">
        {/* Video Canvas */}
        <div
          onClick={() => setModalPlaying((p) => !p)}
          className="absolute inset-0 cursor-pointer"
        >
          <ReelMediaSurface
            ad={activeModalAd}
            linkedProducts={activeModalProducts}
            isMuted={modalMuted}
            isPlaying={modalPlaying}
            large
          />
        </div>

        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%] bg-gradient-to-t from-black/95 via-black/60 to-transparent" />

        {/* Top Action Bar */}
        <div className="relative z-20 flex items-center justify-between gap-2 px-3.5 pt-5">
          <span className="px-2.5 py-1 rounded-lg bg-black/60 text-[#FFE500] text-xs font-extrabold">
            {activeModalAd.badge || 'ZivkoShop Reel'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setModalPlaying((p) => !p)}
              aria-label={modalPlaying ? 'Pause video' : 'Play video'}
              className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-black/60 text-white border border-white/25 flex items-center justify-center cursor-pointer"
            >
              {modalPlaying ? (
                <Pause className="w-4 h-4" />
              ) : (
                <Play className="w-4 h-4 ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setModalMuted((m) => !m)}
              aria-label={modalMuted ? 'Unmute video' : 'Mute video'}
              className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-black/60 text-white border border-white/25 flex items-center justify-center cursor-pointer"
            >
              {modalMuted ? (
                <VolumeX className="w-4 h-4" />
              ) : (
                <Volume2 className="w-4 h-4 text-[#FFE500]" />
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close video player"
              className="min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-black/60 text-white border border-white/25 flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Prev / Next Reel Controls */}
        {reels.length > 1 && (
          <>
            <button
              type="button"
              onClick={() =>
                setCurrentIndex((prev) => (prev - 1 + reels.length) % reels.length)
              }
              aria-label="Previous video ad"
              className="absolute left-2.5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() =>
                setCurrentIndex((prev) => (prev + 1) % reels.length)
              }
              aria-label="Next video ad"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 z-20 w-10 h-10 rounded-full bg-black/55 hover:bg-black/80 text-white border border-white/20 flex items-center justify-center cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          </>
        )}

        {/* Bottom Info + Tagged Products Drawer */}
        <div className="relative z-20 mt-auto p-4 space-y-3">
          <div>
            <h3 className="font-display font-extrabold text-base sm:text-lg text-white">
              {activeModalAd.title}
            </h3>
            {activeModalAd.caption && (
              <p className="text-xs sm:text-sm text-pink-100/90 mt-0.5">
                {activeModalAd.caption}
              </p>
            )}
          </div>

          {activeModalProducts.length > 0 ? (
            <div className="space-y-2 max-h-48 overflow-y-auto pr-0.5">
              {activeModalProducts.map((prod) => {
                const thumb = getProductThumbnail(prod);
                const numRating = Number(prod.rating);
                const ratingLabel =
                  Number.isFinite(numRating) && numRating > 0
                    ? numRating.toFixed(1)
                    : '4.3';
                return (
                  <div
                    key={prod.id}
                    className="p-2 rounded-2xl bg-white text-slate-900 shadow-lg flex items-center gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProduct(prod);
                      }}
                      className="w-12 h-12 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0 cursor-pointer"
                    >
                      {thumb ? (
                        <img
                          src={thumb}
                          alt={prod.title}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <ShoppingBag className="w-5 h-5 m-auto text-[#D81B60]" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenProduct(prod);
                      }}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <p className="text-xs font-extrabold text-slate-900 line-clamp-1">
                        {prod.title}
                      </p>
                      <div className="flex items-center gap-1.5 flex-wrap mt-0.5 tabular-nums">
                        <span className="text-xs font-extrabold text-[#AD1457]">
                          {formatINR(prod.price)}
                        </span>
                        {prod.mrp > prod.price && (
                          <span className="text-[11px] font-normal text-slate-400 line-through">
                            {formatINR(prod.mrp)}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[9.5px] font-bold leading-none">
                          <span>{ratingLabel}</span>
                          <Star className="w-2.5 h-2.5 fill-current" />
                        </span>
                      </div>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenProduct(prod);
                        }}
                        className="min-h-[36px] px-2.5 rounded-xl border border-pink-200 bg-pink-50 text-[#AD1457] text-[11px] font-bold cursor-pointer"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onBuyNow(prod);
                        }}
                        className="min-h-[36px] px-3 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        Buy Now
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            onExploreCategory && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onExploreCategory(activeModalAd.targetCategory || 'All');
                }}
                className="w-full min-h-[44px] rounded-xl bg-white text-[#AD1457] font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <ShoppingBag className="w-4 h-4" />
                <span>Shop This Collection</span>
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};
