import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Flame,
  Heart,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  MapPin,
  MessageSquare,
  Minus,
  PlayCircle,
  Plus,
  RefreshCw,
  Ruler,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Star,
  Trash2,
  Truck,
  X,
  Zap,
} from 'lucide-react';
import {
  formatINR,
  getEffectiveProductReplacement,
} from '../data/products';
import {
  Product,
  ProductAnglePhoto,
  ProductQuestion,
  ProductRatingSummary,
  ProductReview,
  resolveVariantPricing,
  StoreSettings,
} from '../types';
import { compressFileUnder150KB, formatKB } from '../utils/imageCompressor';
import { getColorSwatchStyle } from '../utils/colorAndSizeCharts';
import {
  evaluateCheckoutPincode,
  getVariantAvailableStock,
} from '../utils/inventory';
import {
  formatVideoDuration,
  getTotalProductVideoParts,
} from '../utils/sellerVideoQueue';
import { isSafeAffiliateUrl } from '../utils/storeIsolation';
import { ProductVisual } from './ProductVisual';
import { SizeGuideModal } from './SizeGuideModal';
import { TrustAssuranceStrip } from './TrustAssuranceStrip';

interface ProductDetailModalProps {
  product: Product | null;
  allProducts: Product[];
  reviews: ProductReview[];
  questions: ProductQuestion[];
  initialColor?: string;
  initialSize?: string;
  userRating?: number;
  ratingSummary?: ProductRatingSummary;
  isWishlisted: boolean;
  variantQtyMap: Record<string, number>;
  totalCartItems: number;
  cartPulseKey: number;
  showCartAddedBanner: boolean;
  storeSettings: StoreSettings;
  onRateProduct: (productId: string, stars: number) => void;
  onSubmitReview: (review: ProductReview) => void;
  onSubmitQuestion: (question: ProductQuestion) => void;
  onToggleWishlist: (productId: string) => void;
  onSelectProduct: (product: Product) => void;
  onClose: () => void;
  onOpenCart: () => void;
  onDismissCartBanner: () => void;
  onAddToCart: (product: Product, size: string, color: string) => void;
  onUpdateVariantQty: (
    product: Product,
    size: string,
    color: string,
    delta: number
  ) => void;
  onAddBundleToCart: (
    items: { product: Product; size: string; color: string }[]
  ) => void;
  onBuyNow: (product: Product, size: string, color: string) => void;
}

function getYouTubeEmbedUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const u = new URL(trimmed);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'youtu.be') {
      const id = u.pathname.replace('/', '').trim();
      return id ? `https://www.youtube.com/embed/${id}` : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      if (u.pathname.startsWith('/shorts/')) {
        const id = u.pathname.split('/')[2];
        return id ? `https://www.youtube.com/embed/${id}` : null;
      }
      if (u.pathname.startsWith('/embed/')) {
        return trimmed;
      }
      const v = u.searchParams.get('v');
      return v ? `https://www.youtube.com/embed/${v}` : null;
    }
  } catch {
    return null;
  }
  return null;
}

function buildAbsolutePhotoUrl(rawUrl?: string): string {
  if (!rawUrl) return window.location.origin;
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    return rawUrl;
  }
  if (rawUrl.startsWith('/')) {
    return `${window.location.origin}${rawUrl}`;
  }
  return window.location.origin;
}

