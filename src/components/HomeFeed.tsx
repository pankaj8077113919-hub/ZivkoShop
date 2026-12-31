import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Check,
  Clock,
  Heart,
  Palette,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Star,
  Store,
  Tag,
  Truck,
  Volume2,
  VolumeX,
  Wallet,
} from 'lucide-react';
import type {
  CampaignDoc,
  CategoryKey,
  FestivalThemeDoc,
  Locale,
  ProductDoc,
  VideoReelDoc,
} from '../../shared/contracts.ts';
import { ZIVKO_CATEGORIES, ZIVKO_COUPONS } from '../../shared/zivkoCatalogEngine.ts';
import { ZIVKO_VIDEO_REELS } from '../../shared/zivkoVideoEngine.ts';
import { t } from '../lib/i18n.ts';
import { ProductVisual } from './ProductVisual.tsx';
import { ZivkoReelsSection } from './ZivkoReelsSection.tsx';

interface HomeFeedProps {
  locale: Locale;
  products: ProductDoc[];
  filteredProducts: ProductDoc[];
  selectedCategory: CategoryKey;
  searchQuery: string;
  activeFestival: FestivalThemeDoc | null;
  festivalDecorEnabled: boolean;
  reduceMotion: boolean;
  campaigns: CampaignDoc[];
  videos: VideoReelDoc[];
  hasMoreVideos: boolean;
  loadingMoreVideos: boolean;
  serverTime: string;
  wishlistIds: string[];
  recentlyViewedIds: string[];
  onToggleWishlist: (productId: string) => void;
  onSelectCategory: (cat: CategoryKey) => void;
  onSelectProduct: (productId: string, variantId?: string) => void;
  onAddToCart: (productId: string, variantId: string, size: string, buyNow: boolean) => void;
  onLoadMoreVideos: () => void;
  onSearchTag: (tag: string) => void;
  onCopyCoupon: (code: string) => void;
  onOpenThemes: () => void;
  onResetFilters: () => void;
}

function getCouponHint(code: string): string {
  const match = ZIVKO_COUPONS.find((c) => c.code === code);
  if (!match) return 'OFFER';
  if (match.label.startsWith('₹')) return `₹${match.maxDiscount} OFF`;
  return `${match.discountPct}% OFF`;
}

const SLIDER_SLIDES = [
  {
    id: 'slide-1',
    eyebrow: 'Festive Gift Edit',
    eyebrowHi: 'उत्सव गिफ़्ट एडिट',
    title: 'Special Gifts for Family & Kids',
    titleHi: 'परिवार और बच्चों के लिए खास तोहफ़े',
    subtitle: 'Curated kurta sets, safe wooden toys, and brass home decor.',
    subtitleHi: 'कुर्ता सेट, सुरक्षित खिलौने और होम डेकोर का खास संग्रह।',
    cta: 'Explore Gifts',
    ctaHi: 'गिफ़्ट देखें',
    trustLine: 'Fast Delivery · UPI & COD',
    trustLineHi: 'तेज़ डिलीवरी · UPI व COD',
    couponCode: 'FESTIVE15',
    couponHint: getCouponHint('FESTIVE15'),
    cutouts: [
      { src: '/src/assets/images/cutout_cat_home_1797787347929.jpg', alt: 'Brass Home Decor Lantern' },
      { src: '/src/assets/images/cutout_cat_kids_1797787344366.jpg', alt: 'Kids Embroidered Kurta Set' },
      { src: '/src/assets/images/cutout_cat_toys_1797787343357.jpg', alt: 'Wooden Toy Train & Blocks' },
    ],
    targetCategory: 'kids' as CategoryKey,
  },
  {
    id: 'slide-2',
    eyebrow: 'Kids Age-Chart Collection',
    eyebrowHi: 'बच्चों के लिए सही फिट (2Y–10Y)',
    title: 'Festive Kurta Sets & Safe Toys',
    titleHi: 'बच्चों के कुर्ता सेट और सुरक्षित खिलौने',
    subtitle: 'Skin-safe combed cotton kurtas paired with BIS-certified wooden kits.',
    subtitleHi: 'मुलायम कॉटन कुर्ता सेट और BIS प्रमाणित लकड़ी के खिलौने।',
    cta: 'Explore Kids',
    ctaHi: 'किड्स देखें',
    trustLine: 'Fast Delivery · UPI & COD',
    trustLineHi: 'तेज़ डिलीवरी · UPI व COD',
    couponCode: 'KIDS150',
    couponHint: getCouponHint('KIDS150'),
    cutouts: [
      { src: '/src/assets/images/cutout_cat_kids_1797787344366.jpg', alt: 'Kids Teal Kurta' },
      { src: '/src/assets/images/cutout_cat_toys_1797787343357.jpg', alt: 'Wooden Train Toy' },
      { src: '/src/assets/images/cutout_cat_footwear_1797787345820.jpg', alt: 'Casual Sneakers' },
    ],
    targetCategory: 'kids' as CategoryKey,
  },
  {
    id: 'slide-3',
    eyebrow: 'Style & Everyday Tech',
    eyebrowHi: 'स्टाइल और स्मार्ट टेक',
    title: 'Curated Wardrobe & Audio Picks',
    titleHi: 'फ़ैशन, एक्सेसरीज़ और ऑडियो संग्रह',
    subtitle: 'Cotton-linen shirts, leather watch trios & wireless audio.',
    subtitleHi: 'लिनन शर्ट, एक्सेसरीज़ और वायरलेस हेडफ़ोन।',
    cta: 'Shop Collection',
    ctaHi: 'संग्रह देखें',
    trustLine: 'Fast Delivery · UPI & COD',
    trustLineHi: 'तेज़ डिलीवरी · UPI व COD',
    couponCode: 'ZIVKO10',
    couponHint: getCouponHint('ZIVKO10'),
    cutouts: [
      { src: '/src/assets/images/cutout_cat_fashion_1797787344240.jpg', alt: 'Navy Linen Shirt' },
      { src: '/src/assets/images/cutout_cat_best_finds_1797787348799.jpg', alt: 'Wireless Headphones' },
      { src: '/src/assets/images/cutout_cat_accessories_1797787344902.jpg', alt: 'Watch & Sunglasses' },
    ],
    targetCategory: 'fashion' as CategoryKey,
  },
];

