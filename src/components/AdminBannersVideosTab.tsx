import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Camera,
  Check,
  Edit3,
  Eye,
  EyeOff,
  Film,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Upload,
  Video,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  CategoryId,
  HeroBanner,
  Product,
  StoreSettings,
  VideoAd,
} from '../types';
import {
  deleteMediaFromVault,
  saveMediaFileToVault,
  tryUploadMediaToFirebaseStorage,
  useResolvedMediaUrl,
} from '../utils/mediaStore';

interface AdminBannersVideosTabProps {
  products: Product[];
  heroBanners: HeroBanner[];
  videoAds: VideoAd[];
  storeSettings: StoreSettings;
  heroSliderEnabled: boolean;
  onToggleHeroSlider: () => void;
  onUpdateHeroBanners: (banners: HeroBanner[]) => void;
  onUpdateVideoAds: (ads: VideoAd[]) => void;
  onRequestCropBanner?: (file: File, onCropped: (dataUrl: string) => void) => void;
}

function getProductThumb(product: Product): string | undefined {
  return (
    product.colors?.[0]?.photos?.[0]?.url ||
    product.colors?.[0]?.image ||
    product.image ||
    product.images?.[0]
  );
}

const ResolvedThumbImg: React.FC<{
  src?: string;
  alt: string;
  className?: string;
}> = ({ src, alt, className }) => {
  const resolved = useResolvedMediaUrl(src);
  if (!resolved) {
    return (
      <div
        className={`flex items-center justify-center bg-pink-50 text-[#D81B60] text-[10px] font-bold ${className || ''}`}
      >
        No Image
      </div>
    );
  }
  return (
    <img
      src={resolved}
      alt={alt}
      referrerPolicy="no-referrer"
      className={className}
      loading="lazy"
      decoding="async"
    />
  );
};

const ResolvedMiniVideoPreview: React.FC<{
  videoUrl: string;
  posterImage?: string;
  title: string;
}> = ({ videoUrl, posterImage, title }) => {
  const isBuiltin = videoUrl.startsWith('reel://');
  const resolvedVideo = useResolvedMediaUrl(isBuiltin ? undefined : videoUrl);
  const resolvedPoster = useResolvedMediaUrl(posterImage);

  if (!isBuiltin && resolvedVideo && !resolvedVideo.includes('youtu')) {
    return (
      <video
        src={resolvedVideo}
        poster={resolvedPoster}
        muted
        loop
        autoPlay
        playsInline
        className="w-full h-full object-cover"
      />
    );
  }

  if (resolvedPoster) {
    return (
      <img
        src={resolvedPoster}
        alt={title}
        referrerPolicy="no-referrer"
        className="w-full h-full object-cover"
        loading="lazy"
        decoding="async"
      />
    );
  }

  return (
    <div className="w-full h-full flex items-center justify-center bg-[#880E4F] text-white">
      <Film className="w-5 h-5 text-[#FFE500]" />
    </div>
  );
};

