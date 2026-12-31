import React, { useState } from 'react';
import { Star } from 'lucide-react';
import { formatINR } from '../data/products';
import { Product, StoreSettings, VideoAd } from '../types';
import { ProductVisual } from './ProductVisual';
import {
  getLinkedProducts,
  getProductThumbnail,
  ReelMediaSurface,
} from './VideoAdsShowcase';

export interface InFeedVideoEntry {
  key: string;
  ad: VideoAd;
  product: Product;
  reelIndex: number;
}

export type HomeFeedGridItem =
  | { kind: 'product'; key: string; product: Product }
  | { kind: 'video'; entry: InFeedVideoEntry };

/**
 * Builds the list of shoppable reels for the homepage in-feed video cards
 * and the interleaved 2-column grid (inserting a video card every 2-3 rows,
 * alternating left/right columns alongside a regular product card).
 */
export function buildInFeedGridItems(params: {
  filteredProducts: Product[];
  allProducts: Product[];
  videoAds: VideoAd[];
  enableInFeedVideos: boolean;
}): { items: HomeFeedGridItem[]; playableReels: VideoAd[] } {
  const { filteredProducts, allProducts, videoAds, enableInFeedVideos } = params;

  const safeFiltered = Array.isArray(filteredProducts)
    ? filteredProducts.filter((p): p is Product => Boolean(p && p.id))
    : [];
  const safeAll = Array.isArray(allProducts) ? allProducts : [];
  const safeAds = Array.isArray(videoAds) ? videoAds : [];

  if (!enableInFeedVideos || safeFiltered.length < 5) {
    return {
      items: safeFiltered.map((product, idx) => ({
        kind: 'product',
        key: `prod-${idx}-${product.id}`,
        product,
      })),
      playableReels: [],
    };
  }

  const candidateReels: { ad: VideoAd; product: Product }[] = [];
  const coveredProductIds = new Set<string>();
  const filteredIdSet = new Set(safeFiltered.map((fp) => fp.id));

  safeAds
    .filter((ad) => ad && typeof ad === 'object' && ad.active !== false)
    .forEach((ad) => {
      const linked = getLinkedProducts(ad, safeAll);
      const filteredMatch =
        linked.find((lp) => filteredIdSet.has(lp.id)) ||
        safeFiltered.find(
          (fp) =>
            ad.targetCategory &&
            ad.targetCategory !== 'All' &&
            (fp.primaryCategory === ad.targetCategory ||
              (Array.isArray(fp.categories) &&
                fp.categories.includes(ad.targetCategory)))
        );

      if (filteredMatch) {
        const enrichedAd: VideoAd =
          linked.length > 0
            ? ad
            : {
                ...ad,
                linkedProductId: filteredMatch.id,
                linkedProductIds: [filteredMatch.id],
              };
        candidateReels.push({ ad: enrichedAd, product: filteredMatch });
        coveredProductIds.add(filteredMatch.id);
      }
    });

  // Also include any products that have a direct uploaded/linked demo videoUrl
  safeFiltered.forEach((product) => {
    if (
      typeof product.videoUrl === 'string' &&
      product.videoUrl.trim() &&
      !coveredProductIds.has(product.id)
    ) {
      const thumb = getProductThumbnail(product);
      candidateReels.push({
        ad: {
          id: `product-reel-${product.id}`,
          title: product.title,
          caption: `${product.brand || 'ZivkoShop'} • ${formatINR(product.price || 0)}`,
          badge: product.discountPercent > 0 ? `${product.discountPercent}% OFF` : 'VIDEO',
          videoUrl: product.videoUrl.trim(),
          posterImage: thumb,
          linkedProductId: product.id,
          linkedProductIds: [product.id],
          targetCategory: product.primaryCategory,
          active: true,
          createdAt: Date.now(),
        },
        product,
      });
      coveredProductIds.add(product.id);
    }
  });

  if (candidateReels.length === 0) {
    safeFiltered.forEach((product) => {
      if (candidateReels.length >= 4) return;
      const thumb = getProductThumbnail(product);
      if (!thumb) return;
      candidateReels.push({
        ad: {
          id: `auto-reel-${product.id}`,
          title: product.title,
          caption: `${product.brand || 'ZivkoShop'} • ${formatINR(product.price || 0)}`,
          badge: product.discountPercent > 0 ? `${product.discountPercent}% OFF` : 'VIDEO',
          videoUrl: `reel://${product.id}`,
          posterImage: thumb,
          linkedProductId: product.id,
          linkedProductIds: [product.id],
          targetCategory: product.primaryCategory,
          active: true,
          createdAt: Date.now(),
        },
        product,
      });
    });
  }

  if (candidateReels.length === 0) {
    return {
      items: safeFiltered.map((product, idx) => ({
        kind: 'product',
        key: `prod-${idx}-${product.id}`,
        product,
      })),
      playableReels: [],
    };
  }

  const playableReels = candidateReels.map((c) => c.ad);
  const items: HomeFeedGridItem[] = [];
  let slotIndex = 0;
  let nextVideoRow = 2; // Row 3 (after 2 rows of regular products), then rows 6, 9, 12...
  let videoCursor = 0;

  const tryInsertVideoAtCurrentSlot = () => {
    const currentRow = Math.floor(slotIndex / 2);
    const currentCol = slotIndex % 2;
    const targetCol = videoCursor % 2; // Alternates Left col -> Right col -> Left col

    if (currentRow === nextVideoRow && currentCol === targetCol) {
      const reelIdx = videoCursor % candidateReels.length;
      const chosen = candidateReels[reelIdx];
      items.push({
        kind: 'video',
        entry: {
          key: `infeed-video-${videoCursor}-${chosen.ad.id}`,
          ad: chosen.ad,
          product: chosen.product,
          reelIndex: reelIdx,
        },
      });
      slotIndex += 1;
      videoCursor += 1;
      nextVideoRow += 3; // Leave 2 full product rows before the next video row
      return true;
    }
    return false;
  };

  safeFiltered.forEach((product, idx) => {
    tryInsertVideoAtCurrentSlot();
    items.push({
      kind: 'product',
      key: `prod-${idx}-${product.id}`,
      product,
    });
    slotIndex += 1;
    tryInsertVideoAtCurrentSlot();
  });

  return { items, playableReels };
}