type AudienceTab = 'all' | 'men' | 'women' | 'kids';

const AUDIENCE_TABS: Array<{ key: AudienceTab; label: string; labelHi: string }> = [
  { key: 'all', label: 'All', labelHi: 'सभी' },
  { key: 'men', label: 'Men', labelHi: 'पुरुष' },
  { key: 'women', label: 'Women', labelHi: 'महिला' },
  { key: 'kids', label: 'Kids', labelHi: 'बच्चे' },
];

const VISUAL_CATEGORY_STRIP: Array<{
  id: string;
  label: string;
  labelHi: string;
  image: string;
  action: 'category' | 'search' | 'reset';
  value: string;
}> = [
  { id: 'vcat-fashion', label: 'Fashion', labelHi: 'फ़ैशन', image: '/src/assets/images/cutout_cat_fashion_1797787344240.jpg', action: 'category', value: 'fashion' },
  { id: 'vcat-kids', label: 'Kids', labelHi: 'किड्स', image: '/src/assets/images/cutout_cat_kids_1797787344366.jpg', action: 'category', value: 'kids' },
  { id: 'vcat-toys', label: 'Toys', labelHi: 'खिलौने', image: '/src/assets/images/cutout_cat_toys_1797787343357.jpg', action: 'category', value: 'toys' },
  { id: 'vcat-beauty', label: 'Beauty', labelHi: 'ब्यूटी', image: '/src/assets/images/cutout_cat_beauty_1797787344517.jpg', action: 'category', value: 'beauty' },
  { id: 'vcat-home', label: 'Home', labelHi: 'होम', image: '/src/assets/images/cutout_cat_home_1797787347929.jpg', action: 'category', value: 'home' },
  { id: 'vcat-footwear', label: 'Footwear', labelHi: 'फ़ुटवियर', image: '/src/assets/images/cutout_cat_footwear_1797787345820.jpg', action: 'search', value: 'Footwear' },
  { id: 'vcat-accessories', label: 'Accessories', labelHi: 'एक्सेसरीज़', image: '/src/assets/images/cutout_cat_accessories_1797787344902.jpg', action: 'search', value: 'Accessories' },
  { id: 'vcat-best', label: 'Best Finds', labelHi: 'बेस्ट फ़ाइंड्स', image: '/src/assets/images/cutout_cat_best_finds_1797787348799.jpg', action: 'category', value: 'electronics' },
];

const SUB_CATEGORY_STRIP: Array<{
  id: string;
  label: string;
  labelHi: string;
  sub: string;
  subHi: string;
  image: string;
  searchTerm: string;
}> = [
  { id: 'sub-shirts', label: 'Shirts', labelHi: 'शर्ट्स', sub: '12 Colors', subHi: '12 रंग', image: '/src/assets/images/product_mens_shirt_blue_1797785085155.jpg', searchTerm: 'Shirt' },
  { id: 'sub-kurta', label: 'Kurta Sets', labelHi: 'कुर्ता सेट', sub: '2Y–10Y Fit', subHi: '2Y–10Y चार्ट', image: '/src/assets/images/product_kids_apparel_set_1797785086203.jpg', searchTerm: 'Kurta' },
  { id: 'sub-toys', label: 'Toys', labelHi: 'खिलौने', sub: 'BIS Safe', subHi: 'सुरक्षित', image: '/src/assets/images/product_toys_wooden_blocks_1797785085825.jpg', searchTerm: 'Wooden' },
  { id: 'sub-jackets', label: 'Jackets', labelHi: 'जैकेट्स', sub: 'Winter Edit', subHi: 'विंटर एडिट', image: '/src/assets/images/sub_mens_jacket_olive_1797786742529.jpg', searchTerm: 'Jacket' },
  { id: 'sub-footwear', label: 'Footwear', labelHi: 'फ़ुटवियर', sub: 'Cushioned', subHi: 'आरामदायक', image: '/src/assets/images/cat_footwear_sneakers_1797786740195.jpg', searchTerm: 'Sneakers' },
];

