import React, { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  CheckCircle2,
  Film,
  Loader2,
  Megaphone,
  Package,
  Palette,
  Pencil,
  RotateCcw,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  HeroBanner,
  Product,
  ScreenThemePalette,
  StoreSettings,
  VideoAd,
} from '../types';
import {
  buildPromoAssetsForProduct,
  MagicAddLaunchPackage,
  runAiAutoUpdateStore,
  runSmartAiMagicAdd,
  StoreAutoUpdateResult,
} from '../utils/aiStoreAutopilotClient';
import { compressFileUnder150KB } from '../utils/imageCompressor';

interface AiMagicAddStudioProps {
  products: Product[];
  heroBanners: HeroBanner[];
  videoAds: VideoAd[];
  storeSettings: StoreSettings;
  onAddProduct: (product: Product) => void;
  onUpdateProduct: (productId: string, updates: Partial<Product>) => void;
  onDeleteProduct: (productId: string) => void;
  onBulkUpdateProducts: (nextProducts: Product[]) => void;
  onUpdateHeroBanners: (banners: HeroBanner[]) => void;
  onUpdateVideoAds: (ads: VideoAd[]) => void;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onJumpToTab: (
    tab: 'products' | 'banners' | 'analytics' | 'categories'
  ) => void;
  onEditProductManually?: (product: Product) => void;
  autoTriggerStoreUpdateKey?: number;
  focusMagicAddKey?: number;
}

const SCREEN_THEME_OPTIONS: {
  id: ScreenThemePalette;
  label: string;
  hex: string;
  note: string;
}[] = [
  {
    id: 'deep-pink',
    label: 'Deep Dark Pink',
    hex: '#D81B60',
    note: 'Default Store Theme',
  },
  {
    id: 'royal-berry',
    label: 'Royal Berry Pink',
    hex: '#AD1457',
    note: 'Rich Magenta',
  },
  {
    id: 'midnight-dark',
    label: 'Midnight Dark',
    hex: '#0F172A',
    note: 'Dark Mode',
  },
  {
    id: 'wood-luxury',
    label: 'Espresso Wood',
    hex: '#3E2723',
    note: 'Warm Classic',
  },
];

