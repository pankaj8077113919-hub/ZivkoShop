import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Box,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Film,
  Heart,
  Languages,
  MapPin,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Ruler,
  Search,
  Share2,
  ShieldCheck,
  ShoppingCart,
  Star,
  Store,
  Truck,
  Wallet,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  BuyerProfile,
  Locale,
  ProductDoc,
  ProductFaqItem,
  ProductQuestion,
  ProductReview,
  ProductVideo,
  WalletSummary,
} from '../../shared/contracts.ts';
import { UNSERVICEABLE_AREA_MESSAGE } from '../../shared/zivkoRiskGuard.ts';
import { playClickBeep, playConfirmBeep } from '../lib/clickSound.ts';
import { t } from '../lib/i18n.ts';
import {
  computeLiveProductRating,
  getProductRatingsList,
  RATINGS_UPDATED_EVENT,
} from '../lib/orderRatings.ts';
import { ProductVisual } from './ProductVisual.tsx';

interface ProductDetailViewProps {
  product: ProductDoc;
  allProducts: ProductDoc[];
  locale: Locale;
  defaultPincode: string;
  activeCity?: string;
  wishlisted: boolean;
  authToken?: string | null;
  userProfile?: BuyerProfile | null;
  onToggleWishlist: (productId: string) => void;
  onBack: () => void;
  onSelectProduct: (productId: string, variantId?: string) => void;
  onAddToCart: (
    productId: string,
    variantId: string,
    size: string,
    buyNow: boolean,
    qty?: number
  ) => void;
  onSearchSubmit?: (query: string) => void;
  onOpenLocationPicker?: () => void;
  onRequireSignIn?: () => void;
  initialVariantId?: string;
}

const toCm = (inch: number) => Math.round(inch * 2.54 * 10) / 10;

function formatDeliveryDate(days: number): string {
  const dt = new Date(Date.now() + Math.max(1, days) * 24 * 60 * 60 * 1000);
  if (days <= 1) return 'Tomorrow';
  return dt.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
}

function buildDynamicFaqs(product: ProductDoc, returnDays: number): ProductFaqItem[] {
  if (Array.isArray(product.faqs) && product.faqs.length > 0) return product.faqs;
  const cat = product.category;
  if (cat === 'fashion' || cat === 'kids') {
    return [
      { q: 'Is it washable?', a: 'Yes, gentle cold machine wash or hand wash with mild detergent is recommended.' },
      { q: 'What material is it made of?', a: product.specifications?.find((s) => /material|fabric/i.test(s.label))?.value || 'Breathable quality fabric designed for everyday Indian weather.' },
      { q: 'Can I return or exchange size?', a: returnDays > 0 ? `Yes, ${returnDays}-day easy return or size exchange pickup is available.` : 'Check seller return eligibility before ordering.' },
      { q: 'Is COD available?', a: product.codEnabled ? 'Yes, Pay on Delivery (Cash/UPI) is available for eligible PIN codes.' : 'This item accepts prepaid online / ZivkoShop Wallet payment.' },
    ];
  }
  if (cat === 'electronics' || cat === 'mobiles' || cat === 'appliances') {
    return [
      { q: 'Is warranty included?', a: 'Standard manufacturer/seller verification applies with invoice stored in My Orders.' },
      { q: 'What is in the box?', a: 'Main product unit, standard accessories, and ZivkoShop GST/order invoice.' },
      { q: 'Return & replacement window?', a: returnDays > 0 ? `${returnDays} days returnable or replacement if item arrives damaged/defective.` : 'Non-returnable category — inspected prior to dispatch.' },
      { q: 'Can I pay with Wallet?', a: 'Yes, pay 1-tap with ZivkoShop Wallet or split with UPI/COD.' },
    ];
  }
  return [
    { q: 'How fast is delivery?', a: `Typically dispatched within ${product.seller.dispatchHours}h and delivered in ~${product.deliveryDaysDefault} days.` },
    { q: 'Is COD available?', a: product.codEnabled ? 'Yes, Cash/UPI on Delivery is enabled.' : 'Prepaid / Wallet only.' },
    { q: 'What is the return policy?', a: returnDays > 0 ? `${returnDays}-day easy doorstep pickup return.` : 'Non-returnable item.' },
    { q: 'Can I inspect before buying?', a: 'Browse all photos, product videos, specifications, and verified buyer reviews above.' },
  ];
}

function buildDefaultHighlights(product: ProductDoc): string[] {
  if (Array.isArray(product.highlights) && product.highlights.length > 0) return product.highlights;
  const list: string[] = [];
  if (product.shortDescription) list.push(product.shortDescription);
  const specSummary = (product.specifications ?? [])
    .slice(0, 3)
    .map((s) => `${s.label}: ${s.value}`)
    .join(' · ');
  if (specSummary) list.push(specSummary);
  list.push(`Dispatched within ${product.seller.dispatchHours} hours from verified ZivkoShop seller.`);
  list.push(`Protected by ZivkoShop In-App Wallet, UPI, and ${product.codEnabled ? 'Pay on Delivery (COD)' : 'verified online checkout'}.`);
  return list;
}

function buildDefaultHinglishSummary(product: ProductDoc, returnDays: number): string {
  if (product.hinglishSummary && product.hinglishSummary.trim()) return product.hinglishSummary.trim();
  const returnText = returnDays > 0 ? `${returnDays} din aasan return/exchange` : 'verified quality check';
  return `${product.title} — trusted quality aur ${product.codEnabled ? 'COD + ' : ''}ZivkoShop Wallet 1-tap payment ke saath. Approx ${product.deliveryDaysDefault} din mein delivery aur ${returnText} available hai.`;
}

