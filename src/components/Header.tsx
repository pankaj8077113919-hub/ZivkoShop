import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Camera,
  Check,
  CheckCircle2,
  Headphones,
  Heart,
  Loader2,
  Mic,
  MicOff,
  PackageSearch,
  Search,
  ShoppingBag,
  Wallet,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { CategoryConfig, CategoryId, Product, StoreSettings } from '../types';
import { resolveCategoryCutoutThumbnail } from '../utils/categoryThumbnails';
import { compressFileUnder150KB } from '../utils/imageCompressor';
import {
  expandSearchTokens,
  isSpeechRecognitionSupported,
  SpeechRecognitionInstance,
  startVoiceRecognition,
} from '../utils/voiceSupport';

interface HeaderProps {
  products: Product[];
  searchQuery: string;
  selectedCategory: CategoryId;
  selectedSubCategory: string;
  isOffersActive?: boolean;
  cartCount: number;
  cartPulseKey: number;
  showCartAddedBanner: boolean;
  myOrdersCount: number;
  wishlistCount: number;
  storeSettings: StoreSettings;
  onSearchChange: (q: string) => void;
  onSearchCommit: (q: string) => void;
  onSelectSuggestion: (product: Product) => void;
  onSelectCategory: (cat: CategoryId) => void;
  onSelectSubCategory: (sub: string) => void;
  onSelectOffers?: () => void;
  onOpenCustomerCare?: () => void;
  onOpenCart: () => void;
  onDismissCartBanner: () => void;
  onOpenWishlist: () => void;
  onOpenTrackOrder: () => void;
  onOpenWallet?: () => void;
  walletBalance?: number;
  onOpenAdmin: (secretPin?: string) => void;
  onOpenDelivery?: (secretPin?: string) => void;
  onOpenSeller?: (secretPin?: string) => void;
  onLogoClick: () => void;
  soundEnabled?: boolean;
  onToggleSound?: () => void;
  onPhotoSearch?: (imageDataUrl: string) => void;
  isPhotoSearching?: boolean;
  onVoiceFeedback?: (message: string) => void;
}

const SHORT_CATEGORY_LABELS: Record<string, string> = {
  All: 'For You',
  'Winter Wear': 'Winter',
  Women: "Women's",
  Men: "Men's",
  Kids: 'Kids',
  Footwear: 'Footwear',
  Groceries: 'Grocery',
  Fashion: 'Fashion',
};