function ProductGridCard({
  product,
  locale,
  wishlisted,
  onToggleWishlist,
  onSelect,
  onAddToCart,
  festivalBorder,
}: {
  product: ProductDoc;
  locale: Locale;
  wishlisted: boolean;
  onToggleWishlist: (id: string) => void;
  onSelect: (id: string, variantId?: string) => void;
  onAddToCart?: (productId: string, variantId: string, size: string, buyNow: boolean) => void;
  festivalBorder?: string;
}) {
  const [activeVarIdx, setActiveVarIdx] = useState(0);
  const [justAdded, setJustAdded] = useState(false);
  const v = product.variants[activeVarIdx] ?? product.variants[0];
  const discountPct = Math.max(0, Math.round(((v.mrp - v.price) / v.mrp) * 100));
  const freeDeliveryEligible = v.price >= 499;
  const outOfStock = v.stock <= 0;

  return (
    <article
      className="rounded-2xl zk-surface border overflow-hidden group shadow-sm hover:shadow-md transition-all duration-200 hover:-translate-y-0.5 flex flex-col"
      style={{ borderColor: festivalBorder ? `${festivalBorder}60` : 'var(--zk-border)' }}
    >
      <div className="relative aspect-[4/5] w-full overflow-hidden">
        <button
          onClick={() => onSelect(product.id, v.variantId)}
          className="w-full h-full block text-left"
          aria-label={product.title}
        >
          <ProductVisual
            imageUrl={v.gallery[0]?.imageUrl}
            alt={locale === 'hi' ? product.titleHi : product.title}
            category={product.category}
            colorHex={v.colorHex}
            patternStyle={v.patternStyle}
          />
        </button>

        {/* Rating badge */}
        <div className="absolute bottom-2 left-2 px-2 py-0.5 rounded-md bg-white/95 dark:bg-slate-900/95 text-[11px] font-mono-num font-bold inline-flex items-center gap-1 shadow-sm border zk-border">
          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
          <span>{product.rating.toFixed(1)}</span>
          <span className="zk-muted font-normal">({product.ratingCount})</span>
        </div>

        {/* Wishlist button */}
        <button
          onClick={() => onToggleWishlist(product.id)}
          aria-label={wishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
          className="absolute top-2.5 right-2.5 min-w-[34px] min-h-[34px] rounded-full bg-white/92 dark:bg-slate-900/92 border zk-border flex items-center justify-center shadow-sm hover:scale-105 transition-transform"
        >
          <Heart className={`w-4 h-4 ${wishlisted ? 'fill-rose-500 text-rose-500' : ''}`} />
        </button>
      </div>

      <div className="p-3 flex-1 flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-medium zk-muted truncate">ZivkoShop</span>
          {/* Compact Color Swatch Dots */}
          <div className="flex items-center gap-1 shrink-0" aria-label="Available colors">
            {(Array.isArray(product?.variants) ? product.variants : []).slice(0, 4).map((sw, idx) => (
              <button
                key={sw.variantId}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveVarIdx(idx);
                }}
                title={sw.colorName}
                aria-label={`Preview ${sw.colorName}`}
                className={`w-3.5 h-3.5 rounded-full border transition-transform ${
                  idx === activeVarIdx
                    ? 'scale-110 ring-1 ring-offset-1 ring-[var(--zk-primary)] border-white'
                    : 'border-black/25 hover:scale-110'
                }`}
                style={{ backgroundColor: sw.colorHex }}
              />
            ))}
            {product.variants.length > 4 && (
              <span className="text-[10px] font-mono-num font-semibold zk-muted pl-0.5">
                +{product.variants.length - 4}
              </span>
            )}
          </div>
        </div>

        <button onClick={() => onSelect(product.id, v.variantId)} className="text-left flex-1 flex flex-col gap-1">
          <h3 className="text-sm font-semibold leading-snug line-clamp-2 flex-1">
            {locale === 'hi' ? product.titleHi : product.title}
          </h3>
          <div className="flex items-baseline flex-wrap gap-x-2 gap-y-0.5 pt-0.5">
            <span className="font-display font-extrabold text-base font-mono-num">
              ₹{v.price.toLocaleString('en-IN')}
            </span>
            {v.mrp > v.price && discountPct > 0 && (
              <>
                <span className="text-[11px] line-through zk-muted font-mono-num">
                  ₹{v.mrp.toLocaleString('en-IN')}
                </span>
                <span className="text-[11px] font-bold text-[#16A34A] dark:text-[#4ADE80] font-mono-num">
                  {discountPct}% off
                </span>
              </>
            )}
          </div>
          <div className="flex items-center justify-between gap-2 pt-1 border-t zk-border/60 mt-0.5">
            {freeDeliveryEligible ? (
              <span className="inline-flex items-center gap-1 text-[#15803D] dark:text-[#4ADE80] text-[10px] font-bold whitespace-nowrap">
                <Truck className="w-3 h-3" />
                {t(locale, 'freeDelivery')}
              </span>
            ) : (
              <span className="text-[10px] zk-muted">₹49 ship</span>
            )}
            <span className="text-[10px] font-semibold zk-muted whitespace-nowrap">
              {product.upiEnabled && product.codEnabled
                ? 'UPI · COD'
                : product.upiEnabled
                ? 'UPI'
                : 'Prepaid'}
            </span>
          </div>
        </button>

        {onAddToCart && (
          <button
            type="button"
            disabled={outOfStock}
            onClick={(e) => {
              e.stopPropagation();
              if (outOfStock) return;
              onAddToCart(product.id, v.variantId, v.sizes[0] ?? 'Standard', false);
              setJustAdded(true);
              window.setTimeout(() => setJustAdded(false), 1400);
            }}
            className={`mt-1.5 w-full min-h-[38px] px-3 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all active:scale-[0.98] ${
              outOfStock
                ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 cursor-not-allowed'
                : justAdded
                ? 'bg-[#16A34A] text-white shadow-sm'
                : 'zk-primary-bg hover:opacity-95 shadow-sm'
            }`}
          >
            {outOfStock ? (
              <span>{locale === 'hi' ? 'स्टॉक समाप्त' : 'Out of Stock'}</span>
            ) : justAdded ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>{locale === 'hi' ? 'जुड़ गया!' : 'Added!'}</span>
              </>
            ) : (
              <>
                <ShoppingBag className="w-3.5 h-3.5" />
                <span>{locale === 'hi' ? 'सामान जोड़ें' : 'Add Item'}</span>
              </>
            )}
          </button>
        )}
      </div>
    </article>
  );
}