export const AiMagicAddStudio: React.FC<AiMagicAddStudioProps> = ({
  products,
  heroBanners,
  videoAds,
  storeSettings,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onBulkUpdateProducts,
  onUpdateHeroBanners,
  onUpdateVideoAds,
  onUpdateStoreSettings,
  onJumpToTab,
  onEditProductManually,
  autoTriggerStoreUpdateKey = 0,
  focusMagicAddKey = 0,
}) => {
  const autopilotEnabled = storeSettings.aiAutopilotEnabled !== false;
  const autoBannerEnabled = storeSettings.aiAutoGenerateBannerOnAdd !== false;
  const autoVideoEnabled = storeSettings.aiAutoGenerateVideoOnAdd !== false;
  const currentPalette: ScreenThemePalette =
    storeSettings.screenThemePalette || 'deep-pink';

  // स्मार्ट मैजिक ऐड state
  const [uploadedPhotos, setUploadedPhotos] = useState<string[]>([]);
  const [isCompressingPhotos, setIsCompressingPhotos] = useState(false);
  const [hintText, setHintText] = useState('');
  const [hintPrice, setHintPrice] = useState('');
  const [isRunningMagicAdd, setIsRunningMagicAdd] = useState(false);
  const [magicError, setMagicError] = useState<string | null>(null);

  // Draft (when Autopilot OFF) vs Published Receipt (when Autopilot ON or after Publish)
  const [draftPackage, setDraftPackage] =
    useState<MagicAddLaunchPackage | null>(null);
  const [publishedReceipt, setPublishedReceipt] = useState<{
    pkg: MagicAddLaunchPackage;
    bannerAdded: boolean;
    videoAdded: boolean;
    prevBanners: HeroBanner[];
    prevVideos: VideoAd[];
  } | null>(null);

  // Full Store Auto-Update state
  const [isUpdatingStore, setIsUpdatingStore] = useState(false);
  const [storeUpdateError, setStoreUpdateError] = useState<string | null>(null);
  const [lastStoreUpdate, setLastStoreUpdate] =
    useState<StoreAutoUpdateResult | null>(null);
  const [storeUndoSnapshot, setStoreUndoSnapshot] = useState<{
    products: Product[];
    heroBanners: HeroBanner[];
    videoAds: VideoAd[];
    storeSettings: StoreSettings;
  } | null>(null);

  // Quick Manual Drawer controls (Inline Price/Rate Editor & Screen Theme Picker)
  const [openManualPanel, setOpenManualPanel] = useState<
    'none' | 'prices' | 'themes'
  >('none');
  const [priceSearch, setPriceSearch] = useState('');
  const [inlineDraftPrices, setInlineDraftPrices] = useState<
    Record<string, { price: string; mrp: string }>
  >({});
  const [savedPriceId, setSavedPriceId] = useState<string | null>(null);

  const magicSectionRef = useRef<HTMLDivElement | null>(null);
  const lastTriggerRef = useRef(autoTriggerStoreUpdateKey);
  const lastFocusRef = useRef(focusMagicAddKey);

  // Support external triggers from top Admin bar
  React.useEffect(() => {
    if (
      autoTriggerStoreUpdateKey > 0 &&
      autoTriggerStoreUpdateKey !== lastTriggerRef.current
    ) {
      lastTriggerRef.current = autoTriggerStoreUpdateKey;
      void handleRunFullStoreAutoUpdate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoTriggerStoreUpdateKey]);

  React.useEffect(() => {
    if (focusMagicAddKey > 0 && focusMagicAddKey !== lastFocusRef.current) {
      lastFocusRef.current = focusMagicAddKey;
      magicSectionRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      });
    }
  }, [focusMagicAddKey]);

  const availableCategoryNames = useMemo(
    () =>
      (storeSettings.categories || [])
        .map((c) => c.id)
        .filter((id) => id && id !== 'All'),
    [storeSettings.categories]
  );

  const filteredPriceProducts = useMemo(() => {
    const q = priceSearch.trim().toLowerCase();
    const list = q
      ? products.filter(
          (p) =>
            p.title.toLowerCase().includes(q) ||
            p.primaryCategory.toLowerCase().includes(q) ||
            p.brand.toLowerCase().includes(q)
        )
      : products;
    return list.slice(0, 20);
  }, [products, priceSearch]);

  const handleToggleAutopilot = () => {
    onUpdateStoreSettings({
      ...storeSettings,
      aiAutopilotEnabled: !autopilotEnabled,
    });
  };

  const handleToggleAutoBanner = () => {
    onUpdateStoreSettings({
      ...storeSettings,
      aiAutoGenerateBannerOnAdd: !autoBannerEnabled,
    });
  };

  const handleToggleAutoVideo = () => {
    onUpdateStoreSettings({
      ...storeSettings,
      aiAutoGenerateVideoOnAdd: !autoVideoEnabled,
    });
  };

  const handlePhotoFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsCompressingPhotos(true);
    setMagicError(null);
    try {
      const nextUrls: string[] = [];
      const limit = Math.min(files.length, 4 - uploadedPhotos.length);
      for (let i = 0; i < limit; i++) {
        const file = files[i];
        if (!file.type.startsWith('image/')) continue;
        const { dataUrl } = await compressFileUnder150KB(file, {
          maxDimension: 900,
        });
        nextUrls.push(dataUrl);
      }
      if (nextUrls.length > 0) {
        setUploadedPhotos((prev) => [...prev, ...nextUrls].slice(0, 4));
      }
    } catch {
      setMagicError(
        'Selected photo could not be processed. Please try a clear JPEG or PNG photo.'
      );
    } finally {
      setIsCompressingPhotos(false);
    }
  };

  const publishMagicPackage = (pkg: MagicAddLaunchPackage) => {
    const prevBanners = heroBanners;
    const prevVideos = videoAds;

    onAddProduct(pkg.product);

    let bannerAdded = false;
    if (autoBannerEnabled) {
      onUpdateHeroBanners([pkg.banner, ...heroBanners]);
      bannerAdded = true;
    }

    let videoAdded = false;
    if (autoVideoEnabled) {
      onUpdateVideoAds([pkg.videoAd, ...videoAds]);
      videoAdded = true;
    }

    onUpdateStoreSettings({
      ...storeSettings,
      aiAutopilotLastRunAt: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
      }),
      featureFlags: {
        ...storeSettings.featureFlags,
        heroSlider: true,
      },
    });

    setPublishedReceipt({
      pkg,
      bannerAdded,
      videoAdded,
      prevBanners,
      prevVideos,
    });
    setDraftPackage(null);
    setUploadedPhotos([]);
    setHintText('');
    setHintPrice('');
  };

  const handleSmartAiMagicAdd = async () => {
    if (uploadedPhotos.length === 0) {
      setMagicError('Please take a photo or choose at least 1 stock image first.');
      return;
    }
    setIsRunningMagicAdd(true);
    setMagicError(null);
    setPublishedReceipt(null);
    setDraftPackage(null);

    try {
      const parsedHintPrice =
        Number(hintPrice) > 0 ? Math.round(Number(hintPrice)) : undefined;
      const pkg = await runSmartAiMagicAdd({
        photoDataUrls: uploadedPhotos,
        availableCategories: availableCategoryNames,
        hintText: hintText.trim() || undefined,
        hintPrice: parsedHintPrice,
        shopName: storeSettings.shopName,
      });

      if (autopilotEnabled) {
        publishMagicPackage(pkg);
      } else {
        setDraftPackage(pkg);
      }
    } catch (err) {
      setMagicError(
        err instanceof Error
          ? err.message
          : 'स्मार्ट मैजिक ऐड फ़ोटो नहीं पढ़ सका। Please try again.'
      );
    } finally {
      setIsRunningMagicAdd(false);
    }
  };

  const handleUndoPublishedMagicAdd = () => {
    if (!publishedReceipt) return;
    onDeleteProduct(publishedReceipt.pkg.product.id);
    if (publishedReceipt.bannerAdded) {
      onUpdateHeroBanners(publishedReceipt.prevBanners);
    }
    if (publishedReceipt.videoAdded) {
      onUpdateVideoAds(publishedReceipt.prevVideos);
    }
    setPublishedReceipt(null);
  };

  const handleRunFullStoreAutoUpdate = async () => {
    if (isUpdatingStore) return;
    setIsUpdatingStore(true);
    setStoreUpdateError(null);
    try {
      const snapshot = {
        products,
        heroBanners,
        videoAds,
        storeSettings,
      };
      const result = await runAiAutoUpdateStore({
        products,
        heroBanners,
        videoAds,
        storeSettings,
      });

      setStoreUndoSnapshot(snapshot);
      onBulkUpdateProducts(result.nextProducts);
      onUpdateHeroBanners(result.nextBanners);
      onUpdateVideoAds(result.nextVideoAds);
      onUpdateStoreSettings(result.nextSettings);
      setLastStoreUpdate(result);
    } catch (err) {
      setStoreUpdateError(
        err instanceof Error
          ? err.message
          : 'अभी ऑटो-अपडेट नहीं हो सका।'
      );
    } finally {
      setIsUpdatingStore(false);
    }
  };

  const handleUndoStoreAutoUpdate = () => {
    if (!storeUndoSnapshot) return;
    onBulkUpdateProducts(storeUndoSnapshot.products);
    onUpdateHeroBanners(storeUndoSnapshot.heroBanners);
    onUpdateVideoAds(storeUndoSnapshot.videoAds);
    onUpdateStoreSettings(storeUndoSnapshot.storeSettings);
    setLastStoreUpdate(null);
    setStoreUndoSnapshot(null);
  };

  const handleQuickSavePrice = (prod: Product) => {
    const draft = inlineDraftPrices[prod.id];
    const nextPrice = Math.max(1, Math.round(Number(draft?.price ?? prod.price)));
    const rawMrp = Math.round(Number(draft?.mrp ?? prod.mrp));
    const nextMrp = Math.max(nextPrice, rawMrp);
    const discountPercent =
      nextMrp > nextPrice
        ? Math.round(((nextMrp - nextPrice) / nextMrp) * 100)
        : 0;
    onUpdateProduct(prod.id, {
      price: nextPrice,
      mrp: nextMrp,
      discountPercent,
    });
    setSavedPriceId(prod.id);
    window.setTimeout(() => setSavedPriceId(null), 1800);
  };

  const handleSelectScreenPalette = (palette: ScreenThemePalette) => {
    onUpdateStoreSettings({
      ...storeSettings,
      screenThemePalette: palette,
      themeMode: palette === 'midnight-dark' ? 'dark' : 'wood',
    });
  };

  return (
    <div ref={magicSectionRef} className="space-y-4">
      {/* 1. ऑटो-सिस्टम स्टोर मैनेजर Master Control Card */}
      <div className="rounded-2xl border border-[#D81B60]/25 bg-white overflow-hidden shadow-xs">
        <div className="p-4 sm:p-5 bg-[#AD1457] text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <Wand2 className="w-5 h-5 text-[#FFE500] shrink-0" />
              <h3 className="font-display font-extrabold text-base sm:text-lg tracking-tight">
                ऑटो-सिस्टम स्टोर मैनेजर
              </h3>
            </div>
            <p className="text-xs text-pink-100 leading-relaxed max-w-xl">
              Upload stock photos or tap once to auto-detect items, set
              competitive retail prices &amp; discounts, and sync Home Banners +
              Trending Video Ads live.
            </p>
          </div>

          {/* Real Accessible ऑटो-सिस्टम मोड Switch */}
          <div className="flex items-center gap-3 bg-white/12 border border-white/25 rounded-xl px-3.5 py-2.5 shrink-0">
            <div className="text-left">
              <p className="text-xs font-extrabold text-white leading-tight">
                ऑटो-सिस्टम मोड
              </p>
              <p className="text-[11px] text-pink-100 font-medium">
                {autopilotEnabled
                  ? 'ON · Instant Live Sync'
                  : 'OFF · Manual Review'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={autopilotEnabled}
              aria-label="Toggle ऑटो-सिस्टम मोड"
              onClick={handleToggleAutopilot}
              className={`relative inline-flex h-7 w-13 min-h-0 items-center rounded-full transition-colors cursor-pointer shrink-0 ${
                autopilotEnabled ? 'bg-[#FFE500]' : 'bg-white/25'
              }`}
            >
              <span
                className={`inline-block h-5 w-5 rounded-full bg-[#880E4F] shadow-sm transition-transform ${
                  autopilotEnabled ? 'translate-x-7' : 'translate-x-1'
                }`}
              />
            </button>
          </div>
        </div>

        {/* Sub-bar: Auto-Sync Options + 1-Click "ऑटो-सिस्टम से स्टोर अपडेट करें" CTA */}
        <div className="p-4 sm:p-5 bg-[#FFF5F8] border-b border-pink-100 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-800">
            <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={autoBannerEnabled}
                onChange={handleToggleAutoBanner}
                className="w-4 h-4 accent-[#D81B60] rounded cursor-pointer"
              />
              <span>Auto-generate Home Banner</span>
            </label>
            <label className="inline-flex items-center gap-2 font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={autoVideoEnabled}
                onChange={handleToggleAutoVideo}
                className="w-4 h-4 accent-[#D81B60] rounded cursor-pointer"
              />
              <span>Auto-generate Video Ad Reel</span>
            </label>
            {storeSettings.aiAutopilotLastRunAt && (
              <span className="text-[11px] text-slate-500 tabular-nums">
                पिछला ऑटो-सिंक: {storeSettings.aiAutopilotLastRunAt}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => void handleRunFullStoreAutoUpdate()}
            disabled={isUpdatingStore}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 active:scale-[0.99] disabled:opacity-65 text-white font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isUpdatingStore ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin text-[#FFE500]" />
                <span>कीमतें, बैनर व रील अपडेट हो रही हैं...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4 text-[#FFE500]" />
                <span>ऑटो-सिस्टम से स्टोर अपडेट करें</span>
              </>
            )}
          </button>
        </div>

        {/* Store Auto-Update Error Banner */}
        {storeUpdateError && (
          <div className="mx-4 mt-4 p-3 rounded-xl bg-red-50 border border-red-200 flex items-start justify-between gap-2.5 text-xs text-red-900">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <p className="font-semibold">{storeUpdateError}</p>
            </div>
            <button
              type="button"
              onClick={() => setStoreUpdateError(null)}
              aria-label="Dismiss error"
              className="text-red-700 hover:text-red-900 p-1 min-h-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Store Auto-Update Live Result & Undo Panel */}
        {lastStoreUpdate && (
          <div className="mx-4 mt-4 p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-display font-extrabold text-sm text-emerald-950">
                    Store Auto-Updated Live on Home Screen
                  </p>
                  <p className="text-xs text-emerald-900 mt-0.5">
                    {lastStoreUpdate.managerSummaryHindi}
                  </p>
                </div>
              </div>
              {storeUndoSnapshot && (
                <button
                  type="button"
                  onClick={handleUndoStoreAutoUpdate}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 hover:bg-emerald-100 text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Undo Auto-Update</span>
                </button>
              )}
            </div>

            {/* Summary counts — clean unboxed typographic metadata */}
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold text-emerald-900 tabular-nums">
              <span>{lastStoreUpdate.priceChanges.length} Prices Optimized</span>
              <span aria-hidden="true">·</span>
              <span>{lastStoreUpdate.addedBanners.length} Home Banners Updated</span>
              <span aria-hidden="true">·</span>
              <span>
                {lastStoreUpdate.addedVideoAds.length} Trending Video Reels Updated
              </span>
              <span aria-hidden="true">·</span>
              <span>Deep Dark Pink Theme Preserved</span>
            </div>

            {lastStoreUpdate.priceChanges.length > 0 && (
              <div className="overflow-x-auto rounded-lg border border-emerald-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-100 text-slate-500">
                      <th className="py-2 px-3 font-semibold">Product</th>
                      <th className="py-2 px-2.5 font-semibold">Old Rate</th>
                      <th className="py-2 px-2.5 font-semibold">नई स्मार्ट कीमत</th>
                      <th className="py-2 px-2.5 font-semibold">Discount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lastStoreUpdate.priceChanges.map((chg) => (
                      <tr key={chg.productId}>
                        <td className="py-2 px-3 font-semibold text-slate-900 max-w-[200px] truncate">
                          {chg.productTitle}
                        </td>
                        <td className="py-2 px-2.5 text-slate-500 line-through tabular-nums whitespace-nowrap">
                          {formatINR(chg.oldPrice)}
                        </td>
                        <td className="py-2 px-2.5 font-extrabold text-[#AD1457] tabular-nums whitespace-nowrap">
                          {formatINR(chg.newPrice)}{' '}
                          <span className="text-[10px] font-medium text-slate-400">
                            (MRP {formatINR(chg.newMrp)})
                          </span>
                        </td>
                        <td className="py-2 px-2.5 font-extrabold text-emerald-700 tabular-nums whitespace-nowrap">
                          {chg.discountPercent}% OFF
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* 2. स्मार्ट मैजिक ऐड (Photo Upload -> Product + Pricing + Home Banner + Video Reel) */}
        <div className="p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                स्मार्ट मैजिक ऐड — नई स्टॉक फ़ोटो से लाइव लिस्टिंग
              </h4>
              <p className="text-xs text-slate-600 mt-0.5">
                Snap or upload clothing, footwear, or grocery stock. auto-system writes
                title, category, description, sets MRP &amp; discount, and
                launches matching Banner + Video Reel.
              </p>
            </div>
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              {uploadedPhotos.length}/4 photos
            </span>
          </div>

          {/* Camera & Gallery Upload Controls */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <label className="min-h-[48px] px-4 py-3 rounded-xl border border-dashed border-[#D81B60]/50 bg-[#FFF5F8] hover:bg-pink-100/70 text-[#AD1457] font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors">
              <Camera className="w-4 h-4 shrink-0" />
              <span>Take Stock Photo (Camera)</span>
              <input
                type="file"
                accept="image/*"
                capture="environment"
                className="hidden"
                disabled={isCompressingPhotos || uploadedPhotos.length >= 4}
                onChange={(e) => {
                  void handlePhotoFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>

            <label className="min-h-[48px] px-4 py-3 rounded-xl border border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors">
              <Upload className="w-4 h-4 shrink-0 text-[#D81B60]" />
              <span>
                {isCompressingPhotos
                  ? 'Optimizing Photos...'
                  : 'Upload from Gallery (1–4 Photos)'}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                disabled={isCompressingPhotos || uploadedPhotos.length >= 4}
                onChange={(e) => {
                  void handlePhotoFilesSelected(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>
          </div>

          {/* Selected Photo Preview Strip */}
          {uploadedPhotos.length > 0 && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1">
              {uploadedPhotos.map((src, idx) => (
                <div
                  key={`${idx}-${src.slice(-16)}`}
                  className="relative w-20 h-20 rounded-xl overflow-hidden border border-pink-200 shrink-0 bg-slate-50"
                >
                  <img
                    src={src}
                    alt={`Stock preview ${idx + 1}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setUploadedPhotos((prev) =>
                        prev.filter((_, i) => i !== idx)
                      )
                    }
                    aria-label={`Remove photo ${idx + 1}`}
                    className="absolute top-1 right-1 w-6 h-6 min-h-0 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                  {idx === 0 && (
                    <span className="absolute bottom-0 inset-x-0 bg-black/65 text-white text-[9px] font-bold text-center py-0.5">
                      Cover
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Optional Hint Inputs + Primary "स्मार्ट मैजिक ऐड" Button */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <input
              type="text"
              value={hintText}
              onChange={(e) => setHintText(e.target.value)}
              placeholder="Optional note (e.g., Men Velvet Blazer, Cotton Kurti)"
              className="sm:col-span-5 h-11 px-3.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
            <input
              type="number"
              inputMode="numeric"
              value={hintPrice}
              onChange={(e) => setHintPrice(e.target.value)}
              placeholder="Optional Price ₹ (Auto if blank)"
              className="sm:col-span-3 h-11 px-3.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
            <button
              type="button"
              onClick={() => void handleSmartAiMagicAdd()}
              disabled={isRunningMagicAdd || uploadedPhotos.length === 0}
              className="sm:col-span-4 min-h-[44px] h-11 px-4 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] active:scale-[0.99] disabled:opacity-50 text-white font-display font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-all whitespace-nowrap cursor-pointer"
            >
              {isRunningMagicAdd ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin text-[#FFE500]" />
                  <span>स्टॉक की स्मार्ट जांच हो रही है...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 text-[#FFE500]" />
                  <span>स्मार्ट मैजिक ऐड</span>
                </>
              )}
            </button>
          </div>

          {/* Magic Add Error */}
          {magicError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 flex items-center justify-between gap-2 text-xs text-red-900">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                <span className="font-semibold">{magicError}</span>
              </div>
              <button
                type="button"
                onClick={() => setMagicError(null)}
                className="text-red-700 p-1 min-h-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Editable AI Review Draft (when ऑटो-सिस्टम मोड is OFF) */}
          {draftPackage && (
            <div className="rounded-xl border border-[#D81B60]/30 bg-[#FFF9FB] p-4 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-bold text-[#AD1457]">
                    पहचाना गया: {draftPackage.detectedItemType} · Manual Review
                    Mode
                  </p>
                  <p className="text-xs text-slate-600">
                    Review or edit the ऑटो-तैयार title, price, MRP, and
                    promotional copy before publishing live.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDraftPackage(null)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 min-h-0"
                >
                  Discard
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <img
                  src={draftPackage.product.image}
                  alt={draftPackage.product.title}
                  referrerPolicy="no-referrer"
                  className="sm:col-span-3 w-full h-36 sm:h-full object-cover rounded-xl border border-pink-200 bg-white"
                  loading="lazy"
                  decoding="async"
                />
                <div className="sm:col-span-9 space-y-2.5">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Product Title
                      </label>
                      <input
                        type="text"
                        value={draftPackage.product.title}
                        onChange={(e) => {
                          const title = e.target.value;
                          setDraftPackage((prev) => {
                            if (!prev) return null;
                            const nextProd = { ...prev.product, title };
                            const promos = buildPromoAssetsForProduct(nextProd);
                            return {
                              ...prev,
                              product: nextProd,
                              banner: {
                                ...prev.banner,
                                title: promos.banner.title,
                              },
                              videoAd: {
                                ...prev.videoAd,
                                title: promos.videoAd.title,
                              },
                            };
                          });
                        }}
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Category
                      </label>
                      <select
                        value={draftPackage.product.primaryCategory}
                        onChange={(e) => {
                          const cat = e.target.value;
                          setDraftPackage((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  product: {
                                    ...prev.product,
                                    primaryCategory: cat,
                                    categories: Array.from(
                                      new Set([cat, 'Fashion'])
                                    ),
                                  },
                                  banner: {
                                    ...prev.banner,
                                    targetCategory: cat,
                                  },
                                  videoAd: {
                                    ...prev.videoAd,
                                    targetCategory: cat,
                                  },
                                }
                              : null
                          );
                        }}
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-900"
                      >
                        {availableCategoryNames.map((cat) => (
                          <option key={cat} value={cat}>
                            {cat}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Selling Price (₹)
                      </label>
                      <input
                        type="number"
                        value={draftPackage.product.price}
                        onChange={(e) => {
                          const price = Math.max(1, Number(e.target.value) || 0);
                          setDraftPackage((prev) => {
                            if (!prev) return null;
                            const mrp = Math.max(price, prev.product.mrp);
                            const discountPercent =
                              mrp > price
                                ? Math.round(((mrp - price) / mrp) * 100)
                                : 0;
                            return {
                              ...prev,
                              product: {
                                ...prev.product,
                                price,
                                mrp,
                                discountPercent,
                              },
                              banner: {
                                ...prev.banner,
                                tag: `${discountPercent}% OFF • NEW`,
                              },
                              videoAd: {
                                ...prev.videoAd,
                                badge: `${discountPercent}% OFF`,
                              },
                            };
                          });
                        }}
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-extrabold text-[#AD1457] tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        MRP (₹)
                      </label>
                      <input
                        type="number"
                        value={draftPackage.product.mrp}
                        onChange={(e) => {
                          const rawMrp = Math.max(1, Number(e.target.value) || 0);
                          setDraftPackage((prev) => {
                            if (!prev) return null;
                            const mrp = Math.max(prev.product.price, rawMrp);
                            const discountPercent =
                              mrp > prev.product.price
                                ? Math.round(
                                    ((mrp - prev.product.price) / mrp) * 100
                                  )
                                : 0;
                            return {
                              ...prev,
                              product: {
                                ...prev.product,
                                mrp,
                                discountPercent,
                              },
                              banner: {
                                ...prev.banner,
                                tag: `${discountPercent}% OFF • NEW`,
                              },
                              videoAd: {
                                ...prev.videoAd,
                                badge: `${discountPercent}% OFF`,
                              },
                            };
                          });
                        }}
                        className="w-full h-10 px-3 rounded-lg bg-white border border-slate-200 text-xs font-bold text-slate-700 tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col justify-end">
                      <div className="h-10 px-3 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-center text-xs font-extrabold text-emerald-800 tabular-nums">
                        {draftPackage.product.discountPercent}% OFF
                      </div>
                    </div>
                  </div>

                  <p className="text-[11px] text-slate-600 line-clamp-2">
                    {draftPackage.product.description}
                  </p>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-slate-500">
                      Will also publish:{' '}
                      {[
                        autoBannerEnabled ? 'Home Banner' : null,
                        autoVideoEnabled ? 'Trending Video Reel' : null,
                      ]
                        .filter(Boolean)
                        .join(' + ') || 'Product only'}
                    </span>
                    <button
                      type="button"
                      onClick={() => publishMagicPackage(draftPackage)}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>Publish Product, Banner &amp; Reel Live</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Published Live Receipt Card */}
          {publishedReceipt && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-start gap-2.5 min-w-0">
                  <img
                    src={publishedReceipt.pkg.product.image}
                    alt={publishedReceipt.pkg.product.title}
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-xl object-cover border border-emerald-200 bg-white shrink-0"
                    loading="lazy"
                    decoding="async"
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-emerald-900">
                      ऑटो-सिस्टम द्वारा लाइव प्रकाशित ·{' '}
                      {publishedReceipt.pkg.detectedItemType}
                    </p>
                    <p className="font-display font-extrabold text-sm text-slate-900 truncate">
                      {publishedReceipt.pkg.product.title}
                    </p>
                    <p className="text-xs font-bold text-[#AD1457] tabular-nums mt-0.5">
                      {formatINR(publishedReceipt.pkg.product.price)}{' '}
                      <span className="text-slate-500 line-through font-medium">
                        {formatINR(publishedReceipt.pkg.product.mrp)}
                      </span>{' '}
                      <span className="text-emerald-700">
                        {publishedReceipt.pkg.product.discountPercent}% OFF
                      </span>{' '}
                      <span className="text-slate-500 font-medium">
                        · {publishedReceipt.pkg.product.primaryCategory}
                      </span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleUndoPublishedMagicAdd}
                  className="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-900 text-[11px] font-bold inline-flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Undo</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-semibold text-emerald-900">
                <span>Product Live in Catalog</span>
                {publishedReceipt.bannerAdded && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Home Banner: &ldquo;{publishedReceipt.pkg.banner.title}&rdquo;
                    </span>
                  </>
                )}
                {publishedReceipt.videoAdded && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Video Reel: &ldquo;{publishedReceipt.pkg.videoAd.title}&rdquo;
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                {onEditProductManually && (
                  <button
                    type="button"
                    onClick={() =>
                      onEditProductManually(publishedReceipt.pkg.product)
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5 text-[#D81B60]" />
                    <span>Edit Product Manually</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onJumpToTab('banners')}
                  className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Film className="w-3.5 h-3.5 text-[#D81B60]" />
                  <span>Edit Banner &amp; Video Ad</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. Full Admin Manual Control Deck (Products · Rates/Prices · Banners & Video Ads · Screen Themes) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="font-display font-extrabold text-sm text-slate-900">
              Manual Admin Controls — Full Override Anytime
            </h4>
            <p className="text-[11px] text-slate-500">
              Edit or delete any product, adjust prices/rates, customize banners
              &amp; video ads, or switch screen themes manually.
            </p>
          </div>
          <span className="text-[11px] font-semibold text-slate-500 tabular-nums">
            {products.length} items · {heroBanners.length} banners ·{' '}
            {videoAds.length} reels
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <button
            type="button"
            onClick={() => onJumpToTab('products')}
            className="min-h-[46px] px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-pink-50 border border-slate-200 hover:border-[#D81B60]/40 text-left flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Package className="w-4 h-4 text-[#D81B60] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900 truncate">
                Products
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                {products.length} total
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setOpenManualPanel((p) => (p === 'prices' ? 'none' : 'prices'))
            }
            className={`min-h-[46px] px-3 py-2.5 rounded-xl border text-left flex items-center gap-2 transition-colors cursor-pointer ${
              openManualPanel === 'prices'
                ? 'bg-[#FFF5F8] border-[#D81B60] text-[#AD1457]'
                : 'bg-slate-50 hover:bg-pink-50 border-slate-200'
            }`}
          >
            <Tag className="w-4 h-4 text-[#D81B60] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900 truncate">
                Prices &amp; Rates
              </p>
              <p className="text-[10px] text-slate-500">Quick rate editor</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onJumpToTab('banners')}
            className="min-h-[46px] px-3 py-2.5 rounded-xl bg-slate-50 hover:bg-pink-50 border border-slate-200 hover:border-[#D81B60]/40 text-left flex items-center gap-2 transition-colors cursor-pointer"
          >
            <Megaphone className="w-4 h-4 text-[#D81B60] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900 truncate">
                Banners &amp; Ads
              </p>
              <p className="text-[10px] text-slate-500 tabular-nums">
                {heroBanners.length}B · {videoAds.length}V
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() =>
              setOpenManualPanel((p) => (p === 'themes' ? 'none' : 'themes'))
            }
            className={`min-h-[46px] px-3 py-2.5 rounded-xl border text-left flex items-center gap-2 transition-colors cursor-pointer ${
              openManualPanel === 'themes'
                ? 'bg-[#FFF5F8] border-[#D81B60] text-[#AD1457]'
                : 'bg-slate-50 hover:bg-pink-50 border-slate-200'
            }`}
          >
            <Palette className="w-4 h-4 text-[#D81B60] shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900 truncate">
                Screen Themes
              </p>
              <p className="text-[10px] text-slate-500 truncate">
                {SCREEN_THEME_OPTIONS.find((t) => t.id === currentPalette)
                  ?.label || 'Deep Dark Pink'}
              </p>
            </div>
          </button>
        </div>

        {/* Inline Quick Prices & Rates Manager */}
        {openManualPanel === 'prices' && (
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                value={priceSearch}
                onChange={(e) => setPriceSearch(e.target.value)}
                placeholder="Filter products to edit price or MRP..."
                className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
              <button
                type="button"
                onClick={() => onJumpToTab('products')}
                className="min-h-[38px] px-3 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                Full Catalog Manager →
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
              {filteredPriceProducts.map((prod) => {
                const draft = inlineDraftPrices[prod.id];
                const priceVal = draft?.price ?? String(prod.price);
                const mrpVal = draft?.mrp ?? String(prod.mrp);
                const isSaved = savedPriceId === prod.id;
                return (
                  <div
                    key={prod.id}
                    className="p-2.5 flex flex-wrap items-center justify-between gap-2 bg-white hover:bg-slate-50/70"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {prod.image && (
                        <img
                          src={prod.image}
                          alt={prod.title}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                          loading="lazy"
                          decoding="async"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {prod.title}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          {prod.primaryCategory} · {prod.discountPercent}% OFF
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <input
                        type="number"
                        aria-label={`Selling price for ${prod.title}`}
                        value={priceVal}
                        onChange={(e) =>
                          setInlineDraftPrices((prev) => ({
                            ...prev,
                            [prod.id]: {
                              price: e.target.value,
                              mrp: mrpVal,
                            },
                          }))
                        }
                        className="w-20 h-9 px-2 rounded-lg border border-slate-200 text-xs font-extrabold text-[#AD1457] tabular-nums"
                        placeholder="Price ₹"
                      />
                      <input
                        type="number"
                        aria-label={`MRP for ${prod.title}`}
                        value={mrpVal}
                        onChange={(e) =>
                          setInlineDraftPrices((prev) => ({
                            ...prev,
                            [prod.id]: {
                              price: priceVal,
                              mrp: e.target.value,
                            },
                          }))
                        }
                        className="w-20 h-9 px-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-600 tabular-nums"
                        placeholder="MRP ₹"
                      />
                      <button
                        type="button"
                        onClick={() => handleQuickSavePrice(prod)}
                        className={`h-9 min-h-0 px-2.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                          isSaved
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#D81B60] text-white hover:bg-[#AD1457]'
                        }`}
                      >
                        {isSaved ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <span>Save</span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteProduct(prod.id)}
                        aria-label={`Delete ${prod.title}`}
                        className="h-9 w-9 min-h-0 rounded-lg bg-red-50 text-red-600 hover:bg-red-100 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Inline Screen Themes Picker */}
        {openManualPanel === 'themes' && (
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-bold text-slate-700">
                Store Screen Theme (ऑटो-सिस्टम आपकी थीम कभी नहीं बदलता)
              </p>
              <button
                type="button"
                onClick={() => onJumpToTab('analytics')}
                className="text-xs font-bold text-[#D81B60] hover:underline min-h-0 cursor-pointer"
              >
                All Store Settings →
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {SCREEN_THEME_OPTIONS.map((t) => {
                const active = currentPalette === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelectScreenPalette(t.id)}
                    className={`p-2.5 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                      active
                        ? 'border-[#D81B60] bg-[#FFF5F8] ring-2 ring-[#D81B60]/40'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-full shrink-0 border border-black/15"
                      style={{ backgroundColor: t.hex }}
                    />
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        {t.label}
                      </p>
                      <p className="text-[10px] text-slate-500 truncate">
                        {t.note}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