interface InFeedVideoCardProps {
  entry: InFeedVideoEntry;
  storeSettings: StoreSettings;
  onOpenVideo: (entry: InFeedVideoEntry) => void;
}

export const InFeedVideoCard: React.FC<InFeedVideoCardProps> = React.memo(({
  entry,
  storeSettings,
  onOpenVideo,
}) => {
  const { ad, product } = entry;
  const [thumbFailed, setThumbFailed] = useState(false);

  const isDark = storeSettings.themeMode === 'dark';
  const thumb = getProductThumbnail(product);
  const numRating = Number(product.rating);
  const displayRating =
    Number.isFinite(numRating) && numRating > 0 ? numRating.toFixed(1) : '4.3';

  return (
    <article
      onClick={() => onOpenVideo(entry)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpenVideo(entry);
        }
      }}
      aria-label={`Watch video demo for ${product.title}, ${formatINR(product.price)}`}
      className={`pmm-card-contain relative w-full h-full min-h-[275px] sm:min-h-[320px] rounded-lg border overflow-hidden flex flex-col cursor-pointer touch-manipulation group transition-shadow duration-150 sm:hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F43397] ${
        isDark
          ? 'bg-[#18040E] border-white/15'
          : 'bg-[#18040E] border-gray-200'
      }`}
    >
      {/* Full-bleed Muted Auto-Playing Vertical Video / Reel Surface */}
      <div className="absolute inset-0 w-full h-full">
        <ReelMediaSurface
          ad={ad}
          linkedProducts={[product]}
          isMuted={true}
          isPlaying={true}
          hideProgressBar={true}
        />
      </div>

      {/* Subtle Bottom Scrim for Crisp Contrast */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 bg-gradient-to-t from-black/75 via-black/25 to-transparent z-10" />

      {/* Top-Left Small White Video Reel Icon Badge */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-2 left-2 z-20 w-7 h-7 rounded-full bg-white/95 shadow-md flex items-center justify-center border border-slate-100"
      >
        <svg
          viewBox="0 0 24 24"
          className="w-4 h-4 text-[#1E293B]"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <path d="M3 9h18" />
          <path d="M8.5 4l2 5" />
          <path d="M14.5 4l2 5" />
          <polygon
            points="10.2 12.2 15.6 15 10.2 17.8"
            fill="currentColor"
            stroke="none"
          />
        </svg>
      </div>

      {/* Bottom Compact White Product Tag Overlay */}
      <div className="relative z-20 mt-auto m-1.5 sm:m-2 p-1.5 rounded-lg bg-white/95 backdrop-blur-xs shadow-md border border-white flex items-center gap-2">
        {/* Small Product Thumbnail on Left */}
        <div className="w-10 h-10 rounded-md overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center">
          {thumb && !thumbFailed ? (
            <img
              src={thumb}
              alt={product.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setThumbFailed(true)}
              className="w-full h-full object-cover"
            />
          ) : (
            <ProductVisual
              product={product}
              activeColorHex={product.colors?.[0]?.hex || product.accentColor}
              className="w-full h-full"
            />
          )}
        </div>

        {/* Price + Strikethrough MRP + Green Star Rating Pill */}
        <div className="min-w-0 flex-1 flex flex-col gap-0.5">
          <div className="flex items-baseline gap-1 flex-wrap tabular-nums">
            <span className="font-display font-extrabold text-xs sm:text-[13px] text-slate-900 leading-none">
              {formatINR(product.price)}
            </span>
            {product.mrp > product.price && (
              <span className="text-[10px] text-slate-400 line-through leading-none">
                {formatINR(product.mrp)}
              </span>
            )}
          </div>
          <div className="flex items-center gap-1 mt-0.5">
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums leading-none">
              <span>{displayRating}</span>
              <Star className="w-2.5 h-2.5 fill-current" />
            </span>
            {product.discountPercent > 0 && (
              <span className="text-[10px] font-bold text-emerald-700 leading-none tabular-nums truncate">
                {product.discountPercent}% OFF
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
});