export const ProductDetailModal: React.FC<ProductDetailModalProps> = ({
  product,
  allProducts,
  reviews,
  questions,
  initialColor,
  initialSize,
  userRating,
  ratingSummary,
  isWishlisted,
  variantQtyMap,
  totalCartItems,
  cartPulseKey,
  showCartAddedBanner,
  storeSettings,
  onRateProduct,
  onSubmitReview,
  onSubmitQuestion,
  onToggleWishlist,
  onSelectProduct,
  onClose,
  onOpenCart,
  onDismissCartBanner,
  onAddToCart,
  onUpdateVariantQty,
  onAddBundleToCart,
  onBuyNow,
}) => {
  const [selectedSize, setSelectedSize] = useState('');
  const [selectedColorName, setSelectedColorName] = useState('');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  const [mediaTab, setMediaTab] = useState<'photos' | 'video'>('photos');
  const [activeVideoIdx, setActiveVideoIdx] = useState(0);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [hoverStars, setHoverStars] = useState(0);
  const [isSizeGuideOpen, setIsSizeGuideOpen] = useState(false);
  const [selectedPairingIds, setSelectedPairingIds] = useState<string[]>([]);
  const [copiedShare, setCopiedShare] = useState(false);
  const [pinCheckInput, setPinCheckInput] = useState('');
  const [pinCheckResult, setPinCheckResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  // Feature 45: Photo Review Form State
  const [reviewName, setReviewName] = useState('');
  const [reviewStars, setReviewStars] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewPhotoUrl, setReviewPhotoUrl] = useState('');
  const [reviewPhotoBytes, setReviewPhotoBytes] = useState<number | null>(null);
  const [uploadingReviewPhoto, setUploadingReviewPhoto] = useState(false);
  const [reviewSubmittedNotice, setReviewSubmittedNotice] = useState(false);

  // Feature 46: Customer Q&A Form State
  const [qaName, setQaName] = useState('');
  const [qaQuestion, setQaQuestion] = useState('');
  const [qaSubmittedNotice, setQaSubmittedNotice] = useState(false);

  const touchStartXRef = useRef<number | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const scrollBodyRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!product) return;
    setSelectedSize(
      initialSize && product.sizes.includes(initialSize)
        ? initialSize
        : product.sizes[0] || 'Free Size'
    );
    setSelectedColorName(
      initialColor && product.colors.some((c) => c.name === initialColor)
        ? initialColor
        : product.colors[0]?.name || 'Standard'
    );
    setActiveImageIndex(0);
    setMediaTab('photos');
    setActiveVideoIdx(0);
    setHoverStars(0);
    setIsSizeGuideOpen(false);
    setCopiedShare(false);
    setReviewSubmittedNotice(false);
    setQaSubmittedNotice(false);
    setSelectedPairingIds(product.pairedProductIds || []);
    if (carouselRef.current) {
      carouselRef.current.scrollLeft = 0;
    }
    if (scrollBodyRef.current) {
      scrollBodyRef.current.scrollTop = 0;
    }
  }, [product, initialColor, initialSize]);

  // Reset swipe carousel to slide 0 whenever active color changes
  useEffect(() => {
    if (carouselRef.current) {
      carouselRef.current.scrollTo({ left: 0, behavior: 'auto' });
    }
  }, [selectedColorName]);

  useEffect(() => {
    if (!product) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isSizeGuideOpen) setIsSizeGuideOpen(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [product, isSizeGuideOpen, onClose]);

  const activeColorOption = useMemo(() => {
    if (!product) return undefined;
    return (
      product.colors.find((c) => c.name === selectedColorName) ||
      product.colors[0]
    );
  }, [product, selectedColorName]);

  // Color-wise multi-angle gallery (Feature 1 & 2)
  const galleryPhotos: ProductAnglePhoto[] = useMemo(() => {
    if (!product) return [];
    const list: ProductAnglePhoto[] = [];
    const seen = new Set<string>();
    const addPhoto = (
      url: string | undefined,
      label: ProductAnglePhoto['label'],
      id: string
    ) => {
      const clean = url?.trim();
      if (!clean || seen.has(clean)) return;
      seen.add(clean);
      list.push({ id, label, url: clean });
    };

    if (storeSettings.featureFlags.colorWiseGallery && activeColorOption) {
      if (
        Array.isArray(activeColorOption.photos) &&
        activeColorOption.photos.length > 0
      ) {
        activeColorOption.photos.forEach((ph, idx) =>
          addPhoto(ph.url, ph.label || 'Extra', ph.id || `cph-${idx}`)
        );
      }
      addPhoto(activeColorOption.image, 'Front', 'c-cover');
    }

    if (list.length === 0) {
      addPhoto(product.image, 'Front', 'p-main');
      product.images?.forEach((u, idx) =>
        addPhoto(u, idx === 0 ? 'Front' : 'Side', `p-img-${idx}`)
      );
      product.colors.forEach((c, idx) =>
        addPhoto(c.image, 'Extra', `p-clr-${idx}`)
      );
    }

    return list;
  }, [product, activeColorOption, storeSettings.featureFlags.colorWiseGallery]);

  // Feature 23: Admin-selected Frequently Bought Together items
  const pairedProducts = useMemo(() => {
    if (!product || !storeSettings.featureFlags.frequentlyBoughtTogether) {
      return [];
    }
    const ids = product.pairedProductIds || [];
    if (ids.length === 0) return [];
    return allProducts.filter(
      (p) => p.id !== product.id && p.inStock && ids.includes(p.id)
    );
  }, [product, allProducts, storeSettings.featureFlags.frequentlyBoughtTogether]);

  // Feature 22: Similar Products Section
  const similarProducts = useMemo(() => {
    if (!product || !storeSettings.featureFlags.similarProducts) return [];
    return allProducts
      .filter(
        (p) =>
          p.id !== product.id &&
          (p.primaryCategory === product.primaryCategory ||
            p.categories.some((c) => product.categories.includes(c)))
      )
      .slice(0, 4);
  }, [product, allProducts, storeSettings.featureFlags.similarProducts]);

  if (!product) return null;

  const safeIdx =
    galleryPhotos.length > 0 ? activeImageIndex % galleryPhotos.length : 0;
  const activePhoto = galleryPhotos[safeIdx];
  const hasValidMainImage =
    Boolean(activePhoto?.url) && !failedUrls[activePhoto.url];

  const availableSizes =
    product.sizes.length > 0 ? product.sizes : ['Free Size'];

  // Per-color size stock check (Features 5, 8, 13)
  const getSizeStock = (sz: string): number | null => {
    return getVariantAvailableStock(
      product,
      selectedColorName || activeColorOption?.name || 'Standard',
      sz
    );
  };

  const selectedSizeStock = getSizeStock(selectedSize);
  const canPurchaseSelected =
    product.inStock &&
    activeColorOption?.inStock !== false &&
    (selectedSizeStock === null || selectedSizeStock > 0);

  const showLowStock =
    storeSettings.featureFlags.lowStockWarning &&
    selectedSizeStock !== null &&
    selectedSizeStock > 0 &&
    selectedSizeStock <= storeSettings.lowStockThreshold;

  const videoChapters = useMemo(() => {
    if (!product || !storeSettings.featureFlags.productVideoPlayer) return [];
    return getTotalProductVideoParts(
      product,
      activeColorOption?.id || activeColorOption?.name
    );
  }, [
    product,
    storeSettings.featureFlags.productVideoPlayer,
    activeColorOption?.id,
    activeColorOption?.name,
  ]);
  const safeActiveVideoIdx = Math.min(
    activeVideoIdx,
    Math.max(0, videoChapters.length - 1)
  );
  const activeVideoChapter = videoChapters[safeActiveVideoIdx] || null;
  const hasVideo = videoChapters.length > 0;
  const ytEmbedUrl = activeVideoChapter?.url
    ? getYouTubeEmbedUrl(activeVideoChapter.url)
    : null;

  const specs = product.specifications;
  const specRows: { label: string; value: string }[] = [
    { label: 'Brand', value: specs?.brandName || product.brand },
    { label: 'Fabric / Material', value: specs?.fabric || '' },
    { label: 'Fit / Style', value: specs?.fit || '' },
    { label: 'Wash Care', value: specs?.washCare || '' },
  ].filter((r) => Boolean(r.value.trim()));

  const activePricing = resolveVariantPricing(
    product,
    selectedColorName,
    selectedSize
  );

  // Check if any size in the active color has a custom differing price so we can show ₹ right on the size chips
  const hasPerSizePricing = availableSizes.some((sz) => {
    const p = resolveVariantPricing(product, selectedColorName, sz).price;
    return p !== activePricing.price || Boolean(activeColorOption?.sizePrice?.[sz]);
  });

  // Feature 28: WhatsApp Share Card message & URL
  const shareMessage = (() => {
    const template =
      storeSettings.whatsappShareTemplate?.trim() ||
      'Check out *{title}* at *{shopName}*!\nPrice: {price} (MRP {mrp} • {discount}% OFF)\nPhoto: {photoUrl}\nShop now: {storeUrl}';
    const photoUrl = buildAbsolutePhotoUrl(
      activePhoto?.url || product.image || product.images?.[0]
    );
    const storeUrl = window.location.href.split('#')[0];
    return template
      .replace(/\{title\}/g, product.title)
      .replace(/\{price\}/g, formatINR(activePricing.price))
      .replace(/\{mrp\}/g, formatINR(activePricing.mrp))
      .replace(/\{discount\}/g, String(activePricing.discountPercent || 0))
      .replace(/\{shopName\}/g, storeSettings.shopName || 'Pankaj Mega Mart')
      .replace(/\{photoUrl\}/g, photoUrl)
      .replace(/\{storeUrl\}/g, storeUrl);
  })();

  const whatsappShareHref = `https://wa.me/?text=${encodeURIComponent(
    shareMessage
  )}`;

  const handleCopyShareCard = async () => {
    try {
      await navigator.clipboard.writeText(shareMessage);
      setCopiedShare(true);
      window.setTimeout(() => setCopiedShare(false), 2000);
    } catch {
      // Clipboard blocked in restricted frame
    }
  };

  const scrollToSlide = (index: number, smooth = true) => {
    if (galleryPhotos.length === 0) return;
    const bounded =
      ((index % galleryPhotos.length) + galleryPhotos.length) %
      galleryPhotos.length;
    setActiveImageIndex(bounded);
    const el = carouselRef.current;
    if (el && el.clientWidth > 0) {
      el.scrollTo({
        left: bounded * el.clientWidth,
        behavior: smooth ? 'smooth' : 'auto',
      });
    }
  };

  const handleCarouselScroll = () => {
    const el = carouselRef.current;
    if (!el || el.clientWidth <= 0 || galleryPhotos.length <= 1) return;
    const idx = Math.round(el.scrollLeft / el.clientWidth);
    const clamped = Math.max(0, Math.min(galleryPhotos.length - 1, idx));
    if (clamped !== activeImageIndex) {
      setActiveImageIndex(clamped);
    }
  };

  const handlePrevPhoto = () => {
    if (galleryPhotos.length <= 1) return;
    scrollToSlide(safeIdx - 1, true);
  };

  const handleNextPhoto = () => {
    if (galleryPhotos.length <= 1) return;
    scrollToSlide(safeIdx + 1, true);
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = () => {
    touchStartXRef.current = null;
  };

  const selectedAddOns = pairedProducts.filter((p) =>
    selectedPairingIds.includes(p.id)
  );
  const bundleTotal =
    activePricing.price + selectedAddOns.reduce((sum, p) => sum + p.price, 0);

  return (
    <div
      role="region"
      aria-label={product.title}
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {/* Top Sticky Native App Bar with Large 1-Tap Back Button */}
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-2.5 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>

        <p className="hidden sm:block text-sm font-bold text-pink-50 truncate min-w-0 flex-1 text-center px-2">
          {specs?.brandName || product.brand} · {product.primaryCategory}
        </p>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              onDismissCartBanner();
              onOpenCart();
            }}
            aria-label={`Open cart with ${totalCartItems} items`}
            className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-2.5 rounded-xl bg-[#FFE500] active:bg-[#FACC15] text-[#0F172A] text-xs font-extrabold inline-flex items-center gap-1.5 border border-amber-300 cursor-pointer touch-manipulation"
          >
            <ShoppingCart className="w-4 h-4 text-[#1D4ED8] stroke-[2.5]" />
            <span
              key={`modal-cart-badge-${cartPulseKey}`}
              className={`min-w-[22px] h-[22px] px-1 rounded-full text-xs font-black inline-flex items-center justify-center tabular-nums ring-2 ring-white ${
                totalCartItems > 0
                  ? 'bg-[#EF4444] text-[#FFE500]'
                  : 'bg-[#1D4ED8] text-[#FFE500]'
              } ${cartPulseKey > 0 ? 'animate-cart-bounce' : ''}`}
            >
              {totalCartItems}
            </span>
          </button>
          {storeSettings.featureFlags.wishlistEnabled && (
            <button
              type="button"
              onClick={() => onToggleWishlist(product.id)}
              aria-label={
                isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'
              }
              className="pointer-events-auto relative z-30 min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl bg-white/15 active:bg-white/25 text-white flex items-center justify-center cursor-pointer touch-manipulation"
            >
              <Heart
                className={`w-5 h-5 ${
                  isWishlisted
                    ? 'fill-[#FFE500] text-[#FFE500]'
                    : 'text-white'
                }`}
              />
            </button>
          )}
        </div>
      </div>

        {/* Bright Green Top Notification Bar inside Product Detail Modal */}
        {showCartAddedBanner && totalCartItems > 0 && (
          <div
            key={`modal-cart-banner-${cartPulseKey}`}
            role="status"
            aria-live="polite"
            className="animate-cart-banner bg-gradient-to-r from-emerald-600 via-green-600 to-emerald-600 text-white px-4 sm:px-6 py-2 flex items-center justify-between gap-2 shrink-0 border-b border-emerald-300/60 shadow-sm"
          >
            <div className="flex items-center gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-[#FFE500] shrink-0" />
              <p className="text-xs sm:text-sm font-extrabold truncate">
                ✓ Added to Cart! Total Items:{' '}
                <span className="inline-flex items-center justify-center min-w-[20px] h-5 px-1.5 rounded-full bg-[#FFE500] text-[#0F172A] font-black text-xs tabular-nums ml-0.5">
                  {totalCartItems}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onDismissCartBanner();
                  onOpenCart();
                }}
                className="h-7 px-3 rounded-lg bg-[#FFE500] hover:bg-[#FACC15] text-[#0F172A] text-xs font-black inline-flex items-center gap-1 shadow-xs whitespace-nowrap"
              >
                <span>Go to Cart</span>
                <ArrowRight className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
              <button
                type="button"
                onClick={onDismissCartBanner}
                aria-label="Dismiss notification"
                className="w-7 h-7 rounded-md hover:bg-white/15 text-white/90 inline-flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

      {/* Full-Screen Scrollable Product Body */}
      <div
        ref={scrollBodyRef}
        className="flex-1 w-full max-w-5xl mx-auto px-2.5 sm:px-6 pt-3 pb-28 box-border overflow-x-hidden"
      >
        <div className="bg-white text-slate-900 rounded-2xl p-3.5 sm:p-6 shadow-md border border-white/25">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 sm:gap-6 items-start w-full min-w-0">
            {/* Left: Color-Wise Swipeable Multi-Angle Gallery + Optional Video Player */}
            <div className="md:col-span-5 space-y-3 min-w-0 w-full">
              {hasVideo && (
                <div className="flex items-center gap-1.5 p-1 rounded-lg bg-[#F7F3EE] border border-[#E7DFD6]">
                  <button
                    type="button"
                    onClick={() => setMediaTab('photos')}
                    className={`flex-1 h-8 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                      mediaTab === 'photos'
                        ? 'bg-[#3E2723] text-[#FFFDF9]'
                        : 'text-[#5D4037]'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Photos ({galleryPhotos.length})</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMediaTab('video')}
                    className={`flex-1 h-8 rounded-md text-xs font-bold inline-flex items-center justify-center gap-1.5 ${
                      mediaTab === 'video'
                        ? 'bg-[#3E2723] text-[#FACC15]'
                        : 'text-[#5D4037]'
                    }`}
                  >
                    <PlayCircle className="w-3.5 h-3.5" />
                    <span>
                      {videoChapters.length > 1
                        ? `Videos (${videoChapters.length})`
                        : 'Watch Video'}
                    </span>
                  </button>
                </div>
              )}

              {mediaTab === 'video' && hasVideo && activeVideoChapter ? (
                <div className="space-y-2.5">
                  <div className="aspect-[4/3] w-full rounded-xl overflow-hidden bg-black border border-[#E7DFD6]">
                    {ytEmbedUrl ? (
                      <iframe
                        key={activeVideoChapter.id}
                        src={ytEmbedUrl}
                        title={`${product.title} — ${activeVideoChapter.title}`}
                        loading="lazy"
                        className="w-full h-full"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                      />
                    ) : (
                      <video
                        key={activeVideoChapter.id}
                        src={activeVideoChapter.url}
                        poster={activeVideoChapter.posterUrl}
                        preload="none"
                        playsInline
                        controls
                        className="w-full h-full object-contain"
                      />
                    )}
                  </div>

                  {videoChapters.length > 1 && (
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {videoChapters.map((chapter, idx) => {
                        const isSelected = idx === safeActiveVideoIdx;
                        return (
                          <button
                            key={chapter.id}
                            type="button"
                            onClick={() => setActiveVideoIdx(idx)}
                            className={`shrink-0 w-28 rounded-lg border overflow-hidden text-left transition-colors cursor-pointer ${
                              isSelected
                                ? 'border-[#D81B60] ring-2 ring-[#D81B60]/25 bg-pink-50/50'
                                : 'border-[#E7DFD6] bg-white hover:border-[#8D6E63]'
                            }`}
                          >
                            <div className="relative h-14 bg-slate-900 flex items-center justify-center">
                              {chapter.posterUrl ? (
                                <img
                                  src={chapter.posterUrl}
                                  alt={chapter.title}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover"
                                />
                              ) : (
                                <PlayCircle className="w-5 h-5 text-[#FFE500]" />
                              )}
                              {chapter.durationSec ? (
                                <span className="absolute bottom-1 right-1 px-1 rounded bg-black/80 text-white text-[9px] font-bold">
                                  {formatVideoDuration(chapter.durationSec)}
                                </span>
                              ) : null}
                            </div>
                            <div className="px-1.5 py-1">
                              <p className="text-[10px] font-extrabold text-[#231713] truncate">
                                Part {idx + 1}
                              </p>
                              <p className="text-[9px] font-semibold text-[#5D4037] truncate">
                                {chapter.colorVariantName || chapter.title}
                              </p>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="relative w-full rounded-xl overflow-hidden bg-[#F5EFE8] border border-[#E7DFD6]">
                    {galleryPhotos.length > 0 ? (
                      <div
                        ref={carouselRef}
                        onScroll={handleCarouselScroll}
                        onTouchStart={handleTouchStart}
                        onTouchEnd={handleTouchEnd}
                        className="flex w-full overflow-x-auto snap-x snap-mandatory scroll-smooth no-scrollbar touch-pan-x"
                        aria-label={`${product.title} photo carousel`}
                      >
                        {galleryPhotos.map((ph, idx) => {
                          const isBroken = !ph.url || failedUrls[ph.url];
                          return (
                            <div
                              key={ph.id}
                              className="w-full shrink-0 snap-center snap-always h-72 sm:h-80 md:h-[340px] flex items-center justify-center bg-[#F5EFE8]"
                            >
                              {!isBroken ? (
                                <img
                                  src={ph.url}
                                  alt={`${product.title} — ${ph.label} ${idx + 1}`}
                                  referrerPolicy="no-referrer"
                                  loading={idx === 0 ? 'eager' : 'lazy'}
                                  decoding="async"
                                  onError={() =>
                                    setFailedUrls((prev) => ({
                                      ...prev,
                                      [ph.url]: true,
                                    }))
                                  }
                                  className="w-full h-full object-contain select-none"
                                  draggable={false}
                                />
                              ) : (
                                <ProductVisual
                                  product={product}
                                  activeColorHex={
                                    activeColorOption?.hex || product.accentColor
                                  }
                                  className="w-full h-full"
                                />
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      <div className="w-full h-72 sm:h-80 flex items-center justify-center">
                        <ProductVisual
                          product={product}
                          activeColorHex={
                            activeColorOption?.hex || product.accentColor
                          }
                          className="w-full h-full"
                        />
                      </div>
                    )}

                    {activePhoto && (
                      <span className="pointer-events-none absolute top-2.5 left-2.5 px-2.5 py-1 rounded-md bg-[#231713]/75 text-[#FFFDF9] text-[11px] font-semibold">
                        {activePhoto.label} ({safeIdx + 1}/{galleryPhotos.length})
                      </span>
                    )}

                    {galleryPhotos.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={handlePrevPhoto}
                          aria-label="Previous angle photo"
                          className="pointer-events-auto relative z-20 !absolute left-2 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-white/90 hover:bg-white shadow border border-slate-200 text-slate-900 flex items-center justify-center cursor-pointer touch-manipulation"
                        >
                          <ChevronLeft className="w-5 h-5" />
                        </button>
                        <button
                          type="button"
                          onClick={handleNextPhoto}
                          aria-label="Next angle photo"
                          className="pointer-events-auto relative z-20 !absolute right-2 top-1/2 -translate-y-1/2 min-w-[40px] min-h-[40px] w-10 h-10 rounded-full bg-white/90 hover:bg-white shadow border border-slate-200 text-slate-900 flex items-center justify-center cursor-pointer touch-manipulation"
                        >
                          <ChevronRight className="w-5 h-5" />
                        </button>
                      </>
                    )}
                  </div>

                  {/* Amazon-Style Pagination Dots (• • • • •) */}
                  {galleryPhotos.length > 1 && (
                    <div
                      className="flex items-center justify-center gap-1.5 py-1"
                      role="tablist"
                      aria-label="Product photo pagination"
                    >
                      {galleryPhotos.map((ph, idx) => {
                        const isActive = idx === safeIdx;
                        return (
                          <button
                            key={`dot-${ph.id}`}
                            type="button"
                            role="tab"
                            aria-selected={isActive}
                            aria-label={`Photo ${idx + 1} of ${galleryPhotos.length}`}
                            onClick={() => scrollToSlide(idx, true)}
                            className={`h-2 rounded-full transition-all cursor-pointer touch-manipulation ${
                              isActive
                                ? 'w-5 bg-[#D81B60]'
                                : 'w-2 bg-slate-300 hover:bg-slate-400'
                            }`}
                          />
                        );
                      })}
                    </div>
                  )}

                  {galleryPhotos.length > 1 && (
                    <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                      {galleryPhotos.map((ph, idx) => (
                        <button
                          key={ph.id}
                          type="button"
                          onClick={() => scrollToSlide(idx, true)}
                          aria-label={`View ${ph.label}`}
                          className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 transition-colors cursor-pointer ${
                            idx === safeIdx
                              ? 'border-[#D81B60] ring-1 ring-[#D81B60]/30'
                              : 'border-[#E7DFD6] opacity-75 hover:opacity-100'
                          }`}
                        >
                          {!failedUrls[ph.url] ? (
                            <img
                              src={ph.url}
                              alt={ph.label}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                              loading="lazy"
                              decoding="async"
                              onError={() =>
                                setFailedUrls((prev) => ({
                                  ...prev,
                                  [ph.url]: true,
                                }))
                              }
                            />
                          ) : (
                            <ProductVisual
                              product={product}
                              activeColorHex={
                                activeColorOption?.hex || product.accentColor
                              }
                              className="w-full h-full"
                            />
                          )}
                          <span className="absolute inset-x-0 bottom-0 bg-[#231713]/70 text-white text-[9px] font-semibold text-center truncate px-0.5">
                            {ph.label}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}

              {/* Feature 28: Direct WhatsApp Product Share Card */}
              {storeSettings.featureFlags.whatsappShareCard && (
                <div className="p-3 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] flex flex-wrap items-center justify-between gap-2 w-full">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-[#231713]">
                      Share this product
                    </p>
                    <p className="text-[11px] text-[#795548] truncate">
                      Sends photo link, ₹ price &amp; store link
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <a
                      href={whatsappShareHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[38px] h-9 px-3 rounded-lg bg-[#15803D] hover:bg-[#166534] text-white text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <Share2 className="w-3.5 h-3.5 shrink-0" />
                      <span>Share on WhatsApp</span>
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyShareCard}
                      title="Copy share message"
                      className="min-h-[38px] h-9 px-2.5 rounded-lg border border-[#D6C9BC] bg-[#FFFDF9] text-[#3E2723] text-xs font-bold inline-flex items-center gap-1 whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>{copiedShare ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Right: Contiguous Purchase Module */}
            <div className="md:col-span-7 flex flex-col min-w-0 w-full">
              <div className="flex items-center justify-between gap-2 text-xs text-[#795548] mb-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-semibold uppercase tracking-wide">
                    {specs?.brandName || product.brand}
                  </span>
                  {storeSettings.featureFlags.productBadges &&
                    product.isBestseller && (
                      <span className="px-2 py-0.5 rounded bg-[#3E2723] text-[#FACC15] text-[10px] font-bold uppercase">
                        Bestseller
                      </span>
                    )}
                  {storeSettings.featureFlags.productBadges &&
                    product.isHotDeal && (
                      <span className="px-2 py-0.5 rounded bg-amber-600 text-white text-[10px] font-bold uppercase inline-flex items-center gap-0.5">
                        <Flame className="w-2.5 h-2.5 fill-current" />
                        Hot Deal
                      </span>
                    )}
                </div>
                <span
                  className={`font-bold shrink-0 ${
                    canPurchaseSelected ? 'text-[#15803D]' : 'text-red-700'
                  }`}
                >
                  {canPurchaseSelected
                    ? showLowStock
                      ? `Only ${selectedSizeStock} Left!`
                      : 'In Stock'
                    : 'Out of Stock'}
                </span>
              </div>

              <h2 className="font-display font-bold text-lg sm:text-2xl text-[#231713] leading-snug">
                {product.title}
              </h2>
              {product.sellerShopName && (
                <p className="mt-1 text-xs sm:text-sm font-bold text-teal-800 inline-flex items-center gap-1.5 bg-teal-50 border border-teal-200 px-2.5 py-1 rounded-lg">
                  <span>🏪 Sold by: {product.sellerShopName}</span>
                  {product.sellerShopAddress && (
                    <span className="text-[11px] font-medium text-teal-700">
                      ({product.sellerShopAddress})
                    </span>
                  )}
                </p>
              )}

              {/* Ratings Row */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs sm:text-sm">
                <div className="inline-flex items-center gap-1 font-bold text-[#231713] tabular-nums">
                  <Star className="w-4 h-4 fill-[#FACC15] text-[#D97706]" />
                  <span>
                    {product.rating > 0 ? product.rating.toFixed(1) : 'New'}
                  </span>
                  {product.reviewCount > 0 && (
                    <span className="font-normal text-[#795548]">
                      ({product.reviewCount} ratings)
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-0.5">
                  <span className="text-xs text-[#795548] mr-1">
                    {userRating ? 'Your rating:' : 'Rate:'}
                  </span>
                  {[1, 2, 3, 4, 5].map((star) => {
                    const active = (hoverStars || userRating || 0) >= star;
                    return (
                      <button
                        key={star}
                        type="button"
                        onMouseEnter={() => setHoverStars(star)}
                        onMouseLeave={() => setHoverStars(0)}
                        onClick={() => onRateProduct(product.id, star)}
                        aria-label={`Rate ${star} stars`}
                        className="p-0.5"
                      >
                        <Star
                          className={`w-4 h-4 ${
                            active
                              ? 'fill-[#FACC15] text-[#D97706]'
                              : 'text-[#D6C9BC]'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Dynamic Color + Size Price Block */}
              <div className="mt-4 pb-4 border-b border-[#E7DFD6] flex items-baseline gap-2.5 flex-wrap tabular-nums">
                <span className="font-display font-extrabold text-2xl sm:text-3xl text-[#231713]">
                  {formatINR(activePricing.price)}
                </span>
                {activePricing.mrp > activePricing.price && (
                  <>
                    <span className="text-sm sm:text-base text-[#8D6E63] line-through">
                      {formatINR(activePricing.mrp)}
                    </span>
                    <span className="text-sm font-bold text-[#15803D]">
                      {activePricing.discountPercent}% OFF (Save{' '}
                      {formatINR(activePricing.savings)})
                    </span>
                  </>
                )}
              </div>

              {/* Visual Color Variant Cards (Thumbnail, Name, Price/MRP, Active Border) */}
              {product.colors.length > 0 && (
                <div className="mt-4">
                  <p className="text-xs sm:text-sm font-semibold text-[#5D4037] mb-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                    <span>Color:</span>
                    <span className="font-extrabold text-[#231713]">
                      {selectedColorName}
                    </span>
                    {activeColorOption?.inStock === false && (
                      <span className="text-red-600 font-bold">(Out of Stock)</span>
                    )}
                    {galleryPhotos.length > 1 && (
                      <span className="text-[11px] font-bold text-[#D81B60]">
                        · {galleryPhotos.length} Photos
                      </span>
                    )}
                    {selectedSizeStock !== null && (
                      <span
                        className={`text-[11px] font-bold ${
                          selectedSizeStock > 0
                            ? 'text-[#15803D]'
                            : 'text-red-600'
                        }`}
                      >
                        {selectedSizeStock > 0
                          ? `· In Stock (${selectedSizeStock})`
                          : '· Out of Stock'}
                      </span>
                    )}
                  </p>
                  <div className="flex gap-2.5 overflow-x-auto no-scrollbar pb-1.5 pt-0.5 px-0.5">
                    {product.colors.map((color) => {
                      const isSelected = selectedColorName === color.name;
                      const isOut = color.inStock === false;
                      const thumbUrl =
                        color.photos?.[0]?.url || color.image || product.image;
                      const hasValidThumb =
                        Boolean(thumbUrl) && !failedUrls[thumbUrl!];
                      const colorPhotoCount =
                        color.photos?.length || (color.image ? 1 : 0);
                      const cardPricing = resolveVariantPricing(
                        product,
                        color.name,
                        selectedSize
                      );
                      return (
                        <button
                          key={color.id || color.name}
                          type="button"
                          onClick={() => {
                            setSelectedColorName(color.name);
                            setActiveImageIndex(0);
                            setMediaTab('photos');
                            if (carouselRef.current) {
                              carouselRef.current.scrollTo({
                                left: 0,
                                behavior: 'auto',
                              });
                            }
                          }}
                          className={`shrink-0 w-[108px] sm:w-[116px] rounded-xl overflow-hidden text-left transition-all cursor-pointer touch-manipulation bg-white ${
                            isSelected
                              ? 'border-2 border-[#D81B60] ring-2 ring-[#D81B60]/20 shadow-sm'
                              : 'border border-slate-200 hover:border-[#D81B60]/60'
                          } ${isOut ? 'opacity-65' : ''}`}
                        >
                          <div className="relative h-16 sm:h-[72px] w-full bg-[#F5EFE8] border-b border-slate-100 overflow-hidden">
                            {hasValidThumb ? (
                              <img
                                src={thumbUrl}
                                alt={color.name}
                                referrerPolicy="no-referrer"
                                loading="lazy"
                                decoding="async"
                                onError={() =>
                                  thumbUrl &&
                                  setFailedUrls((prev) => ({
                                    ...prev,
                                    [thumbUrl]: true,
                                  }))
                                }
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <ProductVisual
                                product={product}
                                activeColorHex={
                                  color.hex || product.accentColor
                                }
                                className="w-full h-full"
                              />
                            )}
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-white shadow-xs absolute top-1.5 left-1.5"
                              style={getColorSwatchStyle(color)}
                              aria-hidden="true"
                            />
                            {colorPhotoCount > 1 && (
                              <span className="px-1 py-0.5 rounded bg-black/70 text-white text-[9px] font-bold absolute bottom-1 right-1 leading-none">
                                {colorPhotoCount} pics
                              </span>
                            )}
                            {isOut && (
                              <span className="inset-x-0 bottom-0 bg-red-600/90 text-white text-[9px] font-bold text-center py-0.5 absolute">
                                Out of Stock
                              </span>
                            )}
                          </div>
                          <div
                            className={`p-1.5 space-y-0.5 ${
                              isSelected ? 'bg-pink-50/70' : 'bg-white'
                            }`}
                          >
                            <p
                              className={`text-[11px] font-bold text-slate-900 truncate ${
                                isOut ? 'line-through text-slate-500' : ''
                              }`}
                            >
                              {color.name}
                            </p>
                            <div className="flex items-baseline gap-1 flex-wrap tabular-nums">
                              <span className="text-[11px] font-extrabold text-[#231713]">
                                {formatINR(cardPricing.price)}
                              </span>
                              {cardPricing.mrp > cardPricing.price && (
                                <span className="text-[9px] text-slate-400 line-through">
                                  {formatINR(cardPricing.mrp)}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Size Selector Pills (with strikethrough styling for out-of-stock sizes) */}
              <div className="mt-4">
                <div className="flex items-center justify-between gap-2 mb-2">
                  <p className="text-xs sm:text-sm font-semibold text-[#5D4037]">
                    Select Size:{' '}
                    <span className="font-extrabold text-[#231713]">
                      {selectedSize}
                    </span>
                  </p>
                  <div className="flex items-center gap-3">
                    {showLowStock && (
                      <span className="text-xs font-bold text-amber-700">
                        Hurry — Only {selectedSizeStock} left!
                      </span>
                    )}
                    {storeSettings.featureFlags.sizeGuidePopup &&
                      ((storeSettings.sizeGuideRows?.length || 0) > 0 ||
                        availableSizes.length > 0) && (
                        <button
                          type="button"
                          onClick={() => setIsSizeGuideOpen(true)}
                          className="text-xs font-bold text-[#D81B60] hover:text-[#AD1457] underline inline-flex items-center gap-1 cursor-pointer"
                        >
                          <Ruler className="w-3.5 h-3.5" />
                          <span>Size Guide</span>
                        </button>
                      )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {availableSizes.map((size) => {
                    const qty = getSizeStock(size);
                    const isSizeOut = qty !== null && qty <= 0;
                    const isLow =
                      storeSettings.featureFlags.lowStockWarning &&
                      qty !== null &&
                      qty > 0 &&
                      qty <= storeSettings.lowStockThreshold;
                    const sizePricing = resolveVariantPricing(
                      product,
                      selectedColorName,
                      size
                    );
                    const isSelected = selectedSize === size;
                    return (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setSelectedSize(size)}
                        aria-disabled={isSizeOut}
                        className={`min-w-[54px] min-h-[40px] px-4 py-1.5 rounded-full text-xs sm:text-sm font-bold border transition-all whitespace-nowrap flex flex-col items-center justify-center leading-tight cursor-pointer touch-manipulation ${
                          isSelected
                            ? isSizeOut
                              ? 'bg-slate-700 text-white border-slate-700 line-through decoration-2 decoration-red-300'
                              : 'bg-[#D81B60] text-white border-[#D81B60] shadow-xs ring-2 ring-[#D81B60]/20'
                            : isSizeOut
                              ? 'bg-slate-100 text-slate-400 border-slate-200 border-dashed line-through decoration-2 decoration-red-400/75'
                              : 'bg-white text-slate-900 border-slate-300 hover:border-[#D81B60]'
                        }`}
                      >
                        <span>{size}</span>
                        {hasPerSizePricing && (
                          <span
                            className={`text-[10px] font-bold tabular-nums no-underline ${
                              isSelected
                                ? 'text-[#FFE500]'
                                : isSizeOut
                                  ? 'text-slate-400'
                                  : 'text-[#15803D]'
                            }`}
                          >
                            {formatINR(sizePricing.price)}
                          </span>
                        )}
                        {isLow && !isSizeOut && (
                          <span
                            className={`text-[9px] font-bold ${
                              isSelected ? 'text-[#FFE500]' : 'text-amber-700'
                            }`}
                          >
                            {qty} left
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Feature 33: Pincode Delivery Checker on Product Page */}
              {storeSettings.featureFlags.pincodeChecker && (
                <div className="mt-4 p-3 rounded-xl bg-[#FAF6F1] border border-[#E7DFD6] space-y-2">
                  <p className="text-xs font-bold text-[#3E2723] flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-[#5D4037]" />
                    <span>Check Delivery Availability</span>
                  </p>
                  <div className="flex gap-2 w-full min-w-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={pinCheckInput}
                      onChange={(e) => {
                        setPinCheckInput(
                          e.target.value.replace(/\D/g, '').slice(0, 6)
                        );
                        setPinCheckResult(null);
                      }}
                      placeholder="Enter 6-digit pincode"
                      className="min-w-0 flex-1 h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const clean = pinCheckInput.replace(/\D/g, '');
                        if (clean.length !== 6) {
                          setPinCheckResult({
                            ok: false,
                            text: 'Please enter a valid 6-digit pincode.',
                          });
                          return;
                        }
                        const evalResult = evaluateCheckoutPincode(
                          clean,
                          storeSettings
                        );
                        if (!evalResult) {
                          setPinCheckResult({
                            ok: false,
                            text: 'Please enter a valid 6-digit pincode.',
                          });
                          return;
                        }
                        setPinCheckResult({
                          ok: evalResult.serviceable,
                          text: evalResult.serviceable
                            ? `${evalResult.message}${
                                evalResult.codAllowed
                                  ? ' · COD Available'
                                  : ' · Online Payment Only'
                              }`
                            : evalResult.message,
                        });
                      }}
                      className="h-9 px-3.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold"
                    >
                      Check
                    </button>
                  </div>
                  {pinCheckResult && (
                    <p
                      className={`text-xs font-semibold ${
                        pinCheckResult.ok ? 'text-[#15803D]' : 'text-red-700'
                      }`}
                    >
                      {pinCheckResult.text}
                    </p>
                  )}
                </div>
              )}

              {/* Optional External Affiliate / Partner Link (never disrupts local Kasganj checkout) */}
              {isSafeAffiliateUrl(product.affiliateUrl) && (
                <a
                  href={product.affiliateUrl}
                  target="_blank"
                  rel="noopener noreferrer sponsored"
                  className="mt-4 w-full min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <ExternalLink className="w-4 h-4 text-[#FFE500] shrink-0" />
                  <span>{product.affiliateLabel?.trim() || 'Buy on Partner Store'}</span>
                </a>
              )}

              {/* Store Assurances & Custom Replacement / No-Replacement Policy (Feature 44) */}
              {(() => {
                const effectivePolicy = getEffectiveProductReplacement(
                  product,
                  storeSettings
                );
                return (
                  <div className="mt-5 p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2 text-xs sm:text-sm text-[#3E2723]">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {effectivePolicy.enabled ? (
                        <RefreshCw className="w-4 h-4 text-[#15803D] shrink-0" />
                      ) : (
                        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                      )}
                      <span>
                        <strong className="font-semibold">Policy:</strong>{' '}
                        <span
                          className={`inline-block px-2 py-0.5 rounded font-bold text-xs ${
                            effectivePolicy.enabled
                              ? 'bg-emerald-100 text-[#15803D]'
                              : 'bg-amber-100 text-amber-900'
                          }`}
                        >
                          {effectivePolicy.label}
                        </span>
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <Truck className="w-4 h-4 text-[#5D4037] shrink-0" />
                      <span>
                        {storeSettings.allDeliveryFree ||
                        storeSettings.deliveryFee <= 0 ? (
                          <strong className="font-semibold text-[#15803D]">
                            FREE Delivery (₹0) across entire store
                          </strong>
                        ) : (
                          <>
                            Free Delivery above{' '}
                            <strong className="font-semibold">
                              {formatINR(storeSettings.freeDeliveryThreshold)}
                            </strong>{' '}
                            ({formatINR(storeSettings.deliveryFee)} below)
                          </>
                        )}{' '}
                        · Est. {product.deliveryDays}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-[#15803D] shrink-0" />
                      <span>
                        {[
                          storeSettings.codEnabled
                            ? 'सामान देखकर पैसा दें (Cash on Delivery)'
                            : '',
                          storeSettings.upiEnabled
                            ? 'UPI / QR पेमेंट'
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' व ') || 'Direct Store Order'}{' '}
                        उपलब्ध · रिटर्न मंज़ूर होने पर 0–3 दिन में रिफंड
                      </span>
                    </div>

                    <TrustAssuranceStrip
                      variant="compact"
                      codEnabled={storeSettings.codEnabled}
                      upiEnabled={storeSettings.upiEnabled}
                      className="mt-2"
                    />
                  </div>
                );
              })()}

              {/* Specifications Table (Feature 7) */}
              {storeSettings.featureFlags.specificationsTable &&
                specRows.length > 0 && (
                  <div className="mt-4">
                    <h3 className="text-xs font-bold uppercase tracking-wide text-[#795548] mb-2">
                      Specifications
                    </h3>
                    <div className="rounded-xl border border-[#E7DFD6] overflow-hidden divide-y divide-[#E7DFD6] text-xs sm:text-sm">
                      {specRows.map((row) => (
                        <div
                          key={row.label}
                          className="grid grid-cols-12 bg-[#FFFDF9]"
                        >
                          <div className="col-span-5 sm:col-span-4 px-3 py-2 bg-[#F7F3EE] font-semibold text-[#5D4037]">
                            {row.label}
                          </div>
                          <div className="col-span-7 sm:col-span-8 px-3 py-2 text-[#231713]">
                            {row.value}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

              {/* Description & Highlights */}
              {product.description && (
                <div className="mt-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-[#795548] mb-1.5">
                    Product Details
                  </h3>
                  <p className="text-sm text-[#3E2723] leading-relaxed">
                    {product.description}
                  </p>
                </div>
              )}

              {product.highlights.length > 0 && (
                <ul className="mt-3 space-y-1.5">
                  {product.highlights.map((item) => (
                    <li
                      key={item}
                      className="flex items-start gap-2 text-xs sm:text-sm text-[#4E342E]"
                    >
                      <Check className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Feature 23: Frequently Bought Together */}
          {pairedProducts.length > 0 && (
            <div className="mt-6 pt-5 border-t border-[#E7DFD6]">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <h3 className="font-display font-bold text-sm sm:text-base text-[#231713] flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-[#5D4037]" />
                  <span>Frequently Bought Together</span>
                </h3>
                <span className="text-xs font-bold text-[#5D4037] tabular-nums">
                  Bundle Total: {formatINR(bundleTotal)}
                </span>
              </div>

              <div className="space-y-2.5">
                {pairedProducts.map((addon) => {
                  const checked = selectedPairingIds.includes(addon.id);
                  const thumb =
                    addon.colors?.[0]?.photos?.[0]?.url ||
                    addon.colors?.[0]?.image ||
                    addon.image ||
                    addon.images?.[0];
                  return (
                    <label
                      key={addon.id}
                      className={`p-2.5 rounded-xl border flex items-center gap-3 cursor-pointer transition-colors ${
                        checked
                          ? 'bg-[#F7F3EE] border-[#3E2723]'
                          : 'bg-[#FFFDF9] border-[#E7DFD6]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() =>
                          setSelectedPairingIds((prev) =>
                            prev.includes(addon.id)
                              ? prev.filter((id) => id !== addon.id)
                              : [...prev, addon.id]
                          )
                        }
                        className="w-4 h-4 accent-[#3E2723] shrink-0"
                      />
                      <div className="w-12 h-12 rounded-lg overflow-hidden bg-[#F5EFE8] border border-[#E7DFD6] shrink-0">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={addon.title}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <ProductVisual product={addon} className="w-full h-full" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs sm:text-sm font-semibold text-[#231713] truncate">
                          {addon.title}
                        </p>
                        <p className="text-xs font-bold text-[#15803D] tabular-nums">
                          + {formatINR(addon.price)}{' '}
                          {addon.mrp > addon.price && (
                            <span className="text-[#8D6E63] line-through font-normal ml-1">
                              {formatINR(addon.mrp)}
                            </span>
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.preventDefault();
                          onSelectProduct(addon);
                        }}
                        className="text-xs font-bold text-[#5D4037] underline shrink-0"
                      >
                        View
                      </button>
                    </label>
                  );
                })}

                <button
                  type="button"
                  disabled={!canPurchaseSelected || selectedAddOns.length === 0}
                  onClick={() => {
                    onAddBundleToCart([
                      {
                        product,
                        size: selectedSize,
                        color: selectedColorName,
                      },
                      ...selectedAddOns.map((a) => ({
                        product: a,
                        size: a.sizes[0] || 'Free Size',
                        color: a.colors[0]?.name || 'Standard',
                      })),
                    ]);
                  }}
                  className="h-10 px-4 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] disabled:opacity-45 text-[#231713] text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>
                    Add {1 + selectedAddOns.length} Selected Together (
                    {formatINR(bundleTotal)})
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Feature 22: Similar Products Section */}
          {similarProducts.length > 0 && (
            <div className="mt-6 pt-5 border-t border-[#E7DFD6]">
              <h3 className="font-display font-bold text-sm sm:text-base text-[#231713] mb-3">
                Similar Products You May Like
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {similarProducts.map((sim) => {
                  const thumb =
                    sim.colors?.[0]?.photos?.[0]?.url ||
                    sim.colors?.[0]?.image ||
                    sim.image ||
                    sim.images?.[0];
                  return (
                    <button
                      key={sim.id}
                      type="button"
                      onClick={() => onSelectProduct(sim)}
                      className="rounded-xl border border-[#E7DFD6] bg-[#FAF6F1] hover:border-[#3E2723] overflow-hidden text-left transition-colors"
                    >
                      <div className="aspect-[4/3] w-full bg-[#F5EFE8] overflow-hidden">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={sim.title}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <ProductVisual product={sim} className="w-full h-full" />
                        )}
                      </div>
                      <div className="p-2.5">
                        <p className="text-xs font-semibold text-[#231713] line-clamp-1">
                          {sim.title}
                        </p>
                        <div className="flex items-baseline gap-1.5 mt-0.5 tabular-nums">
                          <span className="text-xs font-bold text-[#231713]">
                            {formatINR(sim.price)}
                          </span>
                          {sim.discountPercent > 0 && (
                            <span className="text-[10px] font-bold text-[#15803D]">
                              {sim.discountPercent}% OFF
                            </span>
                          )}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live 5-Star Rating Summary & Horizontal Bar Graph (5★ down to 1★) */}
          {(() => {
            const approvedProductReviews = reviews.filter(
              (r) => r.productId === product.id && r.approved
            );
            const buckets: Record<1 | 2 | 3 | 4 | 5, number> = {
              5: 0,
              4: 0,
              3: 0,
              2: 0,
              1: 0,
            };

            const storedCounts = ratingSummary?.starCounts;
            let countedFromStored = 0;
            if (storedCounts) {
              ([5, 4, 3, 2, 1] as const).forEach((star) => {
                const key = String(star) as '1' | '2' | '3' | '4' | '5';
                const val = Math.max(0, Math.round(Number(storedCounts[key]) || 0));
                buckets[star] = val;
                countedFromStored += val;
              });
            } else if (approvedProductReviews.length > 0) {
              approvedProductReviews.forEach((rev) => {
                const s = Math.max(1, Math.min(5, Math.round(rev.rating))) as
                  | 1
                  | 2
                  | 3
                  | 4
                  | 5;
                buckets[s] += 1;
                countedFromStored += 1;
              });
            }

            const totalRatings = Math.max(
              countedFromStored,
              ratingSummary?.count || 0,
              product.reviewCount || 0
            );
            const liveAverage =
              ratingSummary && ratingSummary.count > 0
                ? Number((ratingSummary.sum / ratingSummary.count).toFixed(1))
                : product.rating > 0
                  ? Number(product.rating.toFixed(1))
                  : 0;

            // Distribute any legacy count (prior to starCounts tracking) smoothly around the average
            const remainder = Math.max(0, totalRatings - countedFromStored);
            if (remainder > 0) {
              const avg = liveAverage > 0 ? liveAverage : 4.5;
              const weights: Record<1 | 2 | 3 | 4 | 5, number> =
                avg >= 4.5
                  ? { 5: 0.68, 4: 0.21, 3: 0.07, 2: 0.025, 1: 0.015 }
                  : avg >= 4.0
                    ? { 5: 0.52, 4: 0.28, 3: 0.12, 2: 0.05, 1: 0.03 }
                    : avg >= 3.3
                      ? { 5: 0.3, 4: 0.32, 3: 0.22, 2: 0.1, 1: 0.06 }
                      : { 5: 0.15, 4: 0.2, 3: 0.25, 2: 0.22, 1: 0.18 };
              let assigned = 0;
              ([5, 4, 3, 2, 1] as const).forEach((star) => {
                if (star === 1) {
                  buckets[1] += Math.max(0, remainder - assigned);
                } else {
                  const add = Math.round(remainder * weights[star]);
                  const safeAdd = Math.min(add, Math.max(0, remainder - assigned));
                  buckets[star] += safeAdd;
                  assigned += safeAdd;
                }
              });
            }

            const barColors: Record<1 | 2 | 3 | 4 | 5, string> = {
              5: 'bg-emerald-600',
              4: 'bg-emerald-500',
              3: 'bg-amber-400',
              2: 'bg-orange-400',
              1: 'bg-rose-500',
            };

            return (
              <section
                aria-label="Customer Ratings and 5-Star Breakdown"
                className="mt-6 pt-5 border-t border-[#E7DFD6]"
              >
                <div className="rounded-2xl bg-[#FFFDF9] border border-[#E7DFD6] p-4 sm:p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="font-display font-extrabold text-sm sm:text-base text-[#231713] flex items-center gap-1.5">
                      <Star className="w-4 h-4 fill-amber-400 text-amber-500" />
                      <span>ग्राहक रेटिंग (Ratings &amp; Reviews)</span>
                    </h3>
                    <span className="text-[11px] font-bold text-[#795548] tabular-nums">
                      {totalRatings.toLocaleString('en-IN')}{' '}
                      {totalRatings === 1 ? 'Rating' : 'Ratings'}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-[150px_1fr] gap-4 items-center">
                    {/* Left: Big Average Score */}
                    <div className="flex sm:flex-col items-center justify-between sm:justify-center gap-2 p-3 rounded-xl bg-pink-50/60 border border-[#D81B60]/15 text-center">
                      <div className="flex items-baseline gap-1">
                        <span className="font-display font-extrabold text-3xl sm:text-4xl text-[#231713] tabular-nums">
                          {liveAverage > 0 ? liveAverage.toFixed(1) : 'New'}
                        </span>
                        {liveAverage > 0 && (
                          <Star className="w-5 h-5 fill-amber-400 text-amber-500 shrink-0" />
                        )}
                      </div>
                      <div className="space-y-0.5 text-right sm:text-center">
                        <div className="flex items-center justify-end sm:justify-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              className={`w-3.5 h-3.5 ${
                                s <= Math.round(liveAverage)
                                  ? 'fill-amber-400 text-amber-500'
                                  : 'text-slate-300'
                              }`}
                            />
                          ))}
                        </div>
                        <p className="text-[11px] font-semibold text-[#5D4037] tabular-nums">
                          {totalRatings.toLocaleString('en-IN')} Verified{' '}
                          {totalRatings === 1 ? 'Rating' : 'Ratings'}
                        </p>
                      </div>
                    </div>

                    {/* Right: 5-Star to 1-Star Horizontal Bar Graph */}
                    <div className="space-y-2">
                      {([5, 4, 3, 2, 1] as const).map((star) => {
                        const countForStar = buckets[star];
                        const pct =
                          totalRatings > 0
                            ? Math.round((countForStar / totalRatings) * 100)
                            : 0;
                        return (
                          <div
                            key={star}
                            className="flex items-center gap-2.5 text-xs tabular-nums"
                          >
                            <span className="w-9 shrink-0 font-bold text-[#3E2723] inline-flex items-center gap-0.5">
                              <span>{star}</span>
                              <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                            </span>
                            <div className="flex-1 h-2.5 rounded-full bg-[#EFE7DE] overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${barColors[star]}`}
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="w-9 text-right text-[11px] font-bold text-[#5D4037] shrink-0">
                              {pct}%
                            </span>
                            <span className="w-10 text-right text-[11px] text-[#795548] shrink-0">
                              ({countForStar})
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Quick Interactive 1-5 Star Rate Row */}
                  <div className="pt-3 border-t border-[#EFE7DE] flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#3E2723]">
                      इस प्रोडक्ट को रेट करें (Rate this product):
                    </span>
                    <div className="flex items-center gap-1">
                      {[1, 2, 3, 4, 5].map((star) => {
                        const active = (userRating || 0) >= star;
                        return (
                          <button
                            key={star}
                            type="button"
                            onClick={() => onRateProduct(product.id, star)}
                            aria-label={`Rate ${star} stars`}
                            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-all cursor-pointer touch-manipulation ${
                              active
                                ? 'bg-amber-50 border-amber-400'
                                : 'bg-white border-[#E7DFD6] hover:border-amber-300'
                            }`}
                          >
                            <Star
                              className={`w-4 h-4 ${
                                active
                                  ? 'fill-amber-400 text-amber-500'
                                  : 'text-slate-300'
                              }`}
                            />
                          </button>
                        );
                      })}
                      {userRating ? (
                        <span className="ml-1.5 text-[11px] font-extrabold text-emerald-700">
                          Your rating: {userRating} ★
                        </span>
                      ) : null}
                    </div>
                  </div>
                </div>
              </section>
            );
          })()}

          {/* Feature 45: Star Ratings & Photo Reviews */}
          {storeSettings.featureFlags.photoReviews && (() => {
            const approvedReviews = reviews.filter(
              (r) => r.productId === product.id && r.approved
            );
            return (
              <div className="mt-5 pt-5 border-t border-[#E7DFD6] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm sm:text-base text-[#231713] flex items-center gap-1.5">
                    <MessageSquare className="w-4 h-4 text-[#5D4037]" />
                    <span>
                      Customer Photo Reviews ({approvedReviews.length})
                    </span>
                  </h3>
                </div>

                {/* Review Submission Form */}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!reviewName.trim() || !reviewComment.trim()) return;
                    const created: ProductReview = {
                      id: `rev-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                      productId: product.id,
                      productTitle: product.title,
                      customerName: reviewName.trim(),
                      rating: reviewStars,
                      comment: reviewComment.trim(),
                      photoUrl: reviewPhotoUrl || undefined,
                      approved: true,
                      createdAt: new Date().toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      }),
                      createdTimestamp: Date.now(),
                    };
                    onSubmitReview(created);
                    setReviewName('');
                    setReviewComment('');
                    setReviewStars(5);
                    setReviewPhotoUrl('');
                    setReviewPhotoBytes(null);
                    setReviewSubmittedNotice(true);
                    window.setTimeout(() => setReviewSubmittedNotice(false), 3000);
                  }}
                  className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2.5"
                >
                  <p className="text-xs font-bold text-[#3E2723]">
                    Write a Review &amp; Share Your Photo
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      required
                      value={reviewName}
                      onChange={(e) => setReviewName(e.target.value)}
                      placeholder="Your name *"
                      className="flex-1 min-w-[140px] h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                    />
                    <div className="flex items-center gap-1 bg-[#FFFDF9] px-2.5 h-9 rounded-lg border border-[#D6C9BC]">
                      {[1, 2, 3, 4, 5].map((s) => (
                        <button
                          key={s}
                          type="button"
                          onClick={() => setReviewStars(s)}
                          aria-label={`${s} stars`}
                          className="p-0.5"
                        >
                          <Star
                            className={`w-4 h-4 ${
                              s <= reviewStars
                                ? 'fill-[#FACC15] text-[#D97706]'
                                : 'text-[#D6C9BC]'
                            }`}
                          />
                        </button>
                      ))}
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    required
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share fabric quality, fit, or delivery experience..."
                    className="w-full p-2.5 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {reviewPhotoUrl ? (
                        <div className="inline-flex items-center gap-2 bg-[#FFFDF9] px-2 py-1 rounded-lg border border-[#D6C9BC]">
                          <img
                            src={reviewPhotoUrl}
                            alt="Review preview"
                            className="w-8 h-8 rounded object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="text-[11px] font-semibold text-[#15803D]">
                            {reviewPhotoBytes ? formatKB(reviewPhotoBytes) : 'Attached'}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setReviewPhotoUrl('');
                              setReviewPhotoBytes(null);
                            }}
                            aria-label="Remove review photo"
                            className="text-red-600 p-0.5"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <label className="h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] hover:border-[#3E2723] text-xs font-semibold text-[#3E2723] inline-flex items-center gap-1.5 cursor-pointer">
                          <Camera className="w-3.5 h-3.5" />
                          <span>
                            {uploadingReviewPhoto
                              ? 'Compressing...'
                              : 'Add Photo (<150KB)'}
                          </span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={async (e) => {
                              const f = e.target.files?.[0];
                              e.target.value = '';
                              if (!f) return;
                              setUploadingReviewPhoto(true);
                              try {
                                const res = await compressFileUnder150KB(f);
                                setReviewPhotoUrl(res.dataUrl);
                                setReviewPhotoBytes(res.bytes);
                              } finally {
                                setUploadingReviewPhoto(false);
                              }
                            }}
                          />
                        </label>
                      )}
                    </div>
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] text-[#FACC15] text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Submit Review</span>
                    </button>
                  </div>
                  {reviewSubmittedNotice && (
                    <p className="text-xs font-bold text-[#15803D]">
                      Thank you! Your review has been published.
                    </p>
                  )}
                </form>

                {/* Approved Reviews List */}
                {approvedReviews.length > 0 ? (
                  <div className="space-y-2.5">
                    {approvedReviews.map((rev) => (
                      <div
                        key={rev.id}
                        className="p-3 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#15803D] text-white text-[11px] font-bold tabular-nums">
                              {rev.rating}★
                            </span>
                            <span className="text-xs font-bold text-[#231713]">
                              {rev.customerName}
                            </span>
                          </div>
                          <span className="text-[11px] text-[#8D6E63]">
                            {rev.createdAt}
                          </span>
                        </div>
                        <p className="text-xs sm:text-sm text-[#3E2723]">
                          {rev.comment}
                        </p>
                        {rev.photoUrl && (
                          <img
                            src={rev.photoUrl}
                            alt={`Photo by ${rev.customerName}`}
                            className="w-20 h-20 rounded-lg object-cover border border-[#E7DFD6] mt-1"
                            loading="lazy"
                            decoding="async"
                          />
                        )}
                        {rev.adminReply && (
                          <div className="mt-1.5 p-2 rounded-lg bg-[#F7F3EE] border-l-2 border-[#3E2723] text-xs text-[#5D4037]">
                            <strong className="text-[#3E2723]">
                              {storeSettings.shopName || 'Pankaj Mega Mart'} Reply:{' '}
                            </strong>
                            {rev.adminReply}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#795548]">
                    Be the first to share a photo review for this item!
                  </p>
                )}
              </div>
            );
          })()}

          {/* Feature 46: Customer Q&A Section */}
          {storeSettings.featureFlags.customerQA && (() => {
            const visibleQuestions = questions.filter(
              (q) => q.productId === product.id && q.visible
            );
            return (
              <div className="mt-6 pt-5 border-t border-[#E7DFD6] space-y-4">
                <h3 className="font-display font-bold text-sm sm:text-base text-[#231713] flex items-center gap-1.5">
                  <HelpCircle className="w-4 h-4 text-[#5D4037]" />
                  <span>
                    Questions &amp; Answers ({visibleQuestions.length})
                  </span>
                </h3>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!qaQuestion.trim()) return;
                    const created: ProductQuestion = {
                      id: `qa-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
                      productId: product.id,
                      productTitle: product.title,
                      customerName: qaName.trim() || 'Shopper',
                      question: qaQuestion.trim(),
                      visible: true,
                      createdAt: new Date().toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      }),
                      createdTimestamp: Date.now(),
                    };
                    onSubmitQuestion(created);
                    setQaName('');
                    setQaQuestion('');
                    setQaSubmittedNotice(true);
                    window.setTimeout(() => setQaSubmittedNotice(false), 3000);
                  }}
                  className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2"
                >
                  <p className="text-xs font-bold text-[#3E2723]">
                    Have a question about size, fabric, or delivery?
                  </p>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={qaName}
                      onChange={(e) => setQaName(e.target.value)}
                      placeholder="Your name (optional)"
                      className="sm:w-40 h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                    />
                    <input
                      type="text"
                      required
                      value={qaQuestion}
                      onChange={(e) => setQaQuestion(e.target.value)}
                      placeholder="Ask your question..."
                      className="flex-1 h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs"
                    />
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] text-[#FFFDF9] text-xs font-bold shrink-0"
                    >
                      Ask
                    </button>
                  </div>
                  {qaSubmittedNotice && (
                    <p className="text-xs font-bold text-[#15803D]">
                      Question posted! Store owner will answer shortly.
                    </p>
                  )}
                </form>

                {visibleQuestions.length > 0 ? (
                  <div className="space-y-2.5">
                    {visibleQuestions.map((qa) => (
                      <div
                        key={qa.id}
                        className="p-3 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-1.5 text-xs sm:text-sm"
                      >
                        <p className="font-bold text-[#231713]">
                          Q: {qa.question}
                        </p>
                        {qa.answer ? (
                          <p className="text-[#3E2723]">
                            <strong className="text-[#15803D]">A:</strong>{' '}
                            {qa.answer}
                          </p>
                        ) : (
                          <p className="text-xs text-[#8D6E63] italic">
                            Awaiting answer from {storeSettings.shopName || 'Pankaj Mega Mart'}...
                          </p>
                        )}
                        <p className="text-[11px] text-[#8D6E63]">
                          Asked by {qa.customerName} · {qa.createdAt}
                        </p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-[#795548]">
                    No questions asked yet. Ask anything above!
                  </p>
                )}
              </div>
            );
          })()}
        </div>
        </div>

      {/* Fixed Bottom Purchase Bar (100% Unblocked, Always 1-Tap) */}
      {(() => {
        const chosenSizeForCart =
          selectedSize || product.sizes[0] || 'Free Size';
        const chosenColorForCart =
          selectedColorName || product.colors[0]?.name || 'Standard';
        const activeVariantKey = `${product.id}__${chosenSizeForCart}__${chosenColorForCart}`;
        const activeVariantQty = variantQtyMap[activeVariantKey] || 0;

        return (
          <div className="fixed bottom-0 inset-x-0 z-40 w-full max-w-full bg-[#C2185B] border-t border-white/20 px-3 sm:px-6 py-2.5 box-border shadow-[0_-4px_16px_rgba(0,0,0,0.16)]">
            <div className="w-full max-w-5xl mx-auto grid grid-cols-2 gap-2 sm:gap-3">
              {canPurchaseSelected && activeVariantQty > 0 ? (
                <div className="pointer-events-auto relative z-30 w-full min-w-0 min-h-[48px] h-12 rounded-xl bg-emerald-600 text-white flex items-center justify-between overflow-hidden border border-emerald-700">
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateVariantQty(
                        product,
                        chosenSizeForCart,
                        chosenColorForCart,
                        -1
                      )
                    }
                    aria-label="Decrease cart quantity"
                    className="pointer-events-auto relative z-30 w-10 sm:w-12 h-full bg-emerald-700 active:bg-emerald-900 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
                  >
                    <Minus className="w-4 h-4 stroke-[2.75]" />
                  </button>
                  <span className="flex-1 min-w-0 text-center text-xs sm:text-sm font-extrabold tracking-tight tabular-nums px-1 truncate select-none">
                    ✓ {activeVariantQty}
                  </span>
                  <button
                    type="button"
                    data-sound="cart-add"
                    onClick={() =>
                      onUpdateVariantQty(
                        product,
                        chosenSizeForCart,
                        chosenColorForCart,
                        1
                      )
                    }
                    aria-label="Increase cart quantity"
                    className="pointer-events-auto relative z-30 w-10 sm:w-12 h-full bg-emerald-700 active:bg-emerald-900 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
                  >
                    <Plus className="w-4 h-4 stroke-[2.75]" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  data-sound="cart-add"
                  disabled={!canPurchaseSelected}
                  onClick={() => {
                    onAddToCart(product, chosenSizeForCart, chosenColorForCart);
                  }}
                  className="pointer-events-auto relative z-30 w-full min-w-0 min-h-[48px] h-12 px-3 rounded-xl bg-white active:bg-pink-50 disabled:opacity-45 text-[#D81B60] font-extrabold text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs cursor-pointer touch-manipulation"
                >
                  <ShoppingCart className="w-4 h-4 shrink-0" />
                  <span className="truncate">
                    {canPurchaseSelected ? 'Add to Cart' : 'Out of Stock'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={!canPurchaseSelected}
                onClick={() =>
                  onBuyNow(product, chosenSizeForCart, chosenColorForCart)
                }
                className="pointer-events-auto relative z-30 w-full min-w-0 min-h-[48px] h-12 px-3 rounded-xl bg-[#FB641B] active:bg-[#EA580C] disabled:opacity-45 text-white font-extrabold text-sm inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer touch-manipulation"
              >
                <Zap className="w-4 h-4 text-[#FFE500] fill-[#FFE500] shrink-0" />
                <span className="truncate">
                  {canPurchaseSelected ? 'Buy Now' : 'Out of Stock'}
                </span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* Feature 27: Size Guide Chart Full-Screen View */}
      <SizeGuideModal
        isOpen={isSizeGuideOpen}
        rows={storeSettings.sizeGuideRows || []}
        note={storeSettings.sizeGuideNote || ''}
        product={product}
        onClose={() => setIsSizeGuideOpen(false)}
      />
    </div>
  );
};