export const AdminBannersVideosTab: React.FC<AdminBannersVideosTabProps> = ({
  products,
  heroBanners,
  videoAds,
  storeSettings,
  heroSliderEnabled,
  onToggleHeroSlider,
  onUpdateHeroBanners,
  onUpdateVideoAds,
}) => {
  const [subTab, setSubTab] = useState<'banners' | 'videos'>('banners');

  // --- BANNER FORM STATE (Create + Edit Unlimited Banners) ---
  const [editingBannerId, setEditingBannerId] = useState<string | null>(null);
  const [bannerTitle, setBannerTitle] = useState('');
  const [bannerTag, setBannerTag] = useState('');
  const [bannerSubtitle, setBannerSubtitle] = useState('');
  const [bannerCta, setBannerCta] = useState('Shop Now');
  const [bannerCategory, setBannerCategory] = useState<CategoryId>('All');
  const [bannerLinkedProductId, setBannerLinkedProductId] = useState('');
  const [bannerImage, setBannerImage] = useState('');
  const [bannerActive, setBannerActive] = useState(true);
  const [bannerUploading, setBannerUploading] = useState(false);
  const [bannerNotice, setBannerNotice] = useState('');

  // --- VIDEO AD FORM STATE (Create + Edit Unlimited Video Ads) ---
  const [editingVideoId, setEditingVideoId] = useState<string | null>(null);
  const [videoTitle, setVideoTitle] = useState('');
  const [videoCaption, setVideoCaption] = useState('');
  const [videoBadge, setVideoBadge] = useState('TRENDING DEAL');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoPoster, setVideoPoster] = useState('');
  const [videoCategory, setVideoCategory] = useState<CategoryId>('All');
  const [selectedProductIds, setSelectedProductIds] = useState<string[]>([]);
  const [videoActive, setVideoActive] = useState(true);
  const [videoUploading, setVideoUploading] = useState(false);
  const [videoUploadStatus, setVideoUploadStatus] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [videoNotice, setVideoNotice] = useState('');

  const resolvedBannerPreview = useResolvedMediaUrl(bannerImage);
  const resolvedVideoPreview = useResolvedMediaUrl(
    videoUrl.startsWith('reel://') ? undefined : videoUrl
  );
  const resolvedPosterPreview = useResolvedMediaUrl(videoPoster);

  const filteredProductsForPicker = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.primaryCategory.toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const activeBannersCount = heroBanners.filter((b) => b.active !== false).length;
  const activeVideosCount = videoAds.filter((v) => v.active !== false).length;

  // --- BANNER HANDLERS ---
  const resetBannerForm = () => {
    setEditingBannerId(null);
    setBannerTitle('');
    setBannerTag('');
    setBannerSubtitle('');
    setBannerCta('Shop Now');
    setBannerCategory('All');
    setBannerLinkedProductId('');
    setBannerImage('');
    setBannerActive(true);
  };

  const handleBannerFilePick = async (file: File | undefined) => {
    if (!file) return;
    setBannerUploading(true);
    setBannerNotice('');
    try {
      const { refUrl } = await saveMediaFileToVault(file, 'img');
      setBannerImage(refUrl);
      setBannerNotice('Photo uploaded! Click Save Banner to publish live.');

      // Background Firebase Storage upload for cross-device sync
      const cloudUrl = await tryUploadMediaToFirebaseStorage(
        file,
        'banners',
        `banner_${Date.now()}`
      );
      if (cloudUrl) {
        setBannerImage((prev) => (prev === refUrl ? cloudUrl : prev));
      }
    } catch {
      setBannerNotice('Could not read selected photo. Please try another image.');
    } finally {
      setBannerUploading(false);
    }
  };

  const handleSaveBanner = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = bannerTitle.trim();
    if (!cleanTitle) return;

    const linkedProd = products.find((p) => p.id === bannerLinkedProductId);
    const resolvedImage =
      bannerImage.trim() || (linkedProd ? getProductThumb(linkedProd) : undefined);

    if (editingBannerId) {
      const updated = heroBanners.map((b) =>
        b.id === editingBannerId
          ? {
              ...b,
              tag: bannerTag.trim() || 'SPECIAL OFFER',
              title: cleanTitle,
              subtitle:
                bannerSubtitle.trim() || 'Direct store prices • Fast delivery',
              ctaLabel: bannerCta.trim() || 'Shop Now',
              targetCategory: bannerCategory || 'All',
              linkedProductId: bannerLinkedProductId || undefined,
              image: resolvedImage,
              active: bannerActive,
            }
          : b
      );
      onUpdateHeroBanners(updated);
      setBannerNotice('Banner updated and live on Home screen.');
    } else {
      const nextBanner: HeroBanner = {
        id: `banner-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        tag: bannerTag.trim() || 'SPECIAL OFFER',
        title: cleanTitle,
        subtitle:
          bannerSubtitle.trim() || 'Direct store prices • Fast delivery',
        ctaLabel: bannerCta.trim() || 'Shop Now',
        targetCategory: bannerCategory || 'All',
        linkedProductId: bannerLinkedProductId || undefined,
        image: resolvedImage,
        theme: 'espresso',
        active: bannerActive,
        createdAt: Date.now(),
      };
      onUpdateHeroBanners([nextBanner, ...heroBanners]);
      setBannerNotice('New banner added to Home carousel!');
    }
    resetBannerForm();
  };

  const handleEditBanner = (banner: HeroBanner) => {
    setEditingBannerId(banner.id);
    setBannerTitle(banner.title);
    setBannerTag(banner.tag || '');
    setBannerSubtitle(banner.subtitle || '');
    setBannerCta(banner.ctaLabel || 'Shop Now');
    setBannerCategory(banner.targetCategory || 'All');
    setBannerLinkedProductId(banner.linkedProductId || '');
    setBannerImage(banner.image || '');
    setBannerActive(banner.active !== false);
    setBannerNotice('');
  };

  const handleMoveBanner = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= heroBanners.length) return;
    const copy = [...heroBanners];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onUpdateHeroBanners(copy);
  };

  const handleToggleBannerActive = (bannerId: string) => {
    onUpdateHeroBanners(
      heroBanners.map((b) =>
        b.id === bannerId ? { ...b, active: b.active === false } : b
      )
    );
  };

  const handleDeleteBanner = (banner: HeroBanner) => {
    void deleteMediaFromVault(banner.image);
    onUpdateHeroBanners(heroBanners.filter((b) => b.id !== banner.id));
    if (editingBannerId === banner.id) resetBannerForm();
  };

  // --- VIDEO AD HANDLERS ---
  const resetVideoForm = () => {
    setEditingVideoId(null);
    setVideoTitle('');
    setVideoCaption('');
    setVideoBadge('TRENDING DEAL');
    setVideoUrl('');
    setVideoPoster('');
    setVideoCategory('All');
    setSelectedProductIds([]);
    setVideoActive(true);
    setVideoUploadStatus('');
  };

  const handleVideoFilePick = async (file: File | undefined) => {
    if (!file) return;
    setVideoUploading(true);
    setVideoUploadStatus('Saving video to store vault...');
    setVideoNotice('');
    try {
      const { refUrl } = await saveMediaFileToVault(file, 'vid');
      setVideoUrl(refUrl);
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setVideoUploadStatus(
        `Video ready (${sizeMb} MB saved locally — persists across refresh).`
      );

      // Non-blocking cloud sync attempt
      const cloudUrl = await tryUploadMediaToFirebaseStorage(
        file,
        'videoAds',
        `ad_${Date.now()}`
      );
      if (cloudUrl) {
        setVideoUrl((prev) => (prev === refUrl ? cloudUrl : prev));
        setVideoUploadStatus(`Video ready & cloud-synced (${sizeMb} MB).`);
      }
    } catch {
      setVideoUploadStatus('Failed to load video file. Please try MP4 or WebM.');
    } finally {
      setVideoUploading(false);
    }
  };

  const handlePosterFilePick = async (file: File | undefined) => {
    if (!file) return;
    try {
      const { refUrl } = await saveMediaFileToVault(file, 'img');
      setVideoPoster(refUrl);
      const cloudUrl = await tryUploadMediaToFirebaseStorage(
        file,
        'banners',
        `poster_${Date.now()}`
      );
      if (cloudUrl) {
        setVideoPoster((prev) => (prev === refUrl ? cloudUrl : prev));
      }
    } catch {
      // ignore error
    }
  };

  const toggleProductTag = (productId: string) => {
    setSelectedProductIds((prev) =>
      prev.includes(productId)
        ? prev.filter((id) => id !== productId)
        : [...prev, productId]
    );
  };

  const handleSaveVideoAd = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanTitle = videoTitle.trim();
    if (!cleanTitle) return;

    const cleanVideoUrl =
      videoUrl.trim() ||
      (selectedProductIds.length > 0 ? 'reel://custom-showcase' : '');
    if (!cleanVideoUrl) {
      setVideoNotice(
        'Please upload a video file, paste a video URL, or tag at least 1 product.'
      );
      return;
    }

    const primaryProdId = selectedProductIds[0];
    const primaryProd = products.find((p) => p.id === primaryProdId);
    const resolvedPoster =
      videoPoster.trim() || (primaryProd ? getProductThumb(primaryProd) : undefined);

    if (editingVideoId) {
      const updated = videoAds.map((v) =>
        v.id === editingVideoId
          ? {
              ...v,
              title: cleanTitle,
              caption: videoCaption.trim(),
              badge: videoBadge.trim() || 'VIDEO AD',
              videoUrl: cleanVideoUrl,
              posterImage: resolvedPoster,
              linkedProductId: primaryProdId || undefined,
              linkedProductIds:
                selectedProductIds.length > 0 ? selectedProductIds : undefined,
              targetCategory: videoCategory || 'All',
              active: videoActive,
            }
          : v
      );
      onUpdateVideoAds(updated);
      setVideoNotice('Video Ad updated and live on Home screen!');
    } else {
      const nextAd: VideoAd = {
        id: `videoad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        caption: videoCaption.trim(),
        badge: videoBadge.trim() || 'VIDEO AD',
        videoUrl: cleanVideoUrl,
        posterImage: resolvedPoster,
        linkedProductId: primaryProdId || undefined,
        linkedProductIds:
          selectedProductIds.length > 0 ? selectedProductIds : undefined,
        targetCategory: videoCategory || 'All',
        active: videoActive,
        createdAt: Date.now(),
      };
      onUpdateVideoAds([nextAd, ...videoAds]);
      setVideoNotice('New Video Ad published to Home showcase!');
    }
    resetVideoForm();
  };

  const handleEditVideoAd = (ad: VideoAd) => {
    setEditingVideoId(ad.id);
    setVideoTitle(ad.title);
    setVideoCaption(ad.caption || '');
    setVideoBadge(ad.badge || 'VIDEO AD');
    setVideoUrl(ad.videoUrl || '');
    setVideoPoster(ad.posterImage || '');
    setVideoCategory(ad.targetCategory || 'All');
    const initialIds = Array.from(
      new Set([
        ...(ad.linkedProductId ? [ad.linkedProductId] : []),
        ...(ad.linkedProductIds || []),
      ])
    );
    setSelectedProductIds(initialIds);
    setVideoActive(ad.active !== false);
    setVideoUploadStatus('');
    setVideoNotice('');
  };

  const handleMoveVideoAd = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= videoAds.length) return;
    const copy = [...videoAds];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    onUpdateVideoAds(copy);
  };

  const handleToggleVideoActive = (adId: string) => {
    onUpdateVideoAds(
      videoAds.map((v) =>
        v.id === adId ? { ...v, active: v.active === false } : v
      )
    );
  };

  const handleDeleteVideoAd = (ad: VideoAd) => {
    void deleteMediaFromVault(ad.videoUrl);
    void deleteMediaFromVault(ad.posterImage);
    onUpdateVideoAds(videoAds.filter((v) => v.id !== ad.id));
    if (editingVideoId === ad.id) resetVideoForm();
  };

  return (
    <div className="space-y-5">
      {/* Header + Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-pink-100">
        <div>
          <h3 className="font-display font-extrabold text-base sm:text-lg text-[#231713]">
            Unlimited Banners &amp; Video Ads Manager
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            Upload unlimited offer banners &amp; shoppable ad videos linked directly to your live inventory ({products.length} products).
          </p>
        </div>

        <div className="flex items-center gap-1.5 p-1 rounded-xl bg-pink-50 border border-pink-200">
          <button
            type="button"
            onClick={() => setSubTab('banners')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === 'banners'
                ? 'bg-[#D81B60] text-white shadow-xs'
                : 'text-[#880E4F] hover:bg-white'
            }`}
          >
            <ImagePlus className="w-4 h-4" />
            <span>Promo Banners ({heroBanners.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('videos')}
            className={`min-h-[38px] px-3.5 rounded-lg text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              subTab === 'videos'
                ? 'bg-[#D81B60] text-white shadow-xs'
                : 'text-[#880E4F] hover:bg-white'
            }`}
          >
            <Video className="w-4 h-4" />
            <span>Video Ads ({videoAds.length})</span>
          </button>
        </div>
      </div>

      {/* ================================================================
          SUB-TAB 1: UNLIMITED PROMOTIONAL BANNERS CREATOR & EDITOR
          ================================================================ */}
      {subTab === 'banners' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveBanner}
            className="p-4 rounded-2xl bg-pink-50/50 border border-pink-200 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display font-extrabold text-sm text-[#880E4F] flex items-center gap-1.5">
                {editingBannerId ? (
                  <>
                    <Edit3 className="w-4 h-4" />
                    <span>Edit Promotional Banner</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    <span>Create New Promotional Banner</span>
                  </>
                )}
              </h4>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={heroSliderEnabled}
                    onChange={onToggleHeroSlider}
                    className="w-4 h-4 accent-[#D81B60]"
                  />
                  <span>Show Carousel on Home</span>
                </label>
                {editingBannerId && (
                  <button
                    type="button"
                    onClick={resetBannerForm}
                    className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>
            </div>

            {bannerNotice && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                {bannerNotice}
              </div>
            )}

            {/* Live Banner Preview */}
            {(bannerTitle || resolvedBannerPreview) && (
              <div className="relative h-32 sm:h-40 rounded-xl overflow-hidden bg-gradient-to-r from-[#880E4F] to-[#D81B60] border border-pink-200">
                {resolvedBannerPreview && (
                  <img
                    src={resolvedBannerPreview}
                    alt="Banner preview"
                    referrerPolicy="no-referrer"
                    className="absolute inset-0 w-full h-full object-cover"
                    loading="lazy"
                    decoding="async"
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-[#36051B]/90 via-[#6A0A36]/70 to-transparent" />
                <div className="relative z-10 h-full max-w-[70%] px-4 py-3 flex flex-col justify-center">
                  <span className="text-[10px] font-extrabold text-[#FFE500] truncate">
                    {bannerTag || 'SPECIAL OFFER'}
                  </span>
                  <p className="font-display font-extrabold text-sm sm:text-base text-white line-clamp-2 mt-0.5">
                    {bannerTitle || 'Your Banner Headline'}
                  </p>
                  {bannerSubtitle && (
                    <p className="text-[11px] text-pink-100 line-clamp-1 mt-0.5">
                      {bannerSubtitle}
                    </p>
                  )}
                  <span className="mt-2 inline-flex items-center self-start px-3 py-1 rounded-lg bg-white text-[#AD1457] text-[11px] font-extrabold">
                    {bannerCta || 'Shop Now'} →
                  </span>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Offer Tag (e.g. 50% OFF)
                </label>
                <input
                  type="text"
                  value={bannerTag}
                  onChange={(e) => setBannerTag(e.target.value)}
                  placeholder="MEGA SALE • 50% OFF"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Banner Headline *
                </label>
                <input
                  type="text"
                  required
                  value={bannerTitle}
                  onChange={(e) => setBannerTitle(e.target.value)}
                  placeholder="e.g. Mega Winter Sale – Up to 60% OFF"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Subtitle (Optional)
                </label>
                <input
                  type="text"
                  value={bannerSubtitle}
                  onChange={(e) => setBannerSubtitle(e.target.value)}
                  placeholder="Warm jackets, blankets & festive styles"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Opens Category
                </label>
                <select
                  value={bannerCategory}
                  onChange={(e) => setBannerCategory(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                >
                  {storeSettings.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      Category: {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Or Opens Specific Product
                </label>
                <select
                  value={bannerLinkedProductId}
                  onChange={(e) => setBannerLinkedProductId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                >
                  <option value="">Any / Use Category Above</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} ({formatINR(p.price)})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Banner Image Upload (Gallery / Camera / Paste URL) */}
            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-slate-700">
                Banner Image (Upload from Phone Gallery, Camera, or Paste URL)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={bannerImage}
                  onChange={(e) => setBannerImage(e.target.value)}
                  placeholder="Paste banner image URL or upload below..."
                  className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
                <label className="min-h-[40px] px-3.5 rounded-xl bg-white border border-[#D81B60] text-[#AD1457] hover:bg-pink-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                  {bannerUploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <ImagePlus className="w-4 h-4" />
                  )}
                  <span>Gallery</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleBannerFilePick(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                  <Camera className="w-4 h-4 text-[#D81B60]" />
                  <span>Camera</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleBannerFilePick(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex items-center gap-3 flex-wrap">
                <input
                  type="text"
                  value={bannerCta}
                  onChange={(e) => setBannerCta(e.target.value)}
                  placeholder="Button text (Shop Now)"
                  className="w-40 h-9 px-3 rounded-xl bg-white border border-slate-300 text-xs font-semibold"
                />
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={bannerActive}
                    onChange={(e) => setBannerActive(e.target.checked)}
                    className="w-4 h-4 accent-[#D81B60]"
                  />
                  <span>Active on Home Screen</span>
                </label>
              </div>

              <button
                type="submit"
                disabled={bannerUploading}
                className="min-h-[42px] px-5 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>
                  {editingBannerId ? 'Save Banner Changes' : 'Add Banner to Carousel'}
                </span>
              </button>
            </div>
          </form>

          {/* All Banners List with Reorder, Active Toggle, Edit, Delete */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-extrabold text-slate-800">
                Saved Banners ({heroBanners.length} total · {activeBannersCount} active on Home)
              </p>
            </div>

            {heroBanners.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-600">
                No banners added yet. Use the creator above to add unlimited promotional banners.
              </div>
            ) : (
              heroBanners.map((b, idx) => {
                const linkedProd = products.find((p) => p.id === b.linkedProductId);
                const isActive = b.active !== false;
                return (
                  <div
                    key={b.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-3 ${
                      isActive
                        ? 'bg-white border-slate-200'
                        : 'bg-slate-50 border-slate-200 opacity-70'
                    }`}
                  >
                    <ResolvedThumbImg
                      src={b.image}
                      alt={b.title}
                      className="w-full sm:w-28 h-24 sm:h-16 rounded-lg object-cover border border-slate-200 shrink-0"
                    />

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-extrabold text-[#D81B60]">
                          #{idx + 1} · {b.tag}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {isActive ? 'Active' : 'Hidden'}
                        </span>
                      </div>
                      <p className="font-display font-bold text-sm text-slate-900 truncate">
                        {b.title}
                      </p>
                      <p className="text-[11px] text-slate-600 truncate">
                        {linkedProd
                          ? `Opens Product: ${linkedProd.title} (${formatINR(linkedProd.price)})`
                          : `Opens Category: ${b.targetCategory}`}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveBanner(idx, -1)}
                        aria-label="Move banner up"
                        title="Move Up"
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowUp className="w-4 h-4 text-slate-700" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === heroBanners.length - 1}
                        onClick={() => handleMoveBanner(idx, 1)}
                        aria-label="Move banner down"
                        title="Move Down"
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowDown className="w-4 h-4 text-slate-700" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleBannerActive(b.id)}
                        title={isActive ? 'Hide from Home' : 'Show on Home'}
                        className={`h-9 px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        {isActive ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                        <span>{isActive ? 'Live' : 'Off'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditBanner(b)}
                        aria-label={`Edit ${b.title}`}
                        className="h-9 px-2.5 rounded-lg border border-pink-200 bg-pink-50 text-[#AD1457] hover:bg-pink-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteBanner(b)}
                        aria-label={`Delete ${b.title}`}
                        className="w-9 h-9 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* ================================================================
          SUB-TAB 2: UNLIMITED VIDEO ADS UPLOADER & PRODUCT TAGGER
          ================================================================ */}
      {subTab === 'videos' && (
        <div className="space-y-5">
          <form
            onSubmit={handleSaveVideoAd}
            className="p-4 rounded-2xl bg-pink-50/50 border border-pink-200 space-y-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="font-display font-extrabold text-sm text-[#880E4F] flex items-center gap-1.5">
                {editingVideoId ? (
                  <>
                    <Edit3 className="w-4 h-4" />
                    <span>Edit Advertisement Video</span>
                  </>
                ) : (
                  <>
                    <Video className="w-4 h-4" />
                    <span>Upload / Add New Advertisement Video</span>
                  </>
                )}
              </h4>
              {editingVideoId && (
                <button
                  type="button"
                  onClick={resetVideoForm}
                  className="px-2.5 py-1 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            {videoNotice && (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                {videoNotice}
              </div>
            )}

            {/* Video File Upload or Paste URL */}
            <div className="space-y-2">
              <label className="block text-[11px] font-bold text-slate-700">
                Video Source (Upload MP4/WebM/MOV from Phone, Record, or Paste Video URL)
              </label>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={videoUrl}
                  onChange={(e) => setVideoUrl(e.target.value)}
                  placeholder="Paste direct .mp4 / .webm / YouTube URL or upload from phone..."
                  className="flex-1 min-w-[200px] h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
                <label className="min-h-[40px] px-3.5 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer shadow-xs">
                  {videoUploading ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>Upload Video</span>
                  <input
                    type="file"
                    accept="video/*"
                    className="hidden"
                    onChange={(e) => {
                      void handleVideoFilePick(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="min-h-[40px] px-3.5 rounded-xl bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer">
                  <Camera className="w-4 h-4 text-[#D81B60]" />
                  <span>Record</span>
                  <input
                    type="file"
                    accept="video/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      void handleVideoFilePick(e.target.files?.[0]);
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
              {videoUploadStatus && (
                <p className="text-[11px] font-bold text-emerald-700">
                  {videoUploadStatus}
                </p>
              )}
            </div>

            {/* Live Video Preview */}
            {resolvedVideoPreview && !resolvedVideoPreview.includes('youtu') && (
              <div className="w-44 h-60 rounded-2xl overflow-hidden bg-black border border-pink-200 shadow-sm">
                <video
                  src={resolvedVideoPreview}
                  poster={resolvedPosterPreview}
                  autoPlay
                  muted
                  loop
                  playsInline
                  controls
                  className="w-full h-full object-cover"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Video Title *
                </label>
                <input
                  type="text"
                  required
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  placeholder="e.g. Winter Puffer Jacket Live Lookbook"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Offer Tag / Badge
                </label>
                <input
                  type="text"
                  value={videoBadge}
                  onChange={(e) => setVideoBadge(e.target.value)}
                  placeholder="TRENDING / 50% OFF"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Ad Caption
                </label>
                <input
                  type="text"
                  value={videoCaption}
                  onChange={(e) => setVideoCaption(e.target.value)}
                  placeholder="Short punchy offer caption shown on the reel"
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-700 mb-1">
                  Fallback Category
                </label>
                <select
                  value={videoCategory}
                  onChange={(e) => setVideoCategory(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-sm"
                >
                  {storeSettings.categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Optional Custom Poster Image */}
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={videoPoster}
                onChange={(e) => setVideoPoster(e.target.value)}
                placeholder="Optional Cover Thumbnail URL (auto-uses tagged product photo if empty)"
                className="flex-1 min-w-[200px] h-9 px-3 rounded-xl bg-white border border-slate-300 text-xs"
              />
              <label className="h-9 px-3 rounded-xl bg-white border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer">
                <ImagePlus className="w-3.5 h-3.5 text-[#D81B60]" />
                <span>Upload Cover</span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    void handlePosterFilePick(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>

            {/* Multi-Product Tagger (Synced with Live Inventory) */}
            <div className="p-3 rounded-xl bg-white border border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
                  <ShoppingBag className="w-4 h-4 text-[#D81B60]" />
                  <span>
                    Tag Store Products on Video ({selectedProductIds.length} selected)
                  </span>
                </p>
                {selectedProductIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedProductIds([])}
                    className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer"
                  >
                    Clear Selection
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={productSearch}
                  onChange={(e) => setProductSearch(e.target.value)}
                  placeholder="Search products to tag (newly added products appear instantly)..."
                  className="w-full h-9 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-48 overflow-y-auto pr-1">
                {filteredProductsForPicker.map((prod) => {
                  const selected = selectedProductIds.includes(prod.id);
                  const thumb = getProductThumb(prod);
                  return (
                    <button
                      key={prod.id}
                      type="button"
                      onClick={() => toggleProductTag(prod.id)}
                      className={`p-2 rounded-xl border text-left flex items-center gap-2 transition-colors cursor-pointer ${
                        selected
                          ? 'bg-pink-50 border-[#D81B60]'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="w-9 h-9 rounded-lg overflow-hidden bg-slate-100 shrink-0 border border-slate-200">
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={prod.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                        ) : (
                          <ShoppingBag className="w-4 h-4 m-auto text-slate-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-bold text-slate-900 truncate">
                          {prod.title}
                        </p>
                        <p className="text-[11px] font-semibold text-[#AD1457] tabular-nums">
                          {formatINR(prod.price)} · {prod.primaryCategory}
                        </p>
                      </div>
                      <span
                        className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 border ${
                          selected
                            ? 'bg-[#D81B60] border-[#D81B60] text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={videoActive}
                  onChange={(e) => setVideoActive(e.target.checked)}
                  className="w-4 h-4 accent-[#D81B60]"
                />
                <span>Active in Home Video Showcase</span>
              </label>

              <button
                type="submit"
                disabled={videoUploading}
                className="min-h-[42px] px-5 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Check className="w-4 h-4" />
                <span>
                  {editingVideoId ? 'Save Video Ad Changes' : 'Publish Video Ad'}
                </span>
              </button>
            </div>
          </form>

          {/* All Video Ads List */}
          <div className="space-y-2.5">
            <p className="text-xs font-extrabold text-slate-800">
              Saved Video Ads ({videoAds.length} total · {activeVideosCount} active on Home)
            </p>

            {videoAds.length === 0 ? (
              <div className="p-6 rounded-xl bg-slate-50 border border-slate-200 text-center text-xs text-slate-600">
                No video ads yet. Upload a video from your phone or paste a video link above!
              </div>
            ) : (
              videoAds.map((ad, idx) => {
                const taggedIds = Array.from(
                  new Set([
                    ...(ad.linkedProductId ? [ad.linkedProductId] : []),
                    ...(ad.linkedProductIds || []),
                  ])
                );
                const taggedProducts = taggedIds
                  .map((id) => products.find((p) => p.id === id))
                  .filter((p): p is Product => Boolean(p));
                const isActive = ad.active !== false;

                return (
                  <div
                    key={ad.id}
                    className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center gap-3 ${
                      isActive
                        ? 'bg-white border-slate-200'
                        : 'bg-slate-50 border-slate-200 opacity-70'
                    }`}
                  >
                    <div className="w-20 h-24 rounded-xl overflow-hidden bg-black border border-slate-200 shrink-0">
                      <ResolvedMiniVideoPreview
                        videoUrl={ad.videoUrl}
                        posterImage={ad.posterImage}
                        title={ad.title}
                      />
                    </div>

                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-[11px] font-extrabold text-[#D81B60]">
                          #{idx + 1} · {ad.badge || 'VIDEO AD'}
                        </span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                            isActive
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {isActive ? 'Active' : 'Hidden'}
                        </span>
                      </div>
                      <p className="font-display font-bold text-sm text-slate-900 truncate">
                        {ad.title}
                      </p>
                      {ad.caption && (
                        <p className="text-[11px] text-slate-600 line-clamp-1">
                          {ad.caption}
                        </p>
                      )}
                      <p className="text-[11px] font-semibold text-slate-700 truncate">
                        {taggedProducts.length > 0
                          ? `Tagged: ${taggedProducts.map((p) => p.title).join(', ')}`
                          : `Collection: ${ad.targetCategory || 'All'}`}
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveVideoAd(idx, -1)}
                        aria-label="Move video ad up"
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowUp className="w-4 h-4 text-slate-700" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === videoAds.length - 1}
                        onClick={() => handleMoveVideoAd(idx, 1)}
                        aria-label="Move video ad down"
                        className="w-9 h-9 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-35 flex items-center justify-center cursor-pointer"
                      >
                        <ArrowDown className="w-4 h-4 text-slate-700" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleVideoActive(ad.id)}
                        className={`h-9 px-2.5 rounded-lg border text-xs font-bold inline-flex items-center gap-1 cursor-pointer ${
                          isActive
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                            : 'border-slate-300 bg-white text-slate-700'
                        }`}
                      >
                        {isActive ? (
                          <Eye className="w-3.5 h-3.5" />
                        ) : (
                          <EyeOff className="w-3.5 h-3.5" />
                        )}
                        <span>{isActive ? 'Live' : 'Off'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEditVideoAd(ad)}
                        className="h-9 px-2.5 rounded-lg border border-pink-200 bg-pink-50 text-[#AD1457] hover:bg-pink-100 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteVideoAd(ad)}
                        aria-label={`Delete ${ad.title}`}
                        className="w-9 h-9 rounded-lg border border-red-200 text-red-700 hover:bg-red-50 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
};