export const Header: React.FC<HeaderProps> = ({
  products,
  searchQuery,
  selectedCategory,
  selectedSubCategory,
  isOffersActive = false,
  cartCount,
  cartPulseKey,
  showCartAddedBanner,
  myOrdersCount,
  wishlistCount,
  storeSettings,
  onSearchChange,
  onSearchCommit,
  onSelectSuggestion,
  onSelectCategory,
  onSelectSubCategory,
  onSelectOffers,
  onOpenCustomerCare,
  onOpenCart,
  onDismissCartBanner,
  onOpenWishlist,
  onOpenTrackOrder,
  onOpenWallet,
  walletBalance = 0,
  onOpenAdmin,
  onOpenDelivery,
  onOpenSeller,
  onLogoClick,
  onPhotoSearch,
  isPhotoSearching = false,
  onVoiceFeedback,
}) => {
  const [isListening, setIsListening] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const searchContainerRef = useRef<HTMLDivElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const logoTapTimestampsRef = useRef<number[]>([]);
  const voiceSupported = isSpeechRecognitionSupported();
  const showVoiceButton = storeSettings.featureFlags.voiceSearch;

  useEffect(() => {
    const handleOutsideClick = (e: PointerEvent) => {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchFocused(false);
      }
    };
    document.addEventListener('pointerdown', handleOutsideClick);
    return () => document.removeEventListener('pointerdown', handleOutsideClick);
  }, []);

  const isDark = storeSettings.themeMode === 'dark';

  const visibleCategories: CategoryConfig[] = useMemo(
    () => (storeSettings.categories || []).filter((c) => c.visible),
    [storeSettings.categories]
  );

  const activeCategoryConfig = visibleCategories.find(
    (c) => c.id === selectedCategory
  );
  const subCategories = activeCategoryConfig?.subCategories || [];

  const resolveSecretPortalTrigger = (
    val: string
  ): { role: 'admin' | 'delivery' | 'seller'; secretPin?: string } | null => {
    const trimmed = val.trim();
    const compact = trimmed.replace(/\s+/g, '');
    const normalized = trimmed.toLowerCase();
    if (
      compact === '316191' ||
      normalized === 'admin' ||
      normalized === 'storeadmin'
    ) {
      return {
        role: 'admin',
        secretPin: compact === '316191' ? '316191' : undefined,
      };
    }
    if (compact === '112233') {
      return { role: 'delivery', secretPin: '112233' };
    }
    if (compact === '445566') {
      return { role: 'seller', secretPin: '445566' };
    }
    return null;
  };

  const triggerPortalUnlock = (
    trigger: { role: 'admin' | 'delivery' | 'seller'; secretPin?: string }
  ) => {
    onSearchChange('');
    setSearchFocused(false);
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    if (trigger.role === 'delivery' && onOpenDelivery) {
      onOpenDelivery(trigger.secretPin);
      return;
    }
    if (trigger.role === 'seller' && onOpenSeller) {
      onOpenSeller(trigger.secretPin);
      return;
    }
    onOpenAdmin(trigger.secretPin);
  };

  const handleSearchInputChange = (nextValue: string) => {
    const trigger = resolveSecretPortalTrigger(nextValue);
    if (trigger) {
      triggerPortalUnlock(trigger);
      return;
    }
    onSearchChange(nextValue);
    setSearchFocused(true);
  };

  const handleLogoSecretTap = () => {
    const now = Date.now();
    const recentTaps = [
      ...logoTapTimestampsRef.current.filter((ts) => now - ts <= 2500),
      now,
    ];
    if (recentTaps.length >= 5) {
      logoTapTimestampsRef.current = [];
      setSearchFocused(false);
      onOpenAdmin('316191');
      return;
    }
    logoTapTimestampsRef.current = recentTaps;
    onLogoClick();
  };

  const displayShopName = storeSettings.shopName?.trim() || 'Pankaj Mega Mart';

  // Live Smart Search Auto-Suggestions (2+ letters)
  const suggestions = useMemo(() => {
    if (!storeSettings.featureFlags.smartSearchSuggestions) return [];
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2 || resolveSecretPortalTrigger(trimmed)) return [];
    const tokens = expandSearchTokens(trimmed);
    if (tokens.length === 0) return [];

    return products
      .filter((p) => {
        const hay = [
          p.title,
          p.brand,
          p.primaryCategory,
          p.subCategory || '',
          ...p.categories,
        ]
          .join(' ')
          .toLowerCase();
        return tokens.some((tok) => hay.includes(tok));
      })
      .slice(0, 6);
  }, [
    products,
    searchQuery,
    storeSettings.featureFlags.smartSearchSuggestions,
  ]);

  const showSuggestions = searchFocused && suggestions.length > 0;

  // Build horizontal 3D pop-out category tiles with transparent cut-out product visuals
  const visualCategories = useMemo(() => {
    const items = visibleCategories.map((cat) => ({
      id: cat.id,
      label: SHORT_CATEGORY_LABELS[cat.id] || cat.label,
      thumb: resolveCategoryCutoutThumbnail(cat.id),
      isOffers: false,
    }));

    // Add dedicated Offers visual tile at the end with its own 3D cut-out visual
    items.push({
      id: '__offers__',
      label: 'Offers',
      thumb: resolveCategoryCutoutThumbnail('Offers'),
      isOffers: true,
    });

    return items;
  }, [visibleCategories]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchQuery.trim();
    const trigger = resolveSecretPortalTrigger(trimmed);
    if (trigger) {
      triggerPortalUnlock(trigger);
      return;
    }
    setSearchFocused(false);
    if (trimmed) onSearchCommit(trimmed);
  };

  const handleToggleVoice = () => {
    if (!voiceSupported) {
      onVoiceFeedback?.(
        'Voice search is not supported in this browser. Please type to search.'
      );
      return;
    }
    if (isListening) {
      recognitionRef.current?.stop();
      setIsListening(false);
      return;
    }
    recognitionRef.current = startVoiceRecognition({
      lang: 'hi-IN',
      onStart: () => {
        setIsListening(true);
        onVoiceFeedback?.('सुन रहे हैं... बोलिए (जैसे "बच्चों का स्वेटर" या "जूते दिखाओ")');
      },
      onResult: (transcript, isFinal) => {
        const trigger = resolveSecretPortalTrigger(transcript);
        if (trigger) {
          triggerPortalUnlock(trigger);
          return;
        }
        onSearchChange(transcript);
        setSearchFocused(true);
        if (isFinal) {
          onSearchCommit(transcript);
          setSearchFocused(false);
        }
      },
      onEnd: () => setIsListening(false),
      onError: () => {
        setIsListening(false);
        onVoiceFeedback?.('माइक की अनुमति दें या दोबारा बोलें।');
      },
    });
  };

  const handlePhotoFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onPhotoSearch) return;
    try {
      const compressed = await compressFileUnder150KB(file);
      onPhotoSearch(compressed.dataUrl);
    } catch {
      onVoiceFeedback?.('फोटो पढ़ने में समस्या आई। कृपया दूसरी फोटो चुनें।');
    }
  };

  const renderSuggestionsDropdown = () => {
    if (!showSuggestions) return null;
    return (
      <div
        role="listbox"
        aria-label="Product suggestions"
        className={`absolute left-0 right-0 top-[calc(100%+6px)] z-50 rounded-2xl border shadow-xl overflow-hidden ${
          isDark
            ? 'bg-[#182032] border-white/15 text-white'
            : 'bg-white border-gray-200 text-gray-900'
        }`}
      >
        <div
          className={`px-3.5 py-2 text-[11px] font-semibold border-b flex items-center justify-between ${
            isDark
              ? 'bg-[#111827] border-white/10 text-slate-300'
              : 'bg-gray-50 border-gray-100 text-gray-500'
          }`}
        >
          <span>Matching Products</span>
          <span>{suggestions.length} found</span>
        </div>
        <ul className="divide-y divide-gray-100 max-h-80 overflow-y-auto">
          {suggestions.map((item) => {
            const thumb =
              item.colors?.[0]?.photos?.[0]?.url ||
              item.colors?.[0]?.image ||
              item.image ||
              item.images?.[0];
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setSearchFocused(false);
                    onSearchCommit(searchQuery.trim());
                    onSelectSuggestion(item);
                  }}
                  className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer touch-manipulation ${
                    isDark ? 'hover:bg-white/5' : 'hover:bg-gray-50'
                  }`}
                >
                  <div className="w-11 h-11 rounded-lg overflow-hidden bg-gray-100 border border-gray-100 shrink-0 flex items-center justify-center">
                    {thumb ? (
                      <img
                        src={thumb}
                        alt={item.title}
                        loading="lazy"
                        decoding="async"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span className="text-xs font-bold text-gray-500">
                        {item.brand.slice(0, 2).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs sm:text-sm font-medium truncate">
                      {item.title}
                    </p>
                    <p
                      className={`text-[11px] truncate ${
                        isDark ? 'text-slate-400' : 'text-gray-500'
                      }`}
                    >
                      {item.brand} · {item.primaryCategory}
                    </p>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-xs sm:text-sm font-bold">
                      {formatINR(item.price)}
                    </p>
                    {item.discountPercent > 0 && (
                      <p className="text-[10px] font-bold text-emerald-600">
                        {item.discountPercent}% OFF
                      </p>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    );
  };

  const iconButtonClass = `relative min-w-[40px] min-h-[40px] w-10 h-10 sm:w-11 sm:h-11 rounded-full inline-flex items-center justify-center transition-colors active:scale-95 shrink-0 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
    isDark
      ? 'text-slate-200 hover:bg-white/10'
      : 'text-white hover:bg-white/15'
  }`;

  return (
    <>
      {/* Hidden Shared Camera / Gallery Input for Visual Photo Search */}
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        onChange={handlePhotoFileSelected}
        className="hidden"
        aria-label="Search by photo"
      />

      {/* Rich Dark Pink Sticky Header */}
      <header
        ref={searchContainerRef}
        className={`sticky top-0 z-40 w-full max-w-full border-b ${
          isDark
            ? 'bg-[#111827] text-white border-white/10'
            : 'bg-[#D81B60] text-white border-white/15'
        }`}
      >
        {/* Row 1: Sticky Header */}
        <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-1.5 flex items-center justify-between gap-2">
          {/* Brand Title with Verified Store Badge */}
          <button
            type="button"
            onClick={handleLogoSecretTap}
            className="min-w-0 min-h-[38px] flex items-center gap-1.5 text-left rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white cursor-pointer touch-manipulation"
          >
            {storeSettings.shopLogoUrl && (
              <img
                src={storeSettings.shopLogoUrl}
                alt={displayShopName}
                decoding="async"
                className="w-7 h-7 rounded-lg object-cover border border-white/30 shrink-0"
              />
            )}
            <span className="font-display text-[15px] sm:text-lg font-extrabold tracking-tight truncate max-w-[132px] sm:max-w-none text-white">
              {displayShopName}
            </span>
            <BadgeCheck
              aria-label="Verified Store"
              className="w-4 h-4 text-white shrink-0"
            />
          </button>

          {/* Desktop Rounded Pill Search Bar */}
          <form
            onSubmit={handleSearchSubmit}
            className="hidden md:flex flex-1 max-w-xl relative items-center mx-4"
          >
            <Search
              aria-hidden="true"
              className="w-4 h-4 text-gray-400 absolute left-3.5 pointer-events-none"
            />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              placeholder={
                isListening
                  ? 'सुन रहे हैं... बोलिए (Hindi / English)'
                  : 'Search kurtis, jackets, shoes, groceries / कपड़े, किराना...'
              }
              aria-label="Search products in English or Hindi"
              className={`w-full h-10 pl-10 pr-28 rounded-full text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-white/60 ${
                isDark
                  ? 'bg-white/10 text-white placeholder:text-slate-400'
                  : 'bg-white text-gray-900 placeholder:text-gray-500'
              }`}
            />
            <div className="absolute right-2 flex items-center gap-0.5">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="p-1.5 text-gray-400 hover:text-gray-700 rounded-full cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              {showVoiceButton && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  aria-label={isListening ? 'Stop voice search' : 'Voice search'}
                  title="बोलकर खोजें (Voice Search)"
                  className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                    isListening
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'text-gray-500 hover:text-[#F43397]'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>
              )}
              {onPhotoSearch && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isPhotoSearching}
                  aria-label="Search by photo"
                  title="फ़ोटो से खोजें (Photo Search)"
                  className="p-1.5 rounded-full text-gray-500 hover:text-[#F43397] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isPhotoSearching ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#F43397]" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
            {renderSuggestionsDropdown()}
          </form>

          {/* Right Side: Clean Outline Icons (Customer Care Help, Wishlist, My Orders, Cart) */}
          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            {onOpenCustomerCare && (
              <button
                type="button"
                onClick={onOpenCustomerCare}
                aria-label="Customer Care Help - Customer Chat and Customer Call"
                title="Customer Care Help"
                className={`inline-flex items-center justify-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full whitespace-nowrap transition-colors active:scale-95 shrink-0 cursor-pointer touch-manipulation focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white ${
                  isDark
                    ? 'bg-pink-500/20 text-pink-300 hover:bg-pink-500/30'
                    : 'bg-white text-[#D81B60] hover:bg-pink-50 shadow-2xs'
                }`}
              >
                <Headphones className="w-4 h-4 stroke-[2] shrink-0" />
                <span>Help</span>
              </button>
            )}

            {storeSettings.featureFlags.wishlistEnabled && (
              <button
                type="button"
                onClick={onOpenWishlist}
                aria-label={`Open wishlist (${wishlistCount} saved)`}
                className={iconButtonClass}
              >
                <Heart
                  className={`w-[20px] h-[20px] stroke-[1.9] ${
                    wishlistCount > 0 ? 'fill-white text-white' : ''
                  }`}
                />
                {wishlistCount > 0 && (
                  <span className="absolute top-1 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-white text-[#D81B60] text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow-2xs">
                    {wishlistCount > 99 ? '99+' : wishlistCount}
                  </span>
                )}
              </button>
            )}

            {onOpenWallet && (
              <button
                type="button"
                onClick={onOpenWallet}
                aria-label={`मेरा वॉलेट (${formatINR(walletBalance)})`}
                title={`मेरा वॉलेट — ${formatINR(walletBalance)}`}
                className={iconButtonClass}
              >
                <Wallet className="w-[20px] h-[20px] stroke-[1.9]" />
                {walletBalance > 0 && (
                  <span className="absolute top-1 right-0 min-w-[18px] h-[16px] px-1 rounded-full bg-[#FFE500] text-[#111827] text-[9px] font-extrabold inline-flex items-center justify-center tabular-nums shadow-2xs">
                    ₹{walletBalance > 999 ? '999+' : walletBalance}
                  </span>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onOpenTrackOrder}
              aria-label={`My Orders (${myOrdersCount})`}
              className={iconButtonClass}
            >
              <PackageSearch className="w-[20px] h-[20px] stroke-[1.9]" />
              {myOrdersCount > 0 && (
                <span className="absolute top-1 right-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-white text-[#D81B60] text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow-2xs">
                  {myOrdersCount > 99 ? '99+' : myOrdersCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={onOpenCart}
              aria-label={`Cart (${cartCount} items)`}
              className={iconButtonClass}
            >
              <span
                key={`header-cart-icon-${cartPulseKey}`}
                className={`inline-flex items-center justify-center ${
                  cartPulseKey > 0 ? 'animate-cart-zoom text-[#FFE500]' : ''
                }`}
              >
                <ShoppingBag className="w-[20px] h-[20px] stroke-[1.9]" />
              </span>
              {cartCount > 0 && (
                <span
                  key={`header-cart-badge-${cartPulseKey}`}
                  className={`absolute top-1 right-0.5 min-w-[17px] h-[17px] px-1 rounded-full bg-white text-[#D81B60] text-[10px] font-extrabold inline-flex items-center justify-center tabular-nums shadow-2xs ${
                    cartPulseKey > 0 ? 'animate-cart-bounce' : ''
                  }`}
                >
                  {cartCount > 99 ? '99+' : cartCount}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Row 2 (Mobile): Compact Pill Search Bar */}
        <div className="md:hidden w-full px-3 pb-1.5">
          <form
            onSubmit={handleSearchSubmit}
            className="relative w-full flex items-center"
          >
            <Search
              aria-hidden="true"
              className="w-4 h-4 text-gray-400 absolute left-3 pointer-events-none shrink-0"
            />
            <input
              type="search"
              value={searchQuery}
              onFocus={() => setSearchFocused(true)}
              onChange={(e) => handleSearchInputChange(e.target.value)}
              placeholder={
                isListening
                  ? 'सुन रहे हैं... बोलिए (Hindi / English)'
                  : 'Search kurtis, jackets, shoes, groceries...'
              }
              aria-label="Search products in English or Hindi"
              className={`w-full min-w-0 py-1.5 pl-9 pr-24 rounded-full text-sm shadow-xs focus:outline-none focus:ring-2 focus:ring-white/60 ${
                isDark
                  ? 'bg-white/10 text-white placeholder:text-slate-400'
                  : 'bg-white text-gray-900 placeholder:text-gray-500'
              }`}
            />
            <div className="absolute right-1.5 flex items-center gap-0.5 shrink-0">
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  aria-label="Clear search"
                  className="p-1.5 text-gray-400 hover:text-gray-700 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              {showVoiceButton && (
                <button
                  type="button"
                  onClick={handleToggleVoice}
                  aria-label={isListening ? 'Stop voice search' : 'Voice search'}
                  title="बोलकर खोजें"
                  className={`p-1.5 rounded-full cursor-pointer touch-manipulation ${
                    isListening
                      ? 'bg-red-600 text-white animate-pulse'
                      : 'text-gray-500 active:text-[#F43397]'
                  }`}
                >
                  {isListening ? (
                    <MicOff className="w-4 h-4" />
                  ) : (
                    <Mic className="w-4 h-4" />
                  )}
                </button>
              )}
              {onPhotoSearch && (
                <button
                  type="button"
                  onClick={() => photoInputRef.current?.click()}
                  disabled={isPhotoSearching}
                  aria-label="Search by photo"
                  title="फ़ोटो से खोजें"
                  className="p-1.5 rounded-full text-gray-500 active:text-[#F43397] cursor-pointer touch-manipulation disabled:opacity-60"
                >
                  {isPhotoSearching ? (
                    <Loader2 className="w-4 h-4 animate-spin text-[#F43397]" />
                  ) : (
                    <Camera className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>
            {renderSuggestionsDropdown()}
          </form>
        </div>

        {/* Instant Green Cart Notification Bar right below Header on Add to Cart */}
        {showCartAddedBanner && cartCount > 0 && (
          <div
            key={`cart-top-banner-${cartPulseKey}`}
            role="status"
            aria-live="polite"
            className="animate-cart-banner w-full max-w-full bg-emerald-600 text-white border-t border-emerald-500"
          >
            <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <CheckCircle2 className="w-4 h-4 text-white shrink-0" />
                <p className="text-xs sm:text-sm font-bold truncate">
                  Added to Cart · Total: {cartCount}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onDismissCartBanner();
                    onOpenCart();
                  }}
                  className="min-h-[36px] h-9 px-3 rounded-full bg-white text-emerald-700 text-xs font-extrabold inline-flex items-center gap-1 whitespace-nowrap active:scale-95 cursor-pointer touch-manipulation"
                >
                  <span>View Cart</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onDismissCartBanner}
                  aria-label="Dismiss cart notification"
                  className="w-8 h-8 rounded-full hover:bg-white/15 text-white inline-flex items-center justify-center cursor-pointer touch-manipulation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* Row 3: Meesho-Style 3D Pop-Out Category Strip on Clean White Background */}
      <nav
        aria-label="Shop categories"
        className={`w-full max-w-full border-b mb-1 ${
          isDark
            ? 'bg-[#182032] border-white/10'
            : 'bg-white border-gray-200/80'
        }`}
      >
        <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 pt-8 sm:pt-9 pb-5 flex items-end gap-2.5 sm:gap-3.5 overflow-x-auto no-scrollbar">
          {visualCategories.map((cat) => {
            const isActive = cat.isOffers
              ? isOffersActive
              : !isOffersActive && selectedCategory === cat.id;

            return (
              <button
                key={cat.id}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  if (cat.isOffers && onSelectOffers) {
                    onSelectOffers();
                  } else if (!cat.isOffers) {
                    onSelectCategory(cat.id as CategoryId);
                  }
                }}
                className={`relative overflow-visible w-[68px] sm:w-[76px] h-[54px] sm:h-[62px] rounded-xl flex flex-col items-center justify-end px-1 pb-1.5 sm:pb-2 pt-0 shrink-0 transition-all cursor-pointer touch-manipulation focus-visible:outline-none group ${
                  isDark
                    ? 'bg-gradient-to-b from-slate-700/80 via-purple-950/75 to-purple-900/90'
                    : 'bg-gradient-to-b from-[#FAF8FC] via-[#F4EAFA] to-[#E9D7F7]'
                } ${
                  isActive
                    ? 'border-2 border-[#9c1c75] shadow-xs'
                    : isDark
                      ? 'border border-white/15 hover:border-purple-400/50'
                      : 'border border-gray-200 hover:border-[#9c1c75]/45'
                }`}
              >
                <img
                  src={cat.thumb}
                  alt={cat.label}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="-mt-8 sm:-mt-9 w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] object-contain pointer-events-none select-none drop-shadow-[0_4px_6px_rgba(88,28,135,0.16)] transition-transform duration-200 group-hover:-translate-y-0.5"
                />
                <span
                  className={`text-[11px] leading-tight truncate w-full text-center mt-0.5 ${
                    isActive
                      ? isDark
                        ? 'font-extrabold text-pink-200'
                        : 'font-extrabold text-[#9c1c75]'
                      : isDark
                        ? 'font-semibold text-slate-100'
                        : 'font-semibold text-[#1E1B4B]'
                  }`}
                >
                  {cat.label}
                </span>

                {isActive && (
                  <span
                    aria-hidden="true"
                    className={`absolute -bottom-2 left-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-[#9c1c75] text-white flex items-center justify-center shadow-xs ring-2 ${
                      isDark ? 'ring-[#182032]' : 'ring-white'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Clean Sub-Category Strip (when active category has sub-categories) */}
        {subCategories.length > 0 && !isOffersActive && (
          <div
            className={`border-t ${
              isDark
                ? 'border-white/10 bg-[#111827]'
                : 'border-purple-100 bg-[#FAF5FF]'
            }`}
          >
            <div className="w-full max-w-7xl mx-auto px-3 sm:px-6 py-2 flex items-center gap-2 overflow-x-auto no-scrollbar">
              <button
                type="button"
                onClick={() => onSelectSubCategory('')}
                className={`min-h-[36px] h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
                  !selectedSubCategory
                    ? 'bg-[#9c1c75] text-white font-bold shadow-2xs'
                    : isDark
                      ? 'bg-white/10 text-slate-300'
                      : 'bg-white border border-gray-200 text-[#1E1B4B] hover:border-[#9c1c75]/50'
                }`}
              >
                All {activeCategoryConfig?.label}
              </button>
              {subCategories.map((sub) => (
                <button
                  key={sub}
                  type="button"
                  onClick={() => onSelectSubCategory(sub)}
                  className={`min-h-[36px] h-9 px-3.5 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer touch-manipulation ${
                    selectedSubCategory === sub
                      ? 'bg-[#9c1c75] text-white font-bold shadow-2xs'
                      : isDark
                        ? 'bg-white/10 text-slate-300'
                        : 'bg-white border border-gray-200 text-[#1E1B4B] hover:border-[#9c1c75]/50'
                  }`}
                >
                  {sub}
                </button>
              ))}
            </div>
          </div>
        )}
      </nav>
    </>
  );
};