export function ProductDetailView({
  product,
  allProducts,
  locale,
  defaultPincode,
  activeCity,
  wishlisted,
  authToken,
  userProfile,
  onToggleWishlist,
  onBack,
  onSelectProduct,
  onAddToCart,
  onSearchSubmit,
  onOpenLocationPicker,
  onRequireSignIn,
  initialVariantId,
}: ProductDetailViewProps) {
  const initialIdx = initialVariantId
    ? Math.max(0, product.variants.findIndex((v) => v.variantId === initialVariantId))
    : 0;
  const [variantIdx, setVariantIdx] = useState(initialIdx);
  const [slideIdx, setSlideIdx] = useState(0);
  const [activeVideoUrl, setActiveVideoUrl] = useState<string | null>(null);
  const [activeVideoTitle, setActiveVideoTitle] = useState<string>('');
  const [activeVideoPoster, setActiveVideoPoster] = useState<string | undefined>(undefined);
  const [modalVideo, setModalVideo] = useState<{ url: string; title: string; posterUrl?: string } | null>(null);

  const [zoomOpen, setZoomOpen] = useState(false);
  const [zoomScale, setZoomScale] = useState(1);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef<number>(1);

  const [selectedSize, setSelectedSize] = useState(product.variants[initialIdx]?.sizes[0] ?? 'Standard');
  const [selectedQty, setSelectedQty] = useState(1);
  const [unit, setUnit] = useState<'inch' | 'cm'>('inch');
  const [adultGender, setAdultGender] = useState<'men' | 'women'>('men');

  // Sticky top search & section tab nav
  const [searchDraft, setSearchDraft] = useState('');
  const [activeSectionTab, setActiveSectionTab] = useState<'details' | 'explore' | 'reviews' | 'specs'>('details');
  const [showStickyBuyBar, setShowStickyBuyBar] = useState(false);
  const purchaseCtaRef = useRef<HTMLDivElement | null>(null);
  const detailsRef = useRef<HTMLDivElement | null>(null);
  const specsRef = useRef<HTMLElement | null>(null);
  const exploreRef = useRef<HTMLElement | null>(null);
  const reviewsRef = useRef<HTMLElement | null>(null);

  // Rich accordions & toggles
  const [highlightsOpen, setHighlightsOpen] = useState(true);
  const [summaryLang, setSummaryLang] = useState<'en' | 'hinglish'>(locale === 'hi' ? 'hinglish' : 'en');
  const [activeFaqIdx, setActiveFaqIdx] = useState<number | null>(0);
  const [specsOpen, setSpecsOpen] = useState(true);
  const [brandOpen, setBrandOpen] = useState(false);
  const [shareNotice, setShareNotice] = useState<string | null>(null);

  // Live wallet balance for offer banner & 1-tap Wallet Buy
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  useEffect(() => {
    if (!authToken || !userProfile) {
      setWallet(null);
      return;
    }
    let cancelled = false;
    fetch('/api/wallet', { headers: { Authorization: `Bearer ${authToken}` } })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { wallet?: WalletSummary } | null) => {
        if (!cancelled && d?.wallet) setWallet(d.wallet);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [authToken, userProfile]);

  // Delivery location checker
  const [showPinEditor, setShowPinEditor] = useState(false);
  const [pinInput, setPinInput] = useState(defaultPincode || '');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinResult, setPinResult] = useState<{
    serviceable: boolean;
    city?: string;
    etaDays?: number;
    message?: string;
  } | null>(null);

  useEffect(() => {
    if (defaultPincode && defaultPincode !== pinInput) {
      setPinInput(defaultPincode);
    }
  }, [defaultPincode]);

  // Bundle ("Frequently bought together") checkboxes
  const bundleExtras = useMemo(
    () =>
      allProducts
        .filter((p) => p.id !== product.id && p.variants.some((v) => v.stock > 0))
        .sort((a, b) => Number(b.category === product.category) - Number(a.category === product.category))
        .slice(0, 2),
    [allProducts, product.id, product.category]
  );
  const [bundleChecked, setBundleChecked] = useState<Record<string, boolean>>({});
  useEffect(() => {
    const init: Record<string, boolean> = { [product.id]: true };
    bundleExtras.forEach((b) => {
      init[b.id] = true;
    });
    setBundleChecked(init);
  }, [product.id, bundleExtras]);

  // Reviews & Q&A (text + star rating saved to server; product media is Seller/Admin only)
  const [extraReviews, setExtraReviews] = useState<ProductReview[]>([]);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewBody, setReviewBody] = useState('');
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewSubmitting, setReviewSubmitting] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const [extraQuestions, setExtraQuestions] = useState<ProductQuestion[]>([]);
  const [questionText, setQuestionText] = useState('');
  const [ratingsVersion, setRatingsVersion] = useState(0);

  useEffect(() => {
    const syncRatings = () => setRatingsVersion((v) => v + 1);
    window.addEventListener(RATINGS_UPDATED_EVENT, syncRatings);
    return () => window.removeEventListener(RATINGS_UPDATED_EVENT, syncRatings);
  }, []);

  // Show sticky bottom "Add to Cart" bar when scrolled past main buy buttons
  useEffect(() => {
    const el = purchaseCtaRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        setShowStickyBuyBar(!entry.isIntersecting && entry.boundingClientRect.top < 0);
      },
      { threshold: 0.05 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const touchStartX = useRef<number | null>(null);
  const swatchRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const variant = product.variants[variantIdx] ?? product.variants[0];
  const slides = variant.gallery;
  const activeSlide = slides[slideIdx] ?? slides[0];
  const discountPct = Math.max(0, Math.round(((variant.mrp - variant.price) / variant.mrp) * 100));
  const outOfStockCount = product.variants.filter((v) => v.stock <= 0).length;

  const returnDays =
    typeof product.returnPolicyDays === 'number'
      ? product.returnPolicyDays
      : Math.max(0, Math.round((product.returnWindowHours || 72) / 24));
  const freeDelivery =
    typeof product.freeDeliveryEligible === 'boolean'
      ? product.freeDeliveryEligible
      : variant.price >= 499;
  const deliveryFeeText = freeDelivery
    ? 'FREE Delivery'
    : `₹${product.deliveryChargeOverride ?? 49} Delivery`;

  const highlights = useMemo(() => buildDefaultHighlights(product), [product]);
  const faqs = useMemo(() => buildDynamicFaqs(product, returnDays), [product, returnDays]);
  const hinglishSummary = useMemo(
    () => buildDefaultHinglishSummary(product, returnDays),
    [product, returnDays]
  );

  // Merge Seller/Admin product videos + walkthrough + customer review videos
  const allReviews = useMemo(() => {
    const orderRevs: ProductReview[] = getProductRatingsList(product.id).map((r) => ({
      id: `order-rating-${r.orderId}-${r.productId}`,
      author: 'Verified Buyer',
      rating: r.stars,
      title: r.stars >= 4 ? 'Verified Purchase Rating' : 'Customer Feedback',
      body: r.comment || `Rated ${r.stars}/5 after delivery.`,
      date: r.ratedAt.slice(0, 10),
      variantLabel: r.variantLabel || r.sku || 'Order item',
      verifiedPurchase: true,
      hasPhoto: false,
    }));
    const seen = new Set<string>();
    return [...extraReviews, ...orderRevs, ...product.reviews].filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }, [extraReviews, product.id, product.reviews, ratingsVersion]);

  const combinedVideos = useMemo<ProductVideo[]>(() => {
    const list: ProductVideo[] = [];
    if (Array.isArray(product.productVideos)) {
      list.push(...product.productVideos);
    }
    if (
      product.walkthroughVideoTitle &&
      !list.some((v) => v.title === product.walkthroughVideoTitle)
    ) {
      list.push({
        id: `walkthrough-${product.id}`,
        title: product.walkthroughVideoTitle,
        url: '',
        posterUrl: product.walkthroughVideoPosterUrl || slides[0]?.imageUrl,
        durationLabel: product.walkthroughVideoDurationMin
          ? `${product.walkthroughVideoDurationMin}m`
          : `${variant.videoDurationSec}s`,
        kind: 'demo',
        source: 'seller',
      });
    }
    allReviews.forEach((rev) => {
      (rev.videos ?? []).forEach((rv, i) => {
        list.push({
          id: `revvid-${rev.id}-${i}`,
          title: rv.title || `${rev.author}'s Review Video`,
          url: rv.url,
          posterUrl: rv.posterUrl || rev.photos?.[0] || slides[0]?.imageUrl,
          kind: 'review',
          source: 'customer',
          author: rev.author,
        });
      });
    });
    return list;
  }, [product, slides, variant.videoDurationSec, allReviews]);

  const heroPrimaryVideo = combinedVideos[0] ?? null;

  const starBreakdown = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    allReviews.forEach((r) => {
      const idx = Math.min(5, Math.max(1, Math.round(r.rating))) - 1;
      counts[idx] += 1;
    });
    const total = allReviews.length || 1;
    return [5, 4, 3, 2, 1].map((stars) => ({
      stars,
      count: counts[stars - 1],
      pct: Math.round((counts[stars - 1] / total) * 100),
    }));
  }, [allReviews]);

  const liveRating = useMemo(
    () => computeLiveProductRating(product),
    [product, ratingsVersion]
  );

  const similarProducts = useMemo(
    () =>
      allProducts
        .filter((p) => p.id !== product.id)
        .sort(
          (a, b) =>
            Number(b.category === product.category) - Number(a.category === product.category)
        )
        .slice(0, 8),
    [allProducts, product]
  );

  const allQuestions = [...extraQuestions, ...product.questions];

  const bundleItems = useMemo(() => {
    const list: Array<{ product: ProductDoc; variantId: string; size: string; price: number }> = [
      {
        product,
        variantId: variant.variantId,
        size: selectedSize,
        price: variant.price,
      },
    ];
    bundleExtras.forEach((bp) => {
      const bv = bp.variants.find((v) => v.stock > 0) ?? bp.variants[0];
      if (!bv) return;
      list.push({
        product: bp,
        variantId: bv.variantId,
        size: bv.sizes[0] ?? 'Standard',
        price: bv.price,
      });
    });
    return list;
  }, [product, variant, selectedSize, bundleExtras]);

  const selectedBundleItems = bundleItems.filter((b) => bundleChecked[b.product.id] !== false);
  const bundleTotal = selectedBundleItems.reduce((sum, b) => sum + b.price, 0);

  const combinedSpecs = useMemo(() => {
    const base = Array.isArray(product.specifications) ? [...product.specifications] : [];
    if (product.chart.chartType === 'general_specs') {
      product.chart.specs.forEach((s) => {
        if (!base.some((b) => b.label.toLowerCase() === s.label.toLowerCase())) {
          base.push(s);
        }
      });
    }
    if (!base.some((b) => /brand/i.test(b.label))) {
      base.unshift({ label: 'Brand', value: product.brand || 'ZivkoShop' });
    }
    if (!base.some((b) => /sku/i.test(b.label))) {
      base.push({ label: 'SKU', value: variant.sku });
    }
    if (!base.some((b) => /return/i.test(b.label))) {
      base.push({
        label: 'Return Policy',
        value: returnDays > 0 ? `${returnDays} days returnable` : 'Non-returnable',
      });
    }
    return base;
  }, [product, variant.sku, returnDays]);

  const handleCheckPincode = async () => {
    const clean = pinInput.replace(/\D/g, '').slice(0, 6);
    if (clean.length !== 6) {
      setPinResult({ serviceable: false, message: UNSERVICEABLE_AREA_MESSAGE });
      return;
    }
    setPinBusy(true);
    try {
      const res = await fetch('/api/pincode/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pincode: clean, subtotal: variant.price }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        serviceable?: boolean;
        city?: string;
        etaDays?: number;
        message?: string;
      };
      if (res.ok && data.serviceable) {
        setPinResult({ serviceable: true, city: data.city, etaDays: data.etaDays });
        setShowPinEditor(false);
      } else {
        setPinResult({ serviceable: false, message: data.message || UNSERVICEABLE_AREA_MESSAGE });
      }
    } catch {
      setPinResult({ serviceable: false, message: UNSERVICEABLE_AREA_MESSAGE });
    } finally {
      setPinBusy(false);
    }
  };

  const handleShare = async () => {
    playClickBeep();
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const shareData = {
      title: product.title,
      text: `${product.title} — ₹${variant.price.toLocaleString('en-IN')} on ZivkoShop`,
      url,
    };
    try {
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share(shareData);
        return;
      }
    } catch {
      // Fallback to clipboard
    }
    try {
      await navigator.clipboard?.writeText(`${shareData.text} ${url}`);
      setShareNotice(locale === 'hi' ? 'लिंक कॉपी हो गया' : 'Link copied');
    } catch {
      setShareNotice(locale === 'hi' ? 'शेयर तैयार' : 'Ready to share');
    }
    window.setTimeout(() => setShareNotice(null), 2000);
  };

  const scrollToSection = (key: 'details' | 'explore' | 'reviews' | 'specs') => {
    playClickBeep();
    setActiveSectionTab(key);
    const target =
      key === 'details'
        ? detailsRef.current
        : key === 'specs'
        ? specsRef.current
        : key === 'explore'
        ? exploreRef.current
        : reviewsRef.current;
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSwatchSelect = (idx: number) => {
    setVariantIdx(idx);
    setSlideIdx(0);
    setActiveVideoUrl(null);
    setSelectedSize(product.variants[idx]?.sizes[0] ?? 'Standard');
  };

  const handleSwatchKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    const total = product.variants.length;
    if (total <= 1) return;
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') nextIdx = (idx + 1) % total;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') nextIdx = (idx - 1 + total) % total;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = total - 1;
    if (nextIdx !== null) {
      e.preventDefault();
      handleSwatchSelect(nextIdx);
      swatchRefs.current[nextIdx]?.focus();
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    touchStartX.current = e.touches[0].clientX;
  };
  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX.current === null) return;
    const dx = e.changedTouches[0].clientX - touchStartX.current;
    if (Math.abs(dx) > 40) {
      setActiveVideoUrl(null);
      if (dx < 0) setSlideIdx((s) => (s + 1) % slides.length);
      else setSlideIdx((s) => (s - 1 + slides.length) % slides.length);
    }
    touchStartX.current = null;
  };

  // Pinch-to-zoom lightbox touch handlers
  const handleZoomTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartScaleRef.current = zoomScale;
    }
  };
  const handleZoomTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = Math.min(4, Math.max(1, pinchStartScaleRef.current * (dist / pinchStartDistRef.current)));
      setZoomScale(next);
    }
  };
  const handleZoomTouchEnd = () => {
    pinchStartDistRef.current = null;
  };

  const submitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError(null);
    setReviewMsg(null);
    if (!reviewTitle.trim() || !reviewBody.trim()) {
      setReviewError('Please enter both a review headline and comment.');
      return;
    }
    if (!authToken || !userProfile) {
      setReviewError(
        locale === 'hi'
          ? 'सत्यापित समीक्षा सहेजने के लिए Google से साइन इन करें।'
          : 'Please sign in with Google to save your review.'
      );
      onRequireSignIn?.();
      return;
    }
    setReviewSubmitting(true);
    try {
      const res = await fetch(`/api/products/${encodeURIComponent(product.id)}/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          rating: reviewRating,
          title: reviewTitle.trim(),
          body: reviewBody.trim(),
          variantLabel: `${variant.colorName} · ${selectedSize}`,
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { review?: ProductReview; error?: string };
      if (!res.ok || !d.review) {
        setReviewError(d.error || 'Could not submit review.');
        return;
      }
      playConfirmBeep();
      setExtraReviews((prev) => [d.review!, ...prev]);
      setReviewTitle('');
      setReviewBody('');
      setReviewMsg(locale === 'hi' ? 'आपकी समीक्षा सेव हो गई!' : 'Thank you — your review is live.');
    } catch {
      setReviewError('Network error submitting review.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const submitQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!questionText.trim()) return;
    if (authToken && userProfile) {
      try {
        const res = await fetch(`/api/products/${encodeURIComponent(product.id)}/questions`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ question: questionText.trim() }),
        });
        const d = (await res.json().catch(() => ({}))) as { question?: ProductQuestion };
        if (res.ok && d.question) {
          setExtraQuestions((prev) => [d.question!, ...prev]);
          setQuestionText('');
          return;
        }
      } catch {
        // Fall through to local append only on transient failure
      }
    }
    setExtraQuestions((prev) => [
      {
        id: `q-local-${Date.now()}`,
        askedBy: userProfile?.name || 'You',
        question: questionText.trim(),
        date: new Date().toISOString().slice(0, 10),
      },
      ...prev,
    ]);
    setQuestionText('');
  };

  const isLightHex = (hex: string) => {
    const clean = hex.replace('#', '');
    if (clean.length !== 6) return false;
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return (r * 299 + g * 587 + b * 114) / 1000 > 195;
  };

  const displayedCity = pinResult?.serviceable
    ? pinResult.city || activeCity || 'India'
    : activeCity || (defaultPincode ? `PIN ${defaultPincode}` : 'Select area');
  const displayedPin = pinResult?.serviceable ? pinInput : defaultPincode;
  const etaDays = pinResult?.etaDays ?? product.deliveryDaysDefault;

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-28 sm:pb-16 pt-3 space-y-6">
      {/* Top Bar: Back + Search + SKU */}
      <div className="flex items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to Store"
          className="inline-flex items-center gap-1.5 min-h-[40px] px-3 rounded-lg border zk-border zk-surface text-xs sm:text-sm font-semibold hover:bg-black/5 dark:hover:bg-white/10 shrink-0 whitespace-nowrap"
        >
          <ArrowLeft className="w-4 h-4" />
          <span className="hidden sm:inline">{locale === 'hi' ? 'वापस' : 'Back'}</span>
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (searchDraft.trim() && onSearchSubmit) {
              onSearchSubmit(searchDraft.trim());
            }
          }}
          className="flex-1 relative min-w-0"
        >
          <Search className="w-4 h-4 zk-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchDraft}
            onChange={(e) => setSearchDraft(e.target.value)}
            placeholder={locale === 'hi' ? 'ZivkoShop पर उत्पाद खोजें…' : 'Search products on ZivkoShop…'}
            className="w-full min-h-[40px] pl-9 pr-3 rounded-lg border zk-border zk-surface text-xs sm:text-sm"
          />
        </form>

        <span className="hidden md:inline text-xs font-mono-num zk-muted whitespace-nowrap shrink-0">
          SKU {variant.sku}
        </span>
      </div>

      {/* Sticky Section Tabs */}
      <nav
        aria-label="Product sections"
        className="sticky top-[56px] sm:top-[64px] z-20 -mx-4 px-4 sm:mx-0 sm:px-0 bg-[var(--zk-bg)]/95 backdrop-blur border-b zk-border"
      >
        <div className="flex items-center gap-5 overflow-x-auto no-scrollbar">
          {(
            [
              { key: 'details', label: locale === 'hi' ? 'विवरण' : 'Details' },
              { key: 'specs', label: locale === 'hi' ? 'स्पेसिफिकेशन' : 'Specifications' },
              { key: 'explore', label: locale === 'hi' ? 'और देखें' : 'Explore' },
              { key: 'reviews', label: `${locale === 'hi' ? 'समीक्षा' : 'Reviews'} (${allReviews.length})` },
            ] as const
          ).map((tab) => {
            const active = activeSectionTab === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                onClick={() => scrollToSection(tab.key)}
                className={`py-2.5 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  active
                    ? 'border-[var(--zk-primary)] zk-primary-text'
                    : 'border-transparent zk-muted hover:zk-text'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Main Split: Sticky Gallery Left + Contiguous Purchase Module Right */}
      <div ref={detailsRef} className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start scroll-mt-28">
        {/* Left: Hero Media Carousel + Thumbnails + Swatches */}
        <div className="lg:col-span-7 space-y-4">
          <div
            className="relative aspect-[4/3] w-full rounded-2xl overflow-hidden border zk-border zk-surface group"
            onTouchStart={handleTouchStart}
            onTouchEnd={handleTouchEnd}
          >
            {activeVideoUrl !== null ? (
              activeVideoUrl ? (
                <div className="relative w-full h-full bg-black flex flex-col">
                  <video
                    src={activeVideoUrl}
                    poster={activeVideoPoster}
                    controls
                    playsInline
                    autoPlay
                    className="w-full h-full object-contain"
                  />
                  <button
                    type="button"
                    onClick={() => setActiveVideoUrl(null)}
                    className="absolute top-3 left-3 px-3 py-1.5 rounded-lg bg-white/90 text-slate-900 text-xs font-semibold"
                  >
                    Back to Photos
                  </button>
                </div>
              ) : (
                <div className="relative w-full h-full bg-slate-950 text-white flex flex-col items-center justify-center p-6 text-center gap-3 overflow-hidden">
                  {activeVideoPoster && (
                    <img
                      src={activeVideoPoster}
                      alt={activeVideoTitle}
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover opacity-35"
                    />
                  )}
                  <div className="relative z-10 w-14 h-14 rounded-full bg-white/20 backdrop-blur-sm flex items-center justify-center">
                    <Play className="w-7 h-7 fill-current" />
                  </div>
                  <div className="relative z-10 font-display font-bold text-base">
                    {activeVideoTitle || product.title}
                  </div>
                  <div className="relative z-10 text-xs text-white/80">
                    Walkthrough preview · {variant.colorName}
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveVideoUrl(null)}
                    className="relative z-10 mt-1 px-4 py-2 rounded-lg bg-white text-slate-900 text-xs font-semibold"
                  >
                    Back to Photo Gallery
                  </button>
                </div>
              )
            ) : (
              <div
                onClick={() => {
                  setLightboxImageUrl(activeSlide.imageUrl || null);
                  setZoomScale(1);
                  setZoomOpen(true);
                }}
                className="w-full h-full cursor-zoom-in"
              >
                <ProductVisual
                  imageUrl={activeSlide.imageUrl}
                  alt={`${product.title} - ${variant.colorName} - ${activeSlide.caption}`}
                  category={product.category}
                  colorHex={activeSlide.accentTintHex ?? variant.colorHex}
                  patternStyle={activeSlide.patternStyle}
                  slideKind={activeSlide.kind}
                  caption={`${activeSlide.caption} (${slideIdx + 1}/${slides.length})`}
                />
              </div>
            )}

            {/* Top-left counter */}
            <div className="absolute top-3 left-3 text-[11px] font-mono-num bg-white/90 dark:bg-slate-900/90 px-2.5 py-1 rounded-md border zk-border">
              {activeVideoUrl !== null
                ? activeVideoTitle || 'Video'
                : `${slideIdx + 1} / ${slides.length}`}
            </div>

            {/* Top-right Actions: Zoom, Wishlist, Share */}
            <div className="absolute top-3 right-3 flex items-center gap-1.5">
              {activeVideoUrl === null && (
                <button
                  type="button"
                  onClick={() => {
                    setLightboxImageUrl(activeSlide.imageUrl || null);
                    setZoomScale(1);
                    setZoomOpen(true);
                  }}
                  aria-label="Zoom image"
                  className="w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border zk-border flex items-center justify-center hover:scale-105 transition-transform"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => onToggleWishlist(product.id)}
                aria-label="Save to wishlist"
                className="w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border zk-border flex items-center justify-center hover:scale-105 transition-transform"
              >
                <Heart className={`w-4 h-4 ${wishlisted ? 'fill-rose-500 text-rose-500' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => void handleShare()}
                aria-label="Share product"
                className="w-10 h-10 rounded-full bg-white/90 dark:bg-slate-900/90 border zk-border flex items-center justify-center hover:scale-105 transition-transform"
              >
                <Share2 className="w-4 h-4" />
              </button>
            </div>

            {shareNotice && (
              <div className="absolute bottom-10 right-3 px-2.5 py-1 rounded-md bg-slate-900 text-white text-[11px] font-semibold">
                {shareNotice}
              </div>
            )}

            {/* Arrows & Pagination Dots */}
            {activeVideoUrl === null && slides.length > 1 && (
              <>
                <button
                  type="button"
                  onClick={() => setSlideIdx((s) => (s - 1 + slides.length) % slides.length)}
                  aria-label="Previous photo"
                  className="absolute left-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/85 dark:bg-slate-900/85 border zk-border flex items-center justify-center"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSlideIdx((s) => (s + 1) % slides.length)}
                  aria-label="Next photo"
                  className="absolute right-3 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/85 dark:bg-slate-900/85 border zk-border flex items-center justify-center"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
                <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-1.5 bg-black/35 backdrop-blur-sm px-2.5 py-1 rounded-full">
                  {slides.map((_, i) => (
                    <button
                      key={`dot-${i}`}
                      type="button"
                      aria-label={`Go to image ${i + 1}`}
                      onClick={() => setSlideIdx(i)}
                      className={`h-1.5 rounded-full transition-all ${
                        i === slideIdx ? 'w-5 bg-white' : 'w-1.5 bg-white/55'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>

          {/* Thumbnail Strip (Photos + Video Thumbnail with Play badge) */}
          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
            {slides.map((slide, idx) => {
              const active = activeVideoUrl === null && idx === slideIdx;
              return (
                <button
                  key={`${slide.index}-${idx}`}
                  type="button"
                  onClick={() => {
                    setActiveVideoUrl(null);
                    setSlideIdx(idx);
                  }}
                  aria-label={`Photo ${idx + 1}: ${slide.caption}`}
                  className={`relative shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 transition-colors ${
                    active ? 'border-[var(--zk-primary)]' : 'zk-border opacity-80 hover:opacity-100'
                  }`}
                >
                  <ProductVisual
                    imageUrl={slide.imageUrl}
                    alt={slide.caption}
                    category={product.category}
                    colorHex={slide.accentTintHex ?? variant.colorHex}
                    patternStyle={slide.patternStyle}
                    slideKind={slide.kind}
                  />
                </button>
              );
            })}
            {heroPrimaryVideo && (
              <button
                type="button"
                onClick={() => {
                  setActiveVideoTitle(heroPrimaryVideo.title);
                  setActiveVideoPoster(heroPrimaryVideo.posterUrl || slides[0]?.imageUrl);
                  setActiveVideoUrl(heroPrimaryVideo.url || '');
                }}
                aria-label={`Play video: ${heroPrimaryVideo.title}`}
                className={`relative shrink-0 w-16 h-16 rounded-xl overflow-hidden border-2 bg-slate-900 text-white flex items-center justify-center ${
                  activeVideoUrl !== null ? 'border-[var(--zk-primary)]' : 'zk-border'
                }`}
              >
                {heroPrimaryVideo.posterUrl && (
                  <img
                    src={heroPrimaryVideo.posterUrl}
                    alt={heroPrimaryVideo.title}
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover opacity-55"
                  />
                )}
                <span className="relative z-10 w-7 h-7 rounded-full bg-black/75 flex items-center justify-center">
                  <Play className="w-3.5 h-3.5 fill-white text-white ml-0.5" />
                </span>
              </button>
            )}
            {product.model3dUrl && /^https:\/\//i.test(product.model3dUrl) && (
              <a
                href={product.model3dUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="shrink-0 px-3 h-16 rounded-xl border-2 zk-border zk-surface-alt flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold zk-primary-text"
              >
                <Box className="w-4 h-4" />
                <span className="inline-flex items-center gap-0.5 whitespace-nowrap">
                  3D <ExternalLink className="w-2.5 h-2.5" />
                </span>
              </a>
            )}
          </div>

          {/* Color & Design Swatch Selector */}
          <div className="pt-2 border-t zk-border space-y-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div>
                <span className="zk-muted">{locale === 'hi' ? 'रंग:' : 'Color:'} </span>
                <span className="font-semibold">
                  {locale === 'hi' ? variant.colorNameHi : variant.colorName}
                </span>
              </div>
              <span className="font-mono-num zk-muted">
                {product.variants.length} {locale === 'hi' ? 'विकल्प' : 'options'}
                {outOfStockCount > 0 ? ` · ${outOfStockCount} sold out` : ''}
              </span>
            </div>
            {product.variants.length > 1 && (
              <div
                role="radiogroup"
                aria-label="Select color"
                className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-6 gap-2"
              >
                {product.variants.map((v, idx) => {
                  const selected = idx === variantIdx;
                  const soldOut = v.stock <= 0;
                  const light = isLightHex(v.colorHex);
                  return (
                    <button
                      key={v.variantId}
                      ref={(el) => {
                        swatchRefs.current[idx] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => handleSwatchSelect(idx)}
                      onKeyDown={(e) => handleSwatchKeyDown(e, idx)}
                      className={`p-2 rounded-xl border-2 text-left transition-colors ${
                        selected ? 'border-[var(--zk-primary)] zk-surface' : 'zk-border zk-surface-alt'
                      } ${soldOut ? 'opacity-65' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1">
                        <span
                          className={`w-6 h-6 rounded-full border flex items-center justify-center ${
                            light ? 'border-slate-400' : 'border-black/20'
                          }`}
                          style={{ backgroundColor: v.colorHex }}
                        >
                          {selected && !soldOut && (
                            <Check className={`w-3 h-3 stroke-[3] ${light ? 'text-slate-900' : 'text-white'}`} />
                          )}
                        </span>
                        {v.gallery[0]?.imageUrl && (
                          <img
                            src={v.gallery[0].imageUrl}
                            alt=""
                            aria-hidden="true"
                            referrerPolicy="no-referrer"
                            className="w-6 h-6 rounded object-cover"
                          />
                        )}
                      </div>
                      <div className="text-[11px] font-semibold truncate">
                        {locale === 'hi' ? v.colorNameHi : v.colorName}
                      </div>
                      <div className="text-[10px] font-mono-num zk-muted">
                        {soldOut ? 'Sold out' : `₹${v.price.toLocaleString('en-IN')}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Contiguous Purchase Module */}
        <div className="lg:col-span-5 lg:sticky lg:top-28 space-y-4">
          <div className="rounded-2xl border zk-border zk-surface p-5 space-y-4">
            {/* Brand · Rating · Bought in past month (clean unboxed text) */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs zk-muted">
                <span className="font-semibold zk-primary-text">{product.brand || 'ZivkoShop'}</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => scrollToSection('reviews')}
                  className="inline-flex items-center gap-1 font-mono-num font-semibold zk-text hover:underline"
                >
                  <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                  {liveRating.average.toFixed(1)}
                  <span className="zk-muted font-normal">({liveRating.count.toLocaleString('en-IN')})</span>
                </button>
                {product.boughtPastMonthLabel && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{product.boughtPastMonthLabel}</span>
                  </>
                )}
              </div>
              <h1 className="font-display font-bold text-xl sm:text-2xl leading-snug text-balance">
                {locale === 'hi' ? product.titleHi : product.title}
              </h1>
            </div>

            {/* Price Block */}
            <div className="space-y-0.5 pt-1 border-t zk-border">
              <div className="flex items-baseline gap-2.5 flex-wrap pt-2">
                {discountPct > 0 && (
                  <span className="text-lg font-bold text-rose-600 dark:text-rose-400 font-mono-num">
                    −{discountPct}%
                  </span>
                )}
                <span className="font-display font-extrabold text-3xl font-mono-num">
                  ₹{variant.price.toLocaleString('en-IN')}
                </span>
                {variant.mrp > variant.price && (
                  <span className="text-sm line-through zk-muted font-mono-num">
                    MRP ₹{variant.mrp.toLocaleString('en-IN')}
                  </span>
                )}
              </div>
              <div className="text-[11px] zk-muted">Inclusive of all taxes</div>
            </div>

            {/* ZivkoShop In-App Wallet Offer Banner */}
            <div className="rounded-xl border border-emerald-300/80 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 space-y-0.5">
                <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200 flex items-center gap-1.5">
                  <Wallet className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {wallet
                      ? `Wallet Balance: ₹${wallet.balance.toLocaleString('en-IN')}`
                      : 'Pay with ZivkoShop Wallet'}
                  </span>
                </div>
                <div className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
                  1-tap instant checkout or partial split with COD/UPI
                </div>
              </div>
              <button
                type="button"
                disabled={variant.stock <= 0}
                onClick={() => {
                  playClickBeep();
                  onAddToCart(product.id, variant.variantId, selectedSize, true, selectedQty);
                }}
                className="min-h-[34px] px-3 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                1-Tap Wallet Buy
              </button>
            </div>

            {/* Dynamic Delivery Location Bar */}
            <div className="rounded-xl border zk-border zk-surface-alt px-3.5 py-2.5 space-y-2 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-start gap-2 min-w-0">
                  <MapPin className="w-4 h-4 zk-primary-text shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      Delivering to {displayedCity}
                      {displayedPin ? ` ${displayedPin}` : ''}
                    </div>
                    <div className="text-[11px] zk-muted">
                      {freeDelivery ? 'FREE delivery' : `Delivery ₹${product.deliveryChargeOverride ?? 49}`} by{' '}
                      <strong className="zk-text">{formatDeliveryDate(etaDays)}</strong>
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (onOpenLocationPicker) {
                      onOpenLocationPicker();
                    } else {
                      setShowPinEditor((v) => !v);
                    }
                  }}
                  className="text-[11px] font-semibold zk-primary-text hover:underline whitespace-nowrap shrink-0"
                >
                  Update location
                </button>
              </div>
              {showPinEditor && (
                <div className="flex gap-2 pt-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pinInput}
                    onChange={(e) => {
                      setPinInput(e.target.value.replace(/\D/g, '').slice(0, 6));
                      setPinResult(null);
                    }}
                    placeholder="Enter 6-digit PIN"
                    className="flex-1 min-h-[34px] px-2.5 rounded-lg border zk-border zk-surface text-xs font-mono-num"
                  />
                  <button
                    type="button"
                    disabled={pinBusy}
                    onClick={() => void handleCheckPincode()}
                    className="min-h-[34px] px-3 rounded-lg zk-primary-bg text-xs font-semibold"
                  >
                    {pinBusy ? '…' : 'Check'}
                  </button>
                </div>
              )}
              {pinResult && !pinResult.serviceable && (
                <div className="text-[11px] text-rose-700 dark:text-rose-300 font-medium">
                  {pinResult.message || UNSERVICEABLE_AREA_MESSAGE}
                </div>
              )}
            </div>

            {/* Size Picker */}
            {variant.sizes.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">
                    {locale === 'hi' ? 'साइज़:' : 'Size:'} <span className="font-normal zk-muted">{selectedSize}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => scrollToSection('specs')}
                    className="zk-primary-text font-medium inline-flex items-center gap-1 hover:underline"
                  >
                    <Ruler className="w-3.5 h-3.5" />
                    <span>{t(locale, 'sizeChart')}</span>
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {variant.sizes.map((sz) => {
                    const active = selectedSize === sz;
                    return (
                      <button
                        key={sz}
                        type="button"
                        onClick={() => setSelectedSize(sz)}
                        className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap ${
                          active ? 'zk-primary-bg border-transparent' : 'zk-border zk-surface-alt'
                        }`}
                      >
                        {sz}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* In Stock & Quantity Selector Dropdown */}
            <div className="flex items-center justify-between gap-3 pt-1">
              <div className={`text-sm font-semibold ${variant.stock > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-rose-600'}`}>
                {variant.stock > 0 ? `In stock (${variant.stock} left)` : t(locale, 'outOfStock')}
              </div>
              {variant.stock > 0 && (
                <label className="inline-flex items-center gap-2 text-xs font-semibold">
                  <span className="zk-muted">Qty:</span>
                  <select
                    value={selectedQty}
                    onChange={(e) => setSelectedQty(Math.max(1, Math.min(10, Number(e.target.value))))}
                    className="min-h-[36px] px-2.5 rounded-lg border zk-border zk-surface-alt text-xs font-mono-num font-bold"
                  >
                    {Array.from({ length: Math.min(10, Math.max(1, variant.stock)) }, (_, i) => i + 1).map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </select>
                </label>
              )}
            </div>

            {/* Primary Purchase CTAs */}
            <div ref={purchaseCtaRef} className="space-y-2.5">
              <button
                type="button"
                disabled={variant.stock <= 0}
                onClick={() => onAddToCart(product.id, variant.variantId, selectedSize, false, selectedQty)}
                className="w-full min-h-[46px] rounded-xl border-2 border-[var(--zk-primary)] zk-primary-text font-bold text-sm flex items-center justify-center gap-2 disabled:opacity-45 hover:bg-black/[0.03] dark:hover:bg-white/[0.05] transition-colors"
              >
                <ShoppingCart className="w-4 h-4" />
                <span>{variant.stock <= 0 ? t(locale, 'outOfStock') : t(locale, 'addToCart')}</span>
              </button>
              <button
                type="button"
                disabled={variant.stock <= 0}
                onClick={() => onAddToCart(product.id, variant.variantId, selectedSize, true, selectedQty)}
                className="w-full min-h-[46px] rounded-xl zk-primary-bg font-bold text-sm disabled:opacity-45 transition-colors"
              >
                {variant.stock <= 0 ? t(locale, 'outOfStock') : t(locale, 'buyNow')}
              </button>
              <button
                type="button"
                onClick={() => onToggleWishlist(product.id)}
                className="w-full min-h-[40px] rounded-xl border zk-border zk-surface-alt text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <Heart className={`w-3.5 h-3.5 ${wishlisted ? 'fill-rose-500 text-rose-500' : ''}`} />
                <span>{wishlisted ? 'Saved to Wish List' : 'Add to Wish List'}</span>
              </button>
            </div>

            {/* Shop with confidence Trust Icons */}
            <div className="pt-3 border-t zk-border space-y-2">
              <div className="text-xs font-semibold">Shop with confidence</div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                {[
                  { Icon: Wallet, label: product.codEnabled ? 'Pay on Delivery' : 'Online Pay' },
                  { Icon: RotateCcw, label: returnDays > 0 ? `${returnDays} Days Return` : 'Non-returnable' },
                  { Icon: ShieldCheck, label: 'ZivkoShop Delivered' },
                  { Icon: Truck, label: deliveryFeeText },
                ].map(({ Icon, label }) => (
                  <div key={label} className="p-2 rounded-lg zk-surface-alt flex flex-col items-center gap-1">
                    <Icon className="w-4 h-4 zk-primary-text" />
                    <span className="text-[10px] font-medium leading-tight">{label}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Seller Summary Line */}
          <div className="px-4 py-3 rounded-xl border zk-border zk-surface flex items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2.5 min-w-0">
              <Store className="w-4 h-4 zk-primary-text shrink-0" />
              <span className="truncate">
                Sold by <strong>{product.seller.name}</strong> · Dispatched in {product.seller.dispatchHours}h
              </span>
            </div>
            <span className="inline-flex items-center gap-1 font-mono-num font-semibold shrink-0">
              <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
              {product.seller.rating.toFixed(1)}
            </span>
          </div>
        </div>
      </div>

      {/* Top Highlights (Collapsible) + Hinglish/English Toggle + Quick FAQ Chips */}
      <section className="border-t zk-border pt-6 space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-7 space-y-3">
            <button
              type="button"
              onClick={() => setHighlightsOpen((v) => !v)}
              className="w-full flex items-center justify-between gap-2 text-left"
            >
              <h2 className="font-display font-bold text-lg">Top highlights</h2>
              {highlightsOpen ? <ChevronUp className="w-5 h-5 zk-muted" /> : <ChevronDown className="w-5 h-5 zk-muted" />}
            </button>
            {highlightsOpen && (
              <ul className="space-y-2 text-sm leading-relaxed">
                {highlights.map((h, i) => (
                  <li key={`hl-${i}`} className="flex items-start gap-2.5">
                    <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-1" />
                    <span>{h}</span>
                  </li>
                ))}
              </ul>
            )}

            {/* Hinglish / English Summary Toggle */}
            <div className="rounded-xl border zk-border zk-surface p-4 space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="text-xs font-semibold flex items-center gap-1.5">
                  <Languages className="w-4 h-4 zk-primary-text" />
                  <span>{summaryLang === 'hinglish' ? 'Aapke liye Hinglish mein' : 'Product Summary'}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSummaryLang((l) => (l === 'hinglish' ? 'en' : 'hinglish'))}
                  className="text-xs font-semibold zk-primary-text hover:underline"
                >
                  {summaryLang === 'hinglish' ? 'See in English' : 'Aapke liye Hinglish mein'}
                </button>
              </div>
              <p className="text-sm zk-muted leading-relaxed">
                {summaryLang === 'hinglish'
                  ? hinglishSummary
                  : product.shortDescription || highlights[0]}
              </p>
            </div>
          </div>

          {/* Dynamic Quick FAQ Chips */}
          <div className="lg:col-span-5 space-y-3">
            <h3 className="font-display font-bold text-base">Quick answers</h3>
            <div className="flex flex-wrap gap-2">
              {faqs.map((faq, idx) => {
                const active = activeFaqIdx === idx;
                return (
                  <button
                    key={faq.q}
                    type="button"
                    onClick={() => setActiveFaqIdx(active ? null : idx)}
                    className={`px-3 py-2 rounded-lg border text-xs font-semibold text-left transition-colors ${
                      active ? 'zk-primary-bg border-transparent' : 'zk-border zk-surface hover:border-[var(--zk-primary)]'
                    }`}
                  >
                    {faq.q}
                  </button>
                );
              })}
            </div>
            {activeFaqIdx !== null && faqs[activeFaqIdx] && (
              <div className="rounded-xl border zk-border zk-surface-alt p-3.5 text-sm leading-relaxed">
                <div className="font-semibold text-xs mb-1">{faqs[activeFaqIdx].q}</div>
                <div className="zk-muted">{faqs[activeFaqIdx].a}</div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Product Specifications & About the Brand Accordions + Size Chart */}
      <section ref={specsRef} id="size-chart-section" className="border-t zk-border pt-6 space-y-4 scroll-mt-28">
        <div className="rounded-2xl border zk-border zk-surface divide-y zk-border overflow-hidden">
          {/* Specifications Accordion */}
          <div>
            <button
              type="button"
              onClick={() => setSpecsOpen((v) => !v)}
              className="w-full px-5 py-4 flex items-center justify-between gap-2 text-left"
            >
              <h2 className="font-display font-bold text-base sm:text-lg">Product specifications</h2>
              {specsOpen ? <ChevronUp className="w-5 h-5 zk-muted" /> : <ChevronDown className="w-5 h-5 zk-muted" />}
            </button>
            {specsOpen && (
              <div className="px-5 pb-5 space-y-5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-8 text-sm">
                  {combinedSpecs.map((sp) => (
                    <div key={sp.label} className="flex justify-between gap-4 py-2 border-b zk-border">
                      <span className="zk-muted">{sp.label}</span>
                      <span className="font-semibold text-right font-mono-num">{sp.value}</span>
                    </div>
                  ))}
                </div>

                {/* Size / Dimension Chart (preserved from existing catalog) */}
                {product.chart.chartType !== 'general_specs' && (
                  <div className="space-y-3 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-sm font-bold flex items-center gap-1.5">
                        <Ruler className="w-4 h-4 zk-primary-text" />
                        <span>{t(locale, 'sizeChart')}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        {product.chart.chartType === 'adult_apparel' && (
                          <div className="flex p-0.5 rounded-lg zk-surface-alt border zk-border">
                            <button type="button" onClick={() => setAdultGender('men')} className={`px-2.5 py-1 rounded text-xs font-semibold ${adultGender === 'men' ? 'zk-primary-bg' : 'zk-muted'}`}>Men</button>
                            <button type="button" onClick={() => setAdultGender('women')} className={`px-2.5 py-1 rounded text-xs font-semibold ${adultGender === 'women' ? 'zk-primary-bg' : 'zk-muted'}`}>Women</button>
                          </div>
                        )}
                        <div className="flex p-0.5 rounded-lg zk-surface-alt border zk-border">
                          <button type="button" onClick={() => setUnit('inch')} className={`px-2.5 py-1 rounded text-xs font-semibold ${unit === 'inch' ? 'zk-primary-bg' : 'zk-muted'}`}>inch</button>
                          <button type="button" onClick={() => setUnit('cm')} className={`px-2.5 py-1 rounded text-xs font-semibold ${unit === 'cm' ? 'zk-primary-bg' : 'zk-muted'}`}>cm</button>
                        </div>
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      {product.chart.chartType === 'kids_apparel' && (
                        <table className="w-full text-sm text-left border-collapse">
                          <thead>
                            <tr className="border-b zk-border text-xs zk-muted">
                              <th className="py-2 px-3">Age</th>
                              <th className="py-2 px-3">Height (cm)</th>
                              <th className="py-2 px-3">Chest ({unit})</th>
                              <th className="py-2 px-3">Length ({unit})</th>
                              <th className="py-2 px-3">Waist ({unit})</th>
                            </tr>
                          </thead>
                          <tbody className="font-mono-num">
                            {product.chart.rows.map((row) => (
                              <tr key={row.ageLabel} className="border-b zk-border last:border-b-0">
                                <td className="py-2 px-3 font-semibold">{row.ageLabel}</td>
                                <td className="py-2 px-3">{row.heightCm}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.chestInch)} cm` : `${row.chestInch}"`}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.lengthInch)} cm` : `${row.lengthInch}"`}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.waistInch)} cm` : `${row.waistInch}"`}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {product.chart.chartType === 'adult_apparel' && (
                        <table className="w-full text-sm text-left border-collapse">
                          <thead>
                            <tr className="border-b zk-border text-xs zk-muted">
                              <th className="py-2 px-3">Size ({adultGender})</th>
                              <th className="py-2 px-3">Chest ({unit})</th>
                              <th className="py-2 px-3">Shoulder ({unit})</th>
                              <th className="py-2 px-3">Length ({unit})</th>
                              <th className="py-2 px-3">Waist ({unit})</th>
                            </tr>
                          </thead>
                          <tbody className="font-mono-num">
                            {(adultGender === 'men' ? product.chart.menRows : product.chart.womenRows).map((row) => (
                              <tr key={row.size} className="border-b zk-border last:border-b-0">
                                <td className="py-2 px-3 font-semibold">{row.size}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.chestInch)} cm` : `${row.chestInch}"`}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.shoulderInch)} cm` : `${row.shoulderInch}"`}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.lengthInch)} cm` : `${row.lengthInch}"`}</td>
                                <td className="py-2 px-3">{unit === 'cm' ? `${toCm(row.waistInch)} cm` : `${row.waistInch}"`}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      {product.chart.chartType === 'toys_games' && (
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                          {[
                            ['Age Group', product.chart.spec.ageGroup],
                            ['Dimensions', `${product.chart.spec.lengthCm}×${product.chart.spec.widthCm}×${product.chart.spec.heightCm} cm`],
                            ['Weight', `${product.chart.spec.weightGrams} g`],
                            ['Safety', product.chart.spec.safetyCert],
                          ].map(([k, v]) => (
                            <div key={k} className="p-2.5 rounded-lg zk-surface-alt">
                              <div className="zk-muted">{k}</div>
                              <div className="font-semibold font-mono-num mt-0.5">{v}</div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* About the Brand Accordion */}
          <div>
            <button
              type="button"
              onClick={() => setBrandOpen((v) => !v)}
              className="w-full px-5 py-4 flex items-center justify-between gap-2 text-left"
            >
              <h2 className="font-display font-bold text-base sm:text-lg">About the brand</h2>
              {brandOpen ? <ChevronUp className="w-5 h-5 zk-muted" /> : <ChevronDown className="w-5 h-5 zk-muted" />}
            </button>
            {brandOpen && (
              <div className="px-5 pb-5 text-sm zk-muted leading-relaxed">
                {product.aboutBrand ||
                  `${product.brand || 'ZivkoShop'} curates quality-checked products sold directly through verified sellers with transparent pricing, real-photo snapshots at order creation, and reliable doorstep return pickup.`}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Videos Horizontal Carousel (Seller + Customer Review Videos) */}
      {combinedVideos.length > 0 && (
        <section className="border-t zk-border pt-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-bold text-lg flex items-center gap-2">
              <Film className="w-5 h-5 zk-primary-text" />
              <span>Videos ({combinedVideos.length})</span>
            </h2>
            <span className="text-xs zk-muted">Seller demos &amp; customer clips</span>
          </div>
          <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
            {combinedVideos.map((vid) => (
              <button
                key={vid.id}
                type="button"
                onClick={() =>
                  setModalVideo({
                    url: vid.url,
                    title: vid.title,
                    posterUrl: vid.posterUrl || slides[0]?.imageUrl,
                  })
                }
                className="group shrink-0 w-56 rounded-xl overflow-hidden border zk-border zk-surface text-left"
              >
                <div className="relative aspect-video bg-slate-900 flex items-center justify-center overflow-hidden">
                  {(vid.posterUrl || slides[0]?.imageUrl) && (
                    <img
                      src={vid.posterUrl || slides[0]?.imageUrl}
                      alt={vid.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform opacity-80"
                    />
                  )}
                  <span className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                  <span className="relative z-10 w-10 h-10 rounded-full bg-white/90 text-slate-900 flex items-center justify-center shadow">
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  </span>
                  {vid.durationLabel && (
                    <span className="absolute bottom-2 right-2 text-[10px] font-mono-num bg-black/75 text-white px-1.5 py-0.5 rounded">
                      {vid.durationLabel}
                    </span>
                  )}
                </div>
                <div className="p-2.5 space-y-0.5">
                  <div className="text-xs font-semibold line-clamp-1">{vid.title}</div>
                  <div className="text-[11px] zk-muted">
                    {vid.source === 'customer' ? `Review by ${vid.author || 'Buyer'}` : vid.kind || 'Demo video'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Frequently Bought Together Bundle Card + Related Explore Slider */}
      <section ref={exploreRef} className="border-t zk-border pt-6 space-y-6 scroll-mt-28">
        {bundleExtras.length > 0 && (
          <div className="rounded-2xl border zk-border zk-surface p-5 space-y-4">
            <h2 className="font-display font-bold text-lg">Frequently bought together</h2>
            <div className="flex flex-col md:flex-row md:items-center gap-4 justify-between">
              <div className="flex flex-wrap items-center gap-3">
                {bundleItems.map((bi, idx) => {
                  const bv = bi.product.variants.find((v) => v.variantId === bi.variantId) ?? bi.product.variants[0];
                  const checked = bundleChecked[bi.product.id] !== false;
                  return (
                    <div key={bi.product.id} className="flex items-center gap-3">
                      {idx > 0 && <Plus className="w-4 h-4 zk-muted shrink-0" />}
                      <label className={`flex flex-col items-center gap-1.5 cursor-pointer w-28 ${checked ? '' : 'opacity-45'}`}>
                        <div className="relative w-20 h-20 rounded-xl overflow-hidden border zk-border">
                          <ProductVisual
                            imageUrl={bv.gallery[0]?.imageUrl}
                            alt={bi.product.title}
                            category={bi.product.category}
                            colorHex={bv.colorHex}
                            patternStyle={bv.patternStyle}
                          />
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setBundleChecked((prev) => ({ ...prev, [bi.product.id]: e.target.checked }))
                            }
                            className="absolute top-1 left-1 w-4 h-4 accent-[var(--zk-primary)]"
                          />
                        </div>
                        <div className="text-[11px] font-medium line-clamp-1 w-full text-center">
                          {idx === 0 ? 'This item' : bi.product.title}
                        </div>
                        <div className="text-xs font-mono-num font-bold">
                          ₹{bi.price.toLocaleString('en-IN')}
                        </div>
                      </label>
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 md:text-right shrink-0">
                <div className="text-xs zk-muted">
                  Total price ({selectedBundleItems.length} items):{' '}
                  <strong className="text-base font-mono-num zk-text">
                    ₹{bundleTotal.toLocaleString('en-IN')}
                  </strong>
                </div>
                <button
                  type="button"
                  disabled={selectedBundleItems.length === 0}
                  onClick={() => {
                    playConfirmBeep();
                    selectedBundleItems.forEach((bi) => {
                      onAddToCart(bi.product.id, bi.variantId, bi.size, false, 1);
                    });
                  }}
                  className="min-h-[42px] px-5 rounded-xl zk-primary-bg text-xs sm:text-sm font-bold whitespace-nowrap disabled:opacity-45"
                >
                  Buy all {selectedBundleItems.length}: ₹{bundleTotal.toLocaleString('en-IN')}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Related / Explore Horizontal Slider */}
        {similarProducts.length > 0 && (
          <div className="space-y-3">
            <h2 className="font-display font-bold text-lg">Customers also explored</h2>
            <div className="flex gap-3 overflow-x-auto no-scrollbar pb-2">
              {similarProducts.map((sim) => {
                const sv = sim.variants[0];
                return (
                  <button
                    key={sim.id}
                    type="button"
                    onClick={() => onSelectProduct(sim.id)}
                    className="shrink-0 w-44 sm:w-52 rounded-xl border zk-border zk-surface overflow-hidden text-left hover:shadow-md transition-shadow"
                  >
                    <div className="aspect-[4/3] overflow-hidden">
                      <ProductVisual
                        imageUrl={sv.gallery[0]?.imageUrl}
                        alt={sim.title}
                        category={sim.category}
                        colorHex={sv.colorHex}
                        patternStyle={sv.patternStyle}
                      />
                    </div>
                    <div className="p-3 space-y-1">
                      <div className="text-xs font-semibold line-clamp-2 leading-snug">
                        {locale === 'hi' ? sim.titleHi : sim.title}
                      </div>
                      <div className="flex items-center justify-between text-xs font-mono-num">
                        <span className="font-bold">₹{sv.price.toLocaleString('en-IN')}</span>
                        <span className="inline-flex items-center gap-0.5 zk-muted">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {sim.rating.toFixed(1)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {/* Customer Reviews (Star Histogram + Photo/Video Uploads + Q&A) */}
      <section ref={reviewsRef} className="border-t zk-border pt-6 space-y-6 scroll-mt-28">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Star Breakdown */}
          <div className="lg:col-span-4 space-y-3">
            <h2 className="font-display font-bold text-lg">Customer reviews</h2>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-0.5">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star
                    key={i}
                    className={`w-4 h-4 ${i < Math.round(liveRating.average) ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
                  />
                ))}
              </div>
              <span className="font-mono-num font-bold text-sm">
                {liveRating.average.toFixed(1)} out of 5
              </span>
            </div>
            <div className="text-xs zk-muted">{allReviews.length} review(s) · {liveRating.count.toLocaleString('en-IN')} ratings</div>
            <div className="space-y-1.5 pt-1">
              {starBreakdown.map((row) => (
                <div key={row.stars} className="flex items-center gap-2 text-xs font-mono-num">
                  <span className="w-8 zk-muted">{row.stars} ★</span>
                  <div className="flex-1 h-2 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-amber-400 rounded-full"
                      style={{ width: `${row.pct}%` }}
                    />
                  </div>
                  <span className="w-8 text-right zk-muted">{row.pct}%</span>
                </div>
              ))}
            </div>

            {/* Write a Review Form */}
            <form onSubmit={submitReview} className="pt-4 border-t zk-border space-y-2.5">
              <div className="text-sm font-bold">Write a review</div>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    type="button"
                    key={n}
                    onClick={() => setReviewRating(n)}
                    aria-label={`Rate ${n} stars`}
                  >
                    <Star className={`w-5 h-5 ${n <= reviewRating ? 'fill-amber-400 text-amber-400' : 'zk-muted'}`} />
                  </button>
                ))}
              </div>
              <input
                value={reviewTitle}
                onChange={(e) => setReviewTitle(e.target.value)}
                placeholder="Review headline"
                className="w-full min-h-[38px] px-3 rounded-lg border zk-border zk-surface text-xs"
              />
              <textarea
                rows={3}
                value={reviewBody}
                onChange={(e) => setReviewBody(e.target.value)}
                placeholder="Share quality, fit, delivery experience…"
                className="w-full p-3 rounded-lg border zk-border zk-surface text-xs"
              />
              {reviewError && <div className="text-xs text-rose-600 font-medium">{reviewError}</div>}
              {reviewMsg && <div className="text-xs text-emerald-700 font-semibold">{reviewMsg}</div>}
              <button
                type="submit"
                disabled={reviewSubmitting}
                className="w-full min-h-[40px] rounded-xl zk-primary-bg text-xs font-bold disabled:opacity-50"
              >
                {reviewSubmitting ? 'Submitting…' : 'Submit Review'}
              </button>
            </form>
          </div>

          {/* Reviews List + Q&A */}
          <div className="lg:col-span-8 space-y-5">
            {allReviews.length === 0 ? (
              <div className="rounded-xl border border-dashed zk-border p-6 text-center text-sm zk-muted">
                No customer reviews yet. Be the first to share a review!
              </div>
            ) : (
              <div className="divide-y zk-border">
                {allReviews.map((rev) => (
                  <article key={rev.id} className="py-4 first:pt-0 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-semibold">
                        {rev.author}
                        <span className="zk-muted font-normal"> · {rev.variantLabel}</span>
                        {rev.verifiedPurchase && (
                          <span className="text-emerald-700 dark:text-emerald-400"> · Verified Purchase</span>
                        )}
                      </span>
                      <span className="font-mono-num zk-muted">{rev.date}</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star
                          key={i}
                          className={`w-3.5 h-3.5 ${i < rev.rating ? 'fill-amber-400 text-amber-400' : 'text-slate-300'}`}
                        />
                      ))}
                    </div>
                    <div className="text-sm font-semibold">{rev.title}</div>
                    <p className="text-sm zk-muted leading-relaxed">{rev.body}</p>
                    {((rev.photos && rev.photos.length > 0) || (rev.videos && rev.videos.length > 0)) && (
                      <div className="flex flex-wrap gap-2 pt-1">
                        {(rev.photos ?? []).map((url, idx) => (
                          <button
                            key={`rp-${rev.id}-${idx}`}
                            type="button"
                            onClick={() => {
                              setLightboxImageUrl(url);
                              setZoomScale(1);
                              setZoomOpen(true);
                            }}
                            className="w-16 h-16 rounded-lg overflow-hidden border zk-border"
                          >
                            <img src={url} alt={`Review photo ${idx + 1}`} referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                          </button>
                        ))}
                        {(rev.videos ?? []).map((v, idx) => (
                          <button
                            key={`rv-${rev.id}-${idx}`}
                            type="button"
                            onClick={() => setModalVideo({ url: v.url, title: v.title || `${rev.author}'s video`, posterUrl: v.posterUrl })}
                            className="relative w-16 h-16 rounded-lg overflow-hidden border zk-border bg-slate-900 flex items-center justify-center"
                          >
                            <Play className="w-5 h-5 fill-white text-white" />
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}

            {/* Q&A */}
            <div className="pt-4 border-t zk-border space-y-3">
              <h3 className="font-display font-bold text-base">Customer Questions ({allQuestions.length})</h3>
              <form onSubmit={submitQuestion} className="flex gap-2">
                <input
                  value={questionText}
                  onChange={(e) => setQuestionText(e.target.value)}
                  placeholder="Ask about sizing, fabric, or delivery…"
                  className="flex-1 min-h-[38px] px-3 rounded-lg border zk-border zk-surface text-xs"
                />
                <button type="submit" className="min-h-[38px] px-4 rounded-lg border zk-border text-xs font-semibold">
                  Ask
                </button>
              </form>
              {allQuestions.slice(0, 6).map((q) => (
                <div key={q.id} className="text-xs space-y-0.5 py-2 border-b zk-border last:border-b-0">
                  <div className="font-semibold">Q: {q.question}</div>
                  {q.answer && <div className="zk-muted">A: {q.answer}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* A+ Feature Banner Images (Full-width showcase) */}
      {Array.isArray(product.featureBanners) && product.featureBanners.length > 0 && (
        <section className="border-t zk-border pt-6 space-y-4">
          <h2 className="font-display font-bold text-lg">From the brand</h2>
          <div className="space-y-4">
            {product.featureBanners.map((bnr) => (
              <figure key={bnr.id} className="rounded-2xl overflow-hidden border zk-border zk-surface">
                <div className="relative aspect-[16/7] w-full bg-slate-100 dark:bg-slate-800">
                  <img
                    src={bnr.imageUrl}
                    alt={bnr.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/20 to-transparent flex flex-col justify-end p-5 sm:p-7 text-white">
                    <h3 className="font-display font-bold text-lg sm:text-2xl">{bnr.title}</h3>
                    {bnr.subtitle && <p className="text-xs sm:text-sm text-white/90 max-w-2xl mt-1">{bnr.subtitle}</p>}
                  </div>
                </div>
              </figure>
            ))}
          </div>
        </section>
      )}

      {/* Sticky Bottom "Add to Cart" Bar (compact, appears on scroll past CTA) */}
      {showStickyBuyBar && (
        <div className="fixed bottom-0 inset-x-0 z-30 border-t zk-border bg-[var(--zk-bg)]/95 backdrop-blur px-4 py-2.5 shadow-lg">
          <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold truncate">{product.title}</div>
              <div className="text-sm font-mono-num font-extrabold">
                ₹{variant.price.toLocaleString('en-IN')}
                {discountPct > 0 && (
                  <span className="ml-1.5 text-[11px] font-bold text-rose-600">−{discountPct}%</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={variant.stock <= 0}
                onClick={() => onAddToCart(product.id, variant.variantId, selectedSize, false, selectedQty)}
                className="min-h-[42px] px-4 rounded-xl border-2 border-[var(--zk-primary)] zk-primary-text text-xs font-bold whitespace-nowrap disabled:opacity-45"
              >
                Add to Cart
              </button>
              <button
                type="button"
                disabled={variant.stock <= 0}
                onClick={() => onAddToCart(product.id, variant.variantId, selectedSize, true, selectedQty)}
                className="min-h-[42px] px-4 rounded-xl zk-primary-bg text-xs font-bold whitespace-nowrap disabled:opacity-45"
              >
                Buy Now
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pinch-to-Zoom Full-Screen Lightbox */}
      {zoomOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/95 flex flex-col items-center justify-center p-4"
          onTouchStart={handleZoomTouchStart}
          onTouchMove={handleZoomTouchMove}
          onTouchEnd={handleZoomTouchEnd}
        >
          <div className="w-full max-w-5xl flex items-center justify-between text-white mb-3">
            <span className="text-xs font-mono-num">
              Pinch or use +/- · {Math.round(zoomScale * 100)}%
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.max(1, s - 0.5))}
                aria-label="Zoom out"
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center"
              >
                <Minus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomScale((s) => Math.min(4, s + 0.5))}
                aria-label="Zoom in"
                className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center"
              >
                <Plus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setZoomOpen(false)}
                aria-label="Close zoom"
                className="w-9 h-9 rounded-full bg-white text-slate-900 flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          <div className="flex-1 w-full flex items-center justify-center overflow-auto">
            {(lightboxImageUrl || activeSlide.imageUrl) ? (
              <img
                src={lightboxImageUrl || activeSlide.imageUrl}
                alt={product.title}
                referrerPolicy="no-referrer"
                onWheel={(e) => {
                  e.preventDefault();
                  setZoomScale((s) => Math.min(4, Math.max(1, s + (e.deltaY < 0 ? 0.25 : -0.25))));
                }}
                style={{ transform: `scale(${zoomScale})`, transition: 'transform 120ms ease-out' }}
                className="max-h-[82vh] max-w-full object-contain rounded-lg"
              />
            ) : (
              <div className="w-full max-w-xl aspect-[4/3]">
                <ProductVisual
                  alt={product.title}
                  category={product.category}
                  colorHex={variant.colorHex}
                  patternStyle={activeSlide.patternStyle}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Modal HTML5 Video Player */}
      {modalVideo && (
        <div
          className="fixed inset-0 z-50 bg-black/90 flex items-center justify-center p-4"
          onClick={() => setModalVideo(null)}
        >
          <div
            className="w-full max-w-3xl bg-slate-950 rounded-2xl overflow-hidden border border-white/15"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 text-white border-b border-white/10">
              <div className="text-sm font-semibold truncate">{modalVideo.title}</div>
              <button
                type="button"
                onClick={() => setModalVideo(null)}
                aria-label="Close video"
                className="p-1.5 rounded-lg hover:bg-white/10"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-video bg-black flex items-center justify-center">
              {modalVideo.url ? (
                <video
                  src={modalVideo.url}
                  poster={modalVideo.posterUrl}
                  controls
                  playsInline
                  autoPlay
                  className="w-full h-full object-contain"
                />
              ) : (
                <div className="text-center text-white/80 text-xs p-6 space-y-2">
                  <Film className="w-8 h-8 mx-auto opacity-70" />
                  <div>Walkthrough clip placeholder — upload MP4/WebM in Seller/Admin Panel for playback.</div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