export function HomeFeed({
  locale,
  products,
  filteredProducts,
  selectedCategory,
  searchQuery,
  activeFestival,
  festivalDecorEnabled,
  reduceMotion,
  campaigns,
  videos,
  hasMoreVideos,
  loadingMoreVideos,
  serverTime,
  wishlistIds,
  recentlyViewedIds,
  onToggleWishlist,
  onSelectCategory,
  onSelectProduct,
  onAddToCart,
  onLoadMoreVideos,
  onSearchTag,
  onCopyCoupon,
  onOpenThemes,
  onResetFilters,
}: HomeFeedProps) {
  const [sliderIdx, setSliderIdx] = useState(0);
  const [audienceTab, setAudienceTab] = useState<AudienceTab>('all');
  const [flashSeconds, setFlashSeconds] = useState(4 * 3600 + 27 * 60 + 48);
  const [festivalBannerFailed, setFestivalBannerFailed] = useState(false);
  const [festivalVideoFailed, setFestivalVideoFailed] = useState(false);
  const [festivalVideoMuted, setFestivalVideoMuted] = useState(true);
  const [dataSaverOn, setDataSaverOn] = useState(false);

  useEffect(() => {
    setFestivalBannerFailed(false);
    setFestivalVideoFailed(false);
    setFestivalVideoMuted(true);
  }, [activeFestival?.id, activeFestival?.bannerImageUrl, activeFestival?.videoAdUrl]);

  useEffect(() => {
    if (typeof navigator === 'undefined') return;
    const conn = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) {
      setDataSaverOn(true);
    }
  }, []);

  useEffect(() => {
    if (reduceMotion) return;
    const id = window.setInterval(() => {
      setSliderIdx((s) => (s + 1) % SLIDER_SLIDES.length);
    }, 5200);
    return () => window.clearInterval(id);
  }, [reduceMotion]);

  useEffect(() => {
    const id = window.setInterval(() => {
      setFlashSeconds((s) => (s > 0 ? s - 1 : 4 * 3600));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const fmtTime = (secs: number) => {
    const h = String(Math.floor(secs / 3600)).padStart(2, '0');
    const m = String(Math.floor((secs % 3600) / 60)).padStart(2, '0');
    const s = String(secs % 60).padStart(2, '0');
    return `${h}:${m}:${s}`;
  };

  const activeSlide = SLIDER_SLIDES[sliderIdx];
  const mergedOrganicClips = Array.from(
    new Map(
      [...(Array.isArray(videos) ? videos : []), ...(Array.isArray(ZIVKO_VIDEO_REELS) ? ZIVKO_VIDEO_REELS : [])]
        .filter((clip) => !clip.isAd)
        .map((clip) => [clip.videoId, clip])
    ).values()
  );
  const recentProducts = recentlyViewedIds
    .map((id) => products.find((p) => p.id === id))
    .filter((p): p is ProductDoc => Boolean(p));
  const stillLooking = recentProducts.length > 0 ? recentProducts : (Array.isArray(products) ? products : []).slice(0, 4);
  const sellers = Array.from(new Map(products.map((p) => [p.seller.sellerId, p.seller])).values());
  const budgetItems = products.filter((p) => p.variants.some((v) => v.price <= 999));
  const photoReviews = products.flatMap((p) =>
    p.reviews.map((r) => ({ ...r, productTitle: p.title, productId: p.id }))
  );
  const festBorder = festivalDecorEnabled && activeFestival ? activeFestival.borderAccentHex : undefined;

  const isFiltered = selectedCategory !== 'for_you' || searchQuery.trim().length > 0;

  const audienceProducts = products.filter((p) => {
    if (audienceTab === 'all') return true;
    if (audienceTab === 'men') return p.tags.includes('mens') || p.category === 'electronics' || p.category === 'mobiles';
    if (audienceTab === 'women') return p.tags.includes('womens') || p.category === 'beauty' || p.category === 'home';
    if (audienceTab === 'kids') return p.category === 'kids' || p.category === 'toys' || p.tags.includes('kids');
    return true;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-24 sm:pb-12 pt-2 space-y-6">
      {/* 1. Top Audience Tabs: All / Men / Women / Kids */}
      <nav
        aria-label={locale === 'hi' ? 'ग्राहक श्रेणी टैब' : 'Shop by audience'}
        className="flex items-center gap-6 border-b zk-border overflow-x-auto no-scrollbar"
      >
        {AUDIENCE_TABS.map((tab) => {
          const active = audienceTab === tab.key && !isFiltered;
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setAudienceTab(tab.key);
                if (isFiltered) onResetFilters();
              }}
              className={`relative shrink-0 py-2.5 text-sm font-semibold whitespace-nowrap transition-colors ${
                active ? 'zk-primary-text' : 'zk-muted hover:zk-text'
              }`}
            >
              {locale === 'hi' ? tab.labelHi : tab.label}
              {active && (
                <span className="absolute bottom-0 left-0 right-0 h-[2.5px] rounded-full bg-[var(--zk-primary)]" />
              )}
            </button>
          );
        })}
      </nav>

      {/* 2. Seamless Frameless Cutout Category Strip */}
      <section
        aria-label={locale === 'hi' ? 'श्रेणी फोटो पट्टी' : 'Visual categories'}
        className="relative mx-0 rounded-2xl px-4 sm:px-6 py-2.5 overflow-x-auto no-scrollbar bg-gradient-to-b from-[var(--zk-surface-alt)] to-[var(--zk-surface)] dark:from-slate-100 dark:to-slate-200"
      >
        {festivalDecorEnabled && activeFestival && (
          <div
            aria-hidden="true"
            className="absolute inset-0 pointer-events-none"
            style={{
              background: `linear-gradient(90deg, ${activeFestival.bannerGradientStart}20, ${activeFestival.bannerGradientEnd}14)`,
            }}
          />
        )}
        <div className="relative flex items-end justify-start sm:justify-between gap-4 sm:gap-6 min-w-max">
          {VISUAL_CATEGORY_STRIP.map((item) => {
            const active =
              (item.action === 'category' && selectedCategory === item.value) ||
              (item.action === 'search' && searchQuery.toLowerCase() === item.value.toLowerCase());
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.action === 'category') {
                    onSelectCategory(item.value as CategoryKey);
                  } else if (item.action === 'search') {
                    onSearchTag(item.value);
                  } else {
                    onResetFilters();
                  }
                }}
                className="shrink-0 flex flex-col items-center gap-1 w-[70px] sm:w-[82px] group text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--zk-primary)] rounded-lg py-0.5"
              >
                <div className="w-[62px] h-[62px] sm:w-[74px] sm:h-[74px] flex items-center justify-center transition-transform duration-200 group-hover:-translate-y-0.5 group-hover:scale-105">
                  <img
                    src={item.image}
                    alt={locale === 'hi' ? item.labelHi : item.label}
                    referrerPolicy="no-referrer"
                    loading="lazy"
                    className="w-full h-full object-contain mix-blend-multiply select-none"
                  />
                </div>
                <span
                  className={`text-[11px] leading-tight whitespace-nowrap tracking-tight transition-colors ${
                    active
                      ? 'font-bold text-[var(--zk-primary)] dark:text-[#0F4C81] underline underline-offset-4 decoration-2'
                      : 'font-semibold text-slate-800 dark:text-slate-900 group-hover:text-[var(--zk-primary)]'
                  }`}
                >
                  {locale === 'hi' ? item.labelHi : item.label}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* When filtering or searching, surface matching results right away */}
      {isFiltered && (
        <section className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display font-bold text-xl">
                {searchQuery ? `Results for "${searchQuery}"` : ZIVKO_CATEGORIES.find((c) => c.key === selectedCategory)?.label}
              </h2>
              <p className="text-xs zk-muted">{filteredProducts.length} products ranked by zivkoSearchRanker</p>
            </div>
            <button onClick={onResetFilters} className="text-xs font-semibold zk-primary-text hover:underline">
              {locale === 'hi' ? 'फ़िल्टर हटाएँ' : 'Clear filters'}
            </button>
          </div>
          {filteredProducts.length === 0 ? (
            <div className="p-8 rounded-2xl zk-surface border zk-border text-center space-y-2">
              <p className="font-semibold">No matching items found.</p>
              <button onClick={onResetFilters} className="px-4 py-2 rounded-lg zk-primary-bg text-xs font-semibold">
                View All Products
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredProducts.map((p) => (
                <ProductGridCard
                  key={p.id}
                  product={p}
                  locale={locale}
                  wishlisted={wishlistIds.includes(p.id)}
                  onToggleWishlist={onToggleWishlist}
                  onSelect={onSelectProduct}
                  onAddToCart={onAddToCart}
                  festivalBorder={festBorder}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. Warm Ivory, Champagne Gold & Subtle Crimson Festive Gift Card (synced with zivkoThemeEngine) */}
      <section
        aria-label={locale === 'hi' ? activeSlide.titleHi : activeSlide.title}
        className="mx-0 overflow-hidden rounded-2xl sm:rounded-3xl border shadow-sm"
        style={{
          borderColor:
            festivalDecorEnabled && activeFestival
              ? `${activeFestival.borderAccentHex}55`
              : '#E2C99A',
        }}
      >
        <div
          className="relative px-5 sm:px-9 pt-5 pb-5 sm:py-8 overflow-hidden"
          style={{
            background:
              festivalDecorEnabled && activeFestival
                ? `radial-gradient(circle at 86% 24%, ${activeFestival.borderAccentHex}1F 0%, transparent 46%), linear-gradient(125deg, #FFFBF5 0%, #F7E9CE 55%, #F2DFE2 100%)`
                : 'radial-gradient(circle at 88% 22%, rgba(159, 18, 57, 0.11) 0%, transparent 46%), linear-gradient(125deg, #FFFBF5 0%, #F7E8CC 58%, #F4E0E3 100%)',
          }}
        >
          {/* Optional scheduled festival media layer (muted-by-default video + data-saver guard + static fallback) */}
          {festivalDecorEnabled && activeFestival && activeFestival.videoAdUrl && !dataSaverOn && !reduceMotion && !festivalVideoFailed ? (
            <>
              <video
                src={activeFestival.videoAdUrl}
                poster={activeFestival.videoPosterUrl || activeFestival.bannerImageUrl}
                autoPlay
                loop
                muted={festivalVideoMuted}
                playsInline
                onError={() => setFestivalVideoFailed(true)}
                className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-15"
              />
              <button
                type="button"
                onClick={() => setFestivalVideoMuted((m) => !m)}
                aria-label={festivalVideoMuted ? 'Unmute festival banner audio' : 'Mute festival banner audio'}
                className="absolute top-3.5 right-14 sm:top-4 sm:right-14 z-10 w-9 h-9 rounded-full bg-white/85 hover:bg-white border border-[#DEC392] text-[#7A1C32] shadow-sm flex items-center justify-center"
              >
                {festivalVideoMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
              </button>
            </>
          ) : festivalDecorEnabled && (activeFestival?.videoPosterUrl || activeFestival?.bannerImageUrl) && !festivalBannerFailed ? (
            <img
              src={activeFestival.videoPosterUrl || activeFestival.bannerImageUrl}
              alt=""
              aria-hidden="true"
              loading="lazy"
              onError={() => setFestivalBannerFailed(true)}
              className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-[0.12] mix-blend-multiply"
            />
          ) : null}

          {/* Top-right compact theme switcher icon button (triggers zivkoThemeEngine) */}
          <button
            type="button"
            onClick={onOpenThemes}
            aria-label={locale === 'hi' ? 'थीम बदलें (zivkoThemeEngine)' : 'Open theme switcher (zivkoThemeEngine)'}
            title={locale === 'hi' ? '15 थीम व उत्सव रंग' : '15 Themes & Festival Mode'}
            className="absolute top-3.5 right-3.5 sm:top-4 sm:right-4 z-10 w-9 h-9 rounded-full bg-white/85 hover:bg-white border border-[#DEC392] text-[#7A1C32] shadow-sm flex items-center justify-center transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--zk-primary)]"
          >
            <Palette className="w-4 h-4" />
          </button>

          <div className="relative z-[1] grid grid-cols-1 md:grid-cols-12 gap-5 md:gap-4 items-center">
            {/* Editorial Copy Column */}
            <div className="md:col-span-6 lg:col-span-6 space-y-3 min-w-0">
              <div className="inline-flex flex-wrap items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#9F1239] pr-11 md:pr-0">
                <Sparkles className="w-3.5 h-3.5 text-[#B4832E] shrink-0" />
                <span>
                  {festivalDecorEnabled && activeFestival
                    ? locale === 'hi'
                      ? activeFestival.badgeTextHi
                      : activeFestival.badgeText
                    : locale === 'hi'
                    ? activeSlide.eyebrowHi
                    : activeSlide.eyebrow}
                </span>
                {festivalDecorEnabled && activeFestival?.offerBadgeText && (
                  <span className="px-2 py-0.5 rounded-full bg-[#9F1239]/10 text-[#9F1239] text-[10px] font-extrabold normal-case">
                    {activeFestival.offerBadgeText}
                  </span>
                )}
              </div>

              <h1
                className="font-display font-extrabold text-[24px] sm:text-[34px] leading-[1.18] tracking-tight text-[#2B1B17] break-words pr-10 md:pr-0"
                style={{ textWrap: 'balance' }}
              >
                {locale === 'hi' ? activeSlide.titleHi : activeSlide.title}
              </h1>

              <p className="text-sm text-[#5A4239] leading-relaxed max-w-md break-words">
                {locale === 'hi' ? activeSlide.subtitleHi : activeSlide.subtitle}
              </p>

              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-2.5">
                <button
                  type="button"
                  onClick={() => onSelectCategory(activeSlide.targetCategory)}
                  className="min-h-[42px] px-5 rounded-full font-semibold text-sm text-white inline-flex items-center gap-2 shadow-sm hover:opacity-95 transition-all hover:translate-x-0.5"
                  style={{
                    background:
                      festivalDecorEnabled && activeFestival
                        ? `linear-gradient(90deg, ${activeFestival.borderAccentHex}, #9F1239)`
                        : 'var(--zk-primary)',
                  }}
                >
                  <span>{locale === 'hi' ? activeSlide.ctaHi : activeSlide.cta}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>

                <span className="text-xs font-semibold text-[#6A4E42] whitespace-nowrap">
                  {locale === 'hi' ? activeSlide.trustLineHi : activeSlide.trustLine}
                </span>
              </div>

              {/* Compact slide indicator dots */}
              <div className="flex items-center gap-1.5 pt-1">
                {SLIDER_SLIDES.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSliderIdx(idx)}
                    aria-label={`Slide ${idx + 1}`}
                    className={`h-1.5 rounded-full transition-all ${
                      idx === sliderIdx ? 'w-6 bg-[#9F1239]' : 'w-1.5 bg-[#C8A977]'
                    }`}
                  />
                ))}
              </div>
            </div>

            {/* Clean Floating Cutout Product Trio (no boxes, no scrims) */}
            <div className="md:col-span-6 lg:col-span-6 flex items-end justify-center md:justify-end gap-2 sm:gap-4 pt-1 md:pt-0">
              {activeSlide.cutouts.map((item, idx) => (
                <div
                  key={item.src}
                  className={`flex items-end justify-center transition-transform duration-300 ${
                    idx === 1
                      ? 'w-[126px] h-[126px] sm:w-[164px] sm:h-[164px] -translate-y-1'
                      : 'w-[96px] h-[96px] sm:w-[128px] sm:h-[128px]'
                  } ${!reduceMotion && idx === 1 ? 'zk-festival-float' : ''}`}
                >
                  <img
                    src={item.src}
                    alt={item.alt}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain mix-blend-multiply select-none"
                  />
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Theme-Synced Flash Sale Countdown Strip & Coupon Pill */}
        <div
          className="px-4 sm:px-8 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-white"
          style={{
            backgroundColor: 'var(--zk-primary)',
          }}
        >
          <div className="flex items-center gap-2 font-semibold">
            <Clock className="w-3.5 h-3.5 text-[#FDE68A]" />
            <span>{t(locale, 'flashSale')}</span>
            <span className="font-mono-num bg-black/20 px-2 py-0.5 rounded-full font-bold tracking-wider text-white">
              {fmtTime(flashSeconds)}
            </span>
          </div>
          <button
            type="button"
            onClick={() => onCopyCoupon(activeSlide.couponCode)}
            className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white text-slate-900 font-bold text-[11px] hover:bg-amber-50 transition-colors shadow-sm"
          >
            <Tag className="w-3 h-3" style={{ color: 'var(--zk-accent)' }} />
            <span className="font-mono-num">{activeSlide.couponCode}</span>
            <span style={{ color: 'var(--zk-accent)' }}>· {activeSlide.couponHint}</span>
          </button>
        </div>
      </section>

      {/* 4. Sub-Category Photo Strip (Shirts, Kurta Sets, Toys, Jackets, Footwear) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display font-bold text-base sm:text-lg">
            {locale === 'hi' ? 'लोकप्रिय सब-कैटेगरी' : 'Shop by Sub-Category'}
          </h2>
          <span className="text-[11px] zk-muted">{locale === 'hi' ? 'तुरंत खोजें' : 'Tap to explore'}</span>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5 sm:gap-3.5">
          {SUB_CATEGORY_STRIP.map((sub) => (
            <button
              key={sub.id}
              type="button"
              onClick={() => onSearchTag(sub.searchTerm)}
              className="group relative aspect-[4/5] rounded-2xl overflow-hidden border zk-border bg-slate-100 dark:bg-slate-800 text-left shadow-sm hover:shadow-md transition-all"
            >
              <img
                src={sub.image}
                alt={locale === 'hi' ? sub.labelHi : sub.label}
                referrerPolicy="no-referrer"
                loading="lazy"
                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <div className="absolute bottom-2.5 left-2.5 right-2.5 text-white">
                <div className="font-display font-bold text-sm leading-tight truncate">
                  {locale === 'hi' ? sub.labelHi : sub.label}
                </div>
                <div className="text-[10px] text-[#86EFAC] font-semibold leading-tight mt-0.5">
                  {locale === 'hi' ? sub.subHi : sub.sub}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* 5. Main Product Catalog alongside Clean Product Videos Strip (no ads, sponsors, promos, or upload controls) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-8 xl:col-span-9 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-bold text-xl">
              {audienceTab === 'all'
                ? t(locale, 'topDeals')
                : `${AUDIENCE_TABS.find((tab) => tab.key === audienceTab)?.[locale === 'hi' ? 'labelHi' : 'label']} — ${t(locale, 'topDeals')}`}
            </h2>
            <span className="text-xs font-mono-num zk-muted">{audienceProducts.length} items</span>
          </div>
          <div className="grid grid-cols-2 xl:grid-cols-3 gap-3.5 sm:gap-4">
            {audienceProducts.map((p) => (
              <ProductGridCard
                key={p.id}
                product={p}
                locale={locale}
                wishlisted={wishlistIds.includes(p.id)}
                onToggleWishlist={onToggleWishlist}
                onSelect={onSelectProduct}
                onAddToCart={onAddToCart}
                festivalBorder={festBorder}
              />
            ))}
          </div>
        </div>

        {/* Side/Adjacent Product Videos Strip (sticky vertical on desktop, horizontal rail on mobile) */}
        <div className="lg:col-span-4 xl:col-span-3 lg:sticky lg:top-[124px]">
          <ZivkoReelsSection
            videos={mergedOrganicClips}
            products={products}
            locale={locale}
            reduceMotion={reduceMotion}
            onOpenProduct={(pid, vid) => onSelectProduct(pid, vid)}
            onAddToCart={onAddToCart}
          />
        </div>
      </section>

      {/* Section 7: Still Looking For These? */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'stillLooking')}</h2>
        <div className="flex gap-3 overflow-x-auto no-scrollbar pb-1">
          {stillLooking.map((item) => (
            <button
              key={item.id}
              onClick={() => onSelectProduct(item.id)}
              className="shrink-0 w-44 rounded-xl zk-surface border zk-border overflow-hidden text-left hover:-translate-y-0.5 transition-transform"
            >
              <div className="aspect-[4/3] w-full">
                <ProductVisual
                  imageUrl={item.variants[0].gallery[0]?.imageUrl}
                  alt={item.title}
                  category={item.category}
                  colorHex={item.variants[0].colorHex}
                  patternStyle={item.variants[0].patternStyle}
                />
              </div>
              <div className="p-2.5">
                <div className="text-xs font-semibold truncate">{locale === 'hi' ? item.titleHi : item.title}</div>
                <div className="text-xs font-bold font-mono-num zk-primary-text mt-0.5">
                  ₹{item.variants[0].price.toLocaleString('en-IN')}
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>


      {/* Sections 9 & 10: Electronics Spotlight & Fashion Swatches */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-5 rounded-2xl zk-surface border zk-border space-y-3">
          <h2 className="font-display font-bold text-lg">{t(locale, 'electronicsSpotlight')}</h2>
          <div className="grid grid-cols-2 gap-3">
            {products.filter((p) => p.category === 'electronics' || p.category === 'mobiles').map((p) => (
              <ProductGridCard
                key={p.id}
                product={p}
                locale={locale}
                wishlisted={wishlistIds.includes(p.id)}
                onToggleWishlist={onToggleWishlist}
                onSelect={onSelectProduct}
                onAddToCart={onAddToCart}
              />
            ))}
          </div>
        </section>

        <section className="p-5 rounded-2xl zk-surface border zk-border space-y-3">
          <h2 className="font-display font-bold text-lg">{t(locale, 'fashionSwatches')}</h2>
          <div className="grid grid-cols-2 gap-3">
            {products.filter((p) => p.category === 'fashion').map((p) => (
              <ProductGridCard
                key={p.id}
                product={p}
                locale={locale}
                wishlisted={wishlistIds.includes(p.id)}
                onToggleWishlist={onToggleWishlist}
                onSelect={onSelectProduct}
                onAddToCart={onAddToCart}
              />
            ))}
          </div>
        </section>
      </div>

      {/* Sections 11 & 12: Kids Apparel & Toys Picks */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {(Array.isArray(products) ? products.filter((p) => p.category === 'kids') : []).slice(0, 1).map((kidsItem) => (
          <section key={kidsItem.id} className="p-5 rounded-2xl zk-surface border zk-border flex flex-col sm:flex-row gap-4 items-center">
            <div className="w-full sm:w-44 aspect-[4/3] rounded-xl overflow-hidden shrink-0">
              <ProductVisual
                imageUrl={kidsItem.variants[0].gallery[0]?.imageUrl}
                alt={kidsItem.title}
                category="kids"
                colorHex={kidsItem.variants[0].colorHex}
              />
            </div>
            <div className="space-y-2 flex-1">
              <div className="text-xs font-semibold zk-primary-text">{t(locale, 'kidsEssentials')}</div>
              <h3 className="font-display font-bold text-base">{locale === 'hi' ? kidsItem.titleHi : kidsItem.title}</h3>
              <p className="text-xs zk-muted">Includes interactive 2Y, 3Y, 4Y, 5Y, 6–9Y & 10Y chart (cm/inch).</p>
              <button
                onClick={() => onSelectProduct(kidsItem.id)}
                className="min-h-[38px] px-4 rounded-lg zk-primary-bg text-xs font-semibold"
              >
                Open Age Chart
              </button>
            </div>
          </section>
        ))}

        {(Array.isArray(products) ? products.filter((p) => p.category === 'toys') : []).slice(0, 1).map((toyItem) => (
          <section key={toyItem.id} className="p-5 rounded-2xl zk-surface border zk-border flex flex-col sm:flex-row gap-4 items-center">
            <div className="w-full sm:w-44 aspect-[4/3] rounded-xl overflow-hidden shrink-0">
              <ProductVisual
                imageUrl={toyItem.variants[0].gallery[0]?.imageUrl}
                alt={toyItem.title}
                category="toys"
                colorHex={toyItem.variants[0].colorHex}
              />
            </div>
            <div className="space-y-2 flex-1">
              <div className="text-xs font-semibold zk-accent-text">{t(locale, 'toysPicks')}</div>
              <h3 className="font-display font-bold text-base">{locale === 'hi' ? toyItem.titleHi : toyItem.title}</h3>
              <p className="text-xs zk-muted">Includes L×W×H dimensions, piece count, weight, and safety specs.</p>
              <button
                onClick={() => onSelectProduct(toyItem.id)}
                className="min-h-[38px] px-4 rounded-lg zk-primary-bg text-xs font-semibold"
              >
                View Toy Specs
              </button>
            </div>
          </section>
        ))}
      </div>

      {/* Sections 13 & 14: Home & Living + Beauty Picks */}
      <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        {products.filter((p) => p.category === 'home' || p.category === 'beauty').map((p) => (
          <button
            key={p.id}
            onClick={() => onSelectProduct(p.id)}
            className="p-4 rounded-2xl zk-surface border zk-border flex items-center gap-4 text-left hover:bg-black/[0.02] dark:hover:bg-white/[0.03] transition-colors"
          >
            <div className="w-28 h-24 rounded-xl overflow-hidden shrink-0">
              <ProductVisual
                imageUrl={p.variants[0].gallery[0]?.imageUrl}
                alt={p.title}
                category={p.category}
                colorHex={p.variants[0].colorHex}
              />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="text-xs zk-muted uppercase">
                {p.category === 'home' ? t(locale, 'homeEssentials') : t(locale, 'beautyPicks')}
              </div>
              <div className="font-semibold text-sm truncate">{locale === 'hi' ? p.titleHi : p.title}</div>
              <div className="text-sm font-bold font-mono-num zk-primary-text">
                ₹{p.variants[0].price.toLocaleString('en-IN')}
              </div>
            </div>
          </button>
        ))}
      </section>

      {/* Section 15: Multi-Vendor Spotlight Sellers */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'verifiedSellers')}</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {sellers.map((sel) => (
            <div key={sel.sellerId} className="p-3 rounded-xl zk-surface border zk-border space-y-1">
              <Store className="w-4 h-4 zk-primary-text" />
              <div className="text-xs font-semibold truncate">{sel.name}</div>
              <div className="text-[11px] zk-muted">{sel.city} · ★ {sel.rating}</div>
            </div>
          ))}
        </div>
      </section>

      {/* Section 16: Budget Finds Under ₹999 */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'budgetFinds')}</h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {budgetItems.map((p) => (
            <ProductGridCard
              key={p.id}
              product={p}
              locale={locale}
              wishlisted={wishlistIds.includes(p.id)}
              onToggleWishlist={onToggleWishlist}
              onSelect={onSelectProduct}
              onAddToCart={onAddToCart}
            />
          ))}
        </div>
      </section>

      {/* Section 17: Coupons & Bank Offers */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'couponsTitle')}</h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {ZIVKO_COUPONS.map((c) => (
            <div key={c.code} className="p-4 rounded-xl zk-surface border zk-border flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 font-mono-num font-bold text-sm zk-primary-text">
                  <Tag className="w-3.5 h-3.5" />
                  {c.code}
                </div>
                <div className="text-xs zk-muted mt-0.5">{locale === 'hi' ? c.labelHi : c.label}</div>
              </div>
              <button
                onClick={() => onCopyCoupon(c.code)}
                className="shrink-0 px-3 py-1.5 rounded-lg border zk-border text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/10"
              >
                Copy
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* Section 18: Trending Searches */}
      <section className="space-y-2.5">
        <h2 className="font-display font-bold text-lg">{t(locale, 'trendingTitle')}</h2>
        <div className="flex flex-wrap gap-2">
          {['Cotton Shirt', 'Kids Kurta', 'Wooden Toys', 'Wireless Headphones', 'Vitamin Serum', 'Brass Lantern', '5G Mobile'].map((term) => (
            <button
              key={term}
              onClick={() => onSearchTag(term)}
              className="px-3.5 py-2 rounded-lg zk-surface border zk-border text-xs font-medium hover:zk-primary-text transition-colors"
            >
              {term}
            </button>
          ))}
        </div>
      </section>

      {/* Section 19: Suggested For You (ranked by zivkoSearchRanker) */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'suggestedForYou')}</h2>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {(Array.isArray(filteredProducts) ? filteredProducts : []).slice(0, 4).map((p) => (
            <ProductGridCard
              key={p.id}
              product={p}
              locale={locale}
              wishlisted={wishlistIds.includes(p.id)}
              onToggleWishlist={onToggleWishlist}
              onSelect={onSelectProduct}
              onAddToCart={onAddToCart}
            />
          ))}
        </div>
      </section>

      {/* Section 20: Recently Viewed */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'recentlyViewed')}</h2>
        {recentProducts.length === 0 ? (
          <p className="text-xs zk-muted">Products you inspect will appear here for quick comparison.</p>
        ) : (
          <div className="flex gap-3 overflow-x-auto no-scrollbar">
            {recentProducts.map((p) => (
              <button
                key={p.id}
                onClick={() => onSelectProduct(p.id)}
                className="shrink-0 w-40 rounded-xl zk-surface border zk-border p-2 text-left"
              >
                <div className="aspect-[4/3] rounded-lg overflow-hidden mb-1.5">
                  <ProductVisual
                    imageUrl={p.variants[0].gallery[0]?.imageUrl}
                    alt={p.title}
                    category={p.category}
                    colorHex={p.variants[0].colorHex}
                  />
                </div>
                <div className="text-xs font-semibold truncate">{p.title}</div>
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Section 21: Customer Photo Reviews Highlight */}
      <section className="space-y-3">
        <h2 className="font-display font-bold text-lg">{t(locale, 'photoReviews')}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {(Array.isArray(photoReviews) ? photoReviews : []).slice(0, 4).map((rev) => (
            <button
              key={rev.id}
              onClick={() => onSelectProduct(rev.productId)}
              className="p-4 rounded-xl zk-surface border zk-border text-left space-y-1.5 hover:bg-black/[0.02] dark:hover:bg-white/[0.03]"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold">{rev.author}</span>
                <span className="font-mono-num">★ {rev.rating}.0</span>
              </div>
              <div className="text-xs font-semibold line-clamp-1">{rev.title}</div>
              <p className="text-[11px] zk-muted line-clamp-2">{rev.body}</p>
            </button>
          ))}
        </div>
      </section>

      {/* ZivkoShop Clean Footer with Moved Trust Badges */}
      <footer className="pt-8 border-t zk-border space-y-8 text-xs zk-muted">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            [Truck, locale === 'hi' ? 'मुफ़्त डिलीवरी ₹499+' : 'Free Delivery ₹499+', 'Verified PIN ETA'],
            [RotateCcw, locale === 'hi' ? '3-दिन आसान वापसी' : '3-Day Easy Returns', '72h server-enforced'],
            [Wallet, locale === 'hi' ? 'UPI और COD उपलब्ध' : 'UPI & COD Options', 'Webhook verified'],
            [ShieldCheck, locale === 'hi' ? 'सत्यापित विक्रेता' : 'Verified Sellers', 'Atomic stock lock'],
          ].map(([IconComp, title, sub]) => {
            const Icon = IconComp as typeof Truck;
            return (
              <div key={String(title)} className="p-3.5 rounded-xl zk-surface border zk-border flex items-center gap-3">
                <div className="w-9 h-9 rounded-lg zk-surface-alt flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 zk-primary-text" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold zk-text truncate">{String(title)}</div>
                  <div className="text-[11px] zk-muted truncate">{String(sub)}</div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          <div className="col-span-2 md:col-span-1 space-y-2">
            <div className="font-display font-bold text-base zk-text">ZivkoShop</div>
            <p className="leading-relaxed">
              Multi-vendor shopping storefront with server-verified pricing, atomic stock reservation, live rider tracking consent, and 3-day doorstep returns.
            </p>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold zk-text">Customer Care</div>
            <div>3-Day (72h) Return Policy</div>
            <div>PIN-code Serviceability</div>
            <div>Invoice Download & Print</div>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold zk-text">Shop Policies</div>
            <div>UPI / Card / NetBanking / COD</div>
            <div>Webhook-Verified Payments</div>
            <div>Account Privacy & Deletion</div>
          </div>
          <div className="space-y-1.5">
            <div className="font-semibold zk-text">Preferences</div>
            <button onClick={onOpenThemes} className="block hover:zk-text underline">
              15 Color Themes & Festival Mode
            </button>
            <div className="pt-2">© 2026 ZivkoShop</div>
          </div>
        </div>
      </footer>
    </div>
  );
}
