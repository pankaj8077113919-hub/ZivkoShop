import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  Camera,
  Grid,
  Home,
  MapPin,
  Mic,
  Palette,
  RefreshCw,
  Search,
  ShoppingCart,
  User,
  X,
} from 'lucide-react';
import { APP_MODE } from '../shared/contracts.ts';
import type {
  BuyerProfile,
  CampaignDoc,
  CartItem,
  CategoryKey,
  FestivalThemeDoc,
  Locale,
  MasterOrder,
  ProductDoc,
  SavedAddress,
  ServiceablePincodeEntry,
  ThemePreferences,
  VideoReelDoc,
} from '../shared/contracts.ts';
import { ZIVKO_CAMPAIGNS } from '../shared/zivkoCampaignScheduler.ts';
import { ZIVKO_CATEGORIES, ZIVKO_PRODUCTS } from '../shared/zivkoCatalogEngine.ts';
import { ZIVKO_FESTIVAL_PRESETS, resolveActiveFestival } from '../shared/zivkoFestivalEngine.ts';
import { ZIVKO_VIDEO_REELS } from '../shared/zivkoVideoEngine.ts';
import type { ZivkoDynamicHelpConfigResponse, ZivkoEditablePolicyConfig } from '../shared/zivkoKnowledgeBase.ts';
import { rankZivkoProducts } from '../shared/zivkoSearchRanker.ts';
import {
  DEFAULT_THEME_ID,
  getCssVariablesForTheme,
  getPaletteById,
  resolveBrightness,
} from '../shared/zivkoThemeEngine.ts';
import { CartCheckoutView } from './components/CartCheckoutView.tsx';
import { CategoryListingView } from './components/CategoryListingView.tsx';
import { DeliveryPortalApp } from './components/DeliveryPortalApp.tsx';
import { FirstLaunchAuthGate } from './components/FirstLaunchAuthGate.tsx';
import { HomeFeed } from './components/HomeFeed.tsx';
import { MasterAdminPanel } from './components/MasterAdminPanel.tsx';
import { OrdersAccountView } from './components/OrdersAccountView.tsx';
import { ProductDetailView } from './components/ProductDetailView.tsx';
import { SellerPortalApp } from './components/SellerPortalApp.tsx';
import { ThemeSwitcherDrawer } from './components/ThemeSwitcherDrawer.tsx';
import { clearVerifiedEmailStorage, disableGoogleAutoSelect } from './components/EmailOtpBox.tsx';
import { notifyDispatchUpdated, subscribeDispatchUpdates } from './lib/dispatchSync.ts';
import {
  clearGoogleIdToken,
  clearStoredAuthSession,
  fetchDeviceOrders,
  loadCachedDeviceOrders,
  loadGuestOrderIds,
  loadSavedBuyerPhones,
  loadStoredAuthSession,
  saveStoredAuthSession,
} from './lib/guestOrders.ts';
import { t } from './lib/i18n.ts';

type ActiveRoute = 'home' | 'categories' | 'category' | 'cart' | 'account' | 'product';

const DEFAULT_PREFS: ThemePreferences = {
  paletteId: DEFAULT_THEME_ID,
  selectionMode: 'manual',
  brightnessMode: 'light',
  reduceMotion: false,
  useStandardOverride: false,
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const SELLER_PORTAL_ACTIVE_KEY = 'zk_seller_portal_active';
const SELLER_PORTAL_ID_KEY = 'zk_seller_portal_id';
const SELLER_LAUNCH_TOKEN_KEY = 'zk_seller_launch_token';

function sanitizeSellerIdHint(raw: string | null | undefined): string {
  const clean = (raw ?? '').trim();
  return /^sel-[a-zA-Z0-9_-]{3,40}$/.test(clean) ? clean : '';
}

function parsePortalRoute(win: Window): {
  entry: 'none' | 'admin' | 'seller' | 'delivery';
  sellerIdHint: string;
  explicitStorefront: boolean;
  urlToken: string;
} {
  const params = new URLSearchParams(win.location.search);
  const pathname = (win.location.pathname || '/').toLowerCase();
  const hash = (win.location.hash || '').toLowerCase();
  const viewParam = (params.get('view') || '').toLowerCase();
  const appParam = (params.get('app') || '').toLowerCase();
  const urlToken = (params.get('lt') || '').trim();

  // Strict route isolation: /admin, /delivery, and /seller pathnames always map to their respective portal
  if (pathname === '/admin' || pathname.startsWith('/admin/') || params.get('panel') === 'admin' || viewParam === 'admin') {
    return { entry: 'admin', sellerIdHint: '', explicitStorefront: false, urlToken };
  }
  if (pathname === '/delivery' || pathname.startsWith('/delivery/') || appParam === 'delivery' || viewParam === 'delivery') {
    return { entry: 'delivery', sellerIdHint: '', explicitStorefront: false, urlToken };
  }

  const sellerPathMatch = pathname.match(/^\/seller(?:\/([^/?#]+))?\/?$/i);
  const sellerHashMatch = hash.match(/^#\/?seller(?:\/([^/?#]+))?\/?(?:\?|$)/i);
  const isSellerUrl = Boolean(sellerPathMatch || sellerHashMatch || appParam === 'seller' || viewParam === 'seller');
  if (isSellerUrl) {
    const sellerIdHint = sanitizeSellerIdHint(
      params.get('sellerId') || sellerPathMatch?.[1] || sellerHashMatch?.[1] || ''
    );
    return { entry: 'seller', sellerIdHint, explicitStorefront: false, urlToken };
  }

  const explicitStorefront = viewParam === 'storefront' || viewParam === 'buyer';
  return { entry: 'none', sellerIdHint: '', explicitStorefront, urlToken };
}

function buildSellerPortalUrl(win: Window, sellerIdHint: string, token: string): string {
  const url = new URL(win.location.href);
  url.pathname = sellerIdHint ? `/seller/${encodeURIComponent(sellerIdHint)}` : '/seller';
  url.searchParams.set('view', 'seller');
  url.searchParams.set('app', 'seller');
  if (sellerIdHint) {
    url.searchParams.set('sellerId', sellerIdHint);
  } else {
    url.searchParams.delete('sellerId');
  }
  if (token) {
    url.searchParams.set('lt', token);
  }
  url.hash = sellerIdHint ? `#/seller/${sellerIdHint}` : '#/seller';
  return url.toString();
}

export default function App() {
  const [isolatedEntry, setIsolatedEntry] = useState<'none' | 'admin' | 'seller' | 'delivery'>(() => {
    if (typeof window === 'undefined') return 'none';
    const parsed = parsePortalRoute(window);
    if (parsed.entry !== 'none') return parsed.entry;
    if (parsed.explicitStorefront) return 'none';
    try {
      if (window.sessionStorage.getItem(SELLER_PORTAL_ACTIVE_KEY) === '1') {
        return 'seller';
      }
    } catch {
      // ignore storage restrictions
    }
    return 'none';
  });
  const [sellerIdHint, setSellerIdHint] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const parsed = parsePortalRoute(window);
    if (parsed.sellerIdHint) return parsed.sellerIdHint;
    try {
      return sanitizeSellerIdHint(
        window.sessionStorage.getItem(SELLER_PORTAL_ID_KEY) ||
          window.localStorage.getItem(SELLER_PORTAL_ID_KEY)
      );
    } catch {
      return '';
    }
  });
  const [portalToken, setPortalToken] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    const parsed = parsePortalRoute(window);
    if (parsed.entry === 'delivery') {
      try {
        if (parsed.urlToken) {
          window.localStorage.setItem('zk_delivery_launch_token', parsed.urlToken);
          return parsed.urlToken;
        }
        return window.localStorage.getItem('zk_delivery_launch_token') ?? '';
      } catch {
        return parsed.urlToken;
      }
    }
    const checkSeller =
      parsed.entry === 'seller' ||
      (!parsed.explicitStorefront &&
        parsed.entry === 'none' &&
        (() => {
          try {
            return window.sessionStorage.getItem(SELLER_PORTAL_ACTIVE_KEY) === '1';
          } catch {
            return false;
          }
        })());
    if (checkSeller) {
      try {
        if (parsed.urlToken) {
          window.localStorage.setItem(SELLER_LAUNCH_TOKEN_KEY, parsed.urlToken);
          window.sessionStorage.setItem(SELLER_LAUNCH_TOKEN_KEY, parsed.urlToken);
          return parsed.urlToken;
        }
        return (
          window.sessionStorage.getItem(SELLER_LAUNCH_TOKEN_KEY) ||
          window.localStorage.getItem(SELLER_LAUNCH_TOKEN_KEY) ||
          ''
        );
      } catch {
        return parsed.urlToken;
      }
    }
    return parsed.urlToken;
  });
  const [route, setRoute] = useState<ActiveRoute>('home');
  const [previousRoute, setPreviousRoute] = useState<ActiveRoute>('home');
  const [locale, setLocale] = useState<Locale>(() => readStorage<Locale>('zk_locale', 'en'));
  const [prefs, setPrefs] = useState<ThemePreferences>(() => readStorage<ThemePreferences>('zk_theme_prefs', DEFAULT_PREFS));
  const [pincode, setPincode] = useState<string>(() => {
    const saved = readStorage<string>('zk_pincode', '207123');
    return !saved || saved === '560038' ? '207123' : saved;
  });
  const [serviceablePincodes, setServiceablePincodes] = useState<ServiceablePincodeEntry[]>([
    { pincode: '207123', city: 'Kasganj', addedAt: '2026-01-01T00:00:00.000Z' },
  ]);
  const [wishlistIds, setWishlistIds] = useState<string[]>(() => readStorage<string[]>('zk_wishlist', []));
  const [cart, setCart] = useState<CartItem[]>(() => readStorage<CartItem[]>('zk_cart', []));
  const [recentlyViewedIds, setRecentlyViewedIds] = useState<string[]>(() => { const v = readStorage<unknown>('zk_recent', []); return Array.isArray(v) ? v : []; });
  const [previewFestivalId, setPreviewFestivalId] = useState<string | null>(null);
  const [copiedCoupon, setCopiedCoupon] = useState('');

  // Server-fetched authoritative data (seeded initially from shared catalogs so first paint is instant)
  const mergeCatalogProducts = (prev: ProductDoc[], incoming: ProductDoc[]): ProductDoc[] => {
  if (!Array.isArray(incoming) || incoming.length === 0) return prev;
  const byId = new Map<string, ProductDoc>();
  for (const item of prev) byId.set(item.id, item);
  for (const item of incoming) byId.set(item.id, item);
  return Array.from(byId.values());
};

  const [products, setProducts] = useState<ProductDoc[]>(ZIVKO_PRODUCTS);
  const [syncingStorefront, setSyncingStorefront] = useState(false);
  const [festivals, setFestivals] = useState<FestivalThemeDoc[]>(ZIVKO_FESTIVAL_PRESETS);
  const [serverActiveFestival, setServerActiveFestival] = useState<FestivalThemeDoc | null>(() =>
    resolveActiveFestival(ZIVKO_FESTIVAL_PRESETS, new Date().toISOString())
  );
  const [campaigns, setCampaigns] = useState<CampaignDoc[]>(ZIVKO_CAMPAIGNS);
  const [videos, setVideos] = useState<VideoReelDoc[]>(() => (Array.isArray(ZIVKO_VIDEO_REELS) ? ZIVKO_VIDEO_REELS.slice(0, 4) : []));
  const [hasMoreVideos, setHasMoreVideos] = useState<boolean>((Array.isArray(ZIVKO_VIDEO_REELS) && ZIVKO_VIDEO_REELS.length > 4));
  const [loadingMoreVideos, setLoadingMoreVideos] = useState(false);
  const [serverTime, setServerTime] = useState<string>(new Date().toISOString());
  const [orders, setOrders] = useState<MasterOrder[]>(() => loadCachedDeviceOrders());
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>([]);
  const [policyConfig, setPolicyConfig] = useState<ZivkoEditablePolicyConfig | null>(null);
  const [authToken, setAuthToken] = useState<string | null>(() => loadStoredAuthSession()?.token ?? null);
  const [userProfile, setUserProfile] = useState<BuyerProfile | null>(() => loadStoredAuthSession()?.user ?? null);
  const [gateVerifyOrderId, setGateVerifyOrderId] = useState<string>(() => {
    try {
      return (new URLSearchParams(window.location.search).get('gateVerify') || '').trim();
    } catch {
      return '';
    }
  });
  const [gateVerifyStatus, setGateVerifyStatus] = useState<{
    loading: boolean;
    verified: boolean;
    paymentStatus: string;
    status: string;
    checkedAt: string;
  } | null>(null);

  useEffect(() => {
    if (!gateVerifyOrderId) return;
    let active = true;
    setGateVerifyStatus({ loading: true, verified: false, paymentStatus: 'checking', status: '', checkedAt: '' });
    fetch(`/api/gate-verify?order=${encodeURIComponent(gateVerifyOrderId)}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        const pay = String(d?.paymentStatus || '').toLowerCase();
        setGateVerifyStatus({
          loading: false,
          verified: Boolean(d?.verified && pay === 'paid'),
          paymentStatus: pay || 'unknown',
          status: String(d?.status || ''),
          checkedAt: String(d?.checkedAt || ''),
        });
      })
      .catch(() => {
        if (!active) return;
        setGateVerifyStatus({
          loading: false,
          verified: false,
          paymentStatus: 'unverified',
          status: '',
          checkedAt: '',
        });
      });
    return () => {
      active = false;
    };
  }, [gateVerifyOrderId]);

  // Navigation & UI overlays
  const [selectedCategory, setSelectedCategory] = useState<CategoryKey>('for_you');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string | undefined>(undefined);
  const [searchQuery, setSearchQuery] = useState('');
  const [adminSessionToken, setAdminSessionTokenState] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = window.localStorage.getItem('zivko_admin_session_active');
      return saved && saved.trim().length > 0 ? saved.trim() : null;
    } catch {
      return null;
    }
  });
  const setAdminSessionToken = useCallback((next: string | null) => {
    setAdminSessionTokenState(next);
    if (typeof window === 'undefined') return;
    try {
      if (next && next.trim()) {
        window.localStorage.setItem('zivko_admin_session_active', next.trim());
      } else {
        window.localStorage.removeItem('zivko_admin_session_active');
      }
    } catch {
      // Ignore storage quota or privacy-mode restrictions
    }
  }, []);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [visualHint, setVisualHint] = useState<'blue' | 'teal' | 'wood' | 'dark' | 'amber' | 'festive' | undefined>();
  const [themeDrawerOpen, setThemeDrawerOpen] = useState(false);
  const [pincodeModalOpen, setPincodeModalOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [visualSearchOpen, setVisualSearchOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [unreadNotifications, setUnreadNotifications] = useState(0);
  const [accountInitialSubView, setAccountInitialSubView] = useState<'profile' | 'orders'>('profile');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    const duration = msg.length > 40 ? 5500 : 2800;
    window.setTimeout(() => setToastMsg(null), duration);
  };

  // Persist user preferences in localStorage
  useEffect(() => { localStorage.setItem('zk_locale', JSON.stringify(locale)); }, [locale]);
  useEffect(() => { localStorage.setItem('zk_theme_prefs', JSON.stringify(prefs)); }, [prefs]);
  useEffect(() => { localStorage.setItem('zk_pincode', JSON.stringify(pincode)); }, [pincode]);
  useEffect(() => { localStorage.setItem('zk_wishlist', JSON.stringify(wishlistIds)); }, [wishlistIds]);
  useEffect(() => { localStorage.setItem('zk_cart', JSON.stringify(cart)); }, [cart]);
  useEffect(() => { localStorage.setItem('zk_recent', JSON.stringify(recentlyViewedIds)); }, [recentlyViewedIds]);

  // Persist seller portal route & session lock across reloads, tab switches, and back navigation
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isolatedEntry === 'seller') {
      try {
        window.sessionStorage.setItem(SELLER_PORTAL_ACTIVE_KEY, '1');
        if (sellerIdHint) {
          window.sessionStorage.setItem(SELLER_PORTAL_ID_KEY, sellerIdHint);
          window.localStorage.setItem(SELLER_PORTAL_ID_KEY, sellerIdHint);
        }
        if (portalToken) {
          window.sessionStorage.setItem(SELLER_LAUNCH_TOKEN_KEY, portalToken);
          window.localStorage.setItem(SELLER_LAUNCH_TOKEN_KEY, portalToken);
        }
      } catch {
        // ignore storage restrictions
      }
      try {
        const nextUrl = buildSellerPortalUrl(window, sellerIdHint, portalToken);
        if (window.location.href !== nextUrl) {
          window.history.replaceState(window.history.state, '', nextUrl);
        }
      } catch {
        // ignore history errors
      }
    }
  }, [isolatedEntry, sellerIdHint, portalToken]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onNavChange = () => {
      const parsed = parsePortalRoute(window);
      if (parsed.entry === 'admin' || parsed.entry === 'delivery') {
        setIsolatedEntry(parsed.entry);
        if (parsed.urlToken) setPortalToken(parsed.urlToken);
        return;
      }
      if (parsed.entry === 'seller') {
        setIsolatedEntry('seller');
        if (parsed.sellerIdHint) setSellerIdHint(parsed.sellerIdHint);
        if (parsed.urlToken) setPortalToken(parsed.urlToken);
        return;
      }
      if (parsed.explicitStorefront) {
        try {
          window.sessionStorage.removeItem(SELLER_PORTAL_ACTIVE_KEY);
        } catch {
          // ignore
        }
        setIsolatedEntry('none');
        return;
      }
      // Keep Seller Portal locked on accidental browser Back if session lock is still active
      try {
        if (window.sessionStorage.getItem(SELLER_PORTAL_ACTIVE_KEY) === '1') {
          setIsolatedEntry('seller');
          const nextUrl = buildSellerPortalUrl(window, sellerIdHint, portalToken);
          window.history.replaceState(window.history.state, '', nextUrl);
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('popstate', onNavChange);
    window.addEventListener('hashchange', onNavChange);
    return () => {
      window.removeEventListener('popstate', onNavChange);
      window.removeEventListener('hashchange', onNavChange);
    };
  }, [sellerIdHint, portalToken]);

  // Clear any legacy unscoped addresses from browser storage
  useEffect(() => {
    try {
      localStorage.removeItem('zk_saved_addresses');
    } catch {
      // ignore
    }
  }, []);

  // Fetch server state (catalog, festivals, campaigns; orders & addresses strictly when signed in)
  const refreshServerData = async (token?: string | null, opts?: { showSyncToast?: boolean }) => {
    if (opts?.showSyncToast) setSyncingStorefront(true);
    try {
      const headers: Record<string, string> = {};
      if (token) headers.Authorization = `Bearer ${token}`;

      const [catRes, festRes, campRes, ordRes, addrRes, vidRes, cfgRes, pinRes] = await Promise.all([
        fetch('/api/catalog', { cache: 'no-store' }),
        fetch(`/api/festivals?pincode=${encodeURIComponent(pincode)}`, { cache: 'no-store' }),
        fetch('/api/campaigns', { cache: 'no-store' }),
        token ? fetch('/api/orders', { headers, cache: 'no-store' }) : Promise.resolve(null),
        token ? fetch('/api/addresses', { headers, cache: 'no-store' }) : Promise.resolve(null),
        fetch('/api/videos?offset=0&limit=4', { cache: 'no-store' }),
        fetch('/api/help-config', { cache: 'no-store' }).catch(() => null),
        fetch('/api/serviceable-pincodes', { cache: 'no-store' }).catch(() => null),
      ]);
      if (pinRes && pinRes.ok) {
        const pd = (await pinRes.json()) as { serviceablePincodes?: ServiceablePincodeEntry[] };
        if (Array.isArray(pd.serviceablePincodes) && pd.serviceablePincodes.length > 0) {
          const list = pd.serviceablePincodes;
          setServiceablePincodes(list);
          const preferred =
            list.find((e) => e.pincode === '207123')?.pincode ?? list[0].pincode;
          setPincode((curr) =>
            list.some((e) => e.pincode === curr) && curr !== '560038' ? curr : preferred
          );
        } else if (Array.isArray(pd.serviceablePincodes)) {
          setServiceablePincodes([]);
        }
      }
      if (catRes.ok) {
        const d = await catRes.json();
        if (Array.isArray(d?.products)) setProducts((prev) => mergeCatalogProducts(prev, d.products));
        setServerTime(d.serverTime);
      }
      if (festRes.ok) {
        const d = await festRes.json();
        setFestivals(d.festivals);
        setServerActiveFestival(d.activeFestival);
        if (d.festivalKillSwitch) {
          setPreviewFestivalId(null);
        }
        setServerTime(d.serverTime);
      }
      if (campRes.ok) {
        const d = await campRes.json();
        setCampaigns(d.campaigns);
      }
      if (cfgRes && cfgRes.ok) {
        const d = (await cfgRes.json()) as ZivkoDynamicHelpConfigResponse;
        if (d && d.policyConfig) setPolicyConfig(d.policyConfig);
      }
      const mergeUniqueOrders = (...groups: MasterOrder[][]) =>
        Array.from(
          new Map(
            groups
              .flat()
              .filter((o) => Boolean(o && o.masterOrderId))
              .map((o) => [o.masterOrderId, o])
          ).values()
        ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

      const deviceRes =
        loadGuestOrderIds().length > 0 || loadSavedBuyerPhones().length > 0
          ? await fetchDeviceOrders({ authToken: token })
          : null;
      const deviceList = deviceRes?.orders ?? loadCachedDeviceOrders();
      if (deviceRes?.serverTime) setServerTime(deviceRes.serverTime);

      if (!token) {
        setOrders(mergeUniqueOrders(deviceList));
        setSavedAddresses([]);
      } else {
        let sessionList: MasterOrder[] = [];
        if (ordRes && ordRes.ok) {
          const d = await ordRes.json();
          if (Array.isArray(d.orders)) sessionList = d.orders;
          if (d.serverTime) setServerTime(d.serverTime);
        }
        setOrders(mergeUniqueOrders(sessionList, deviceList));
        if (addrRes && addrRes.ok) {
          const d = await addrRes.json();
          setSavedAddresses(d.addresses);
        } else if (addrRes && addrRes.status === 401) {
          setSavedAddresses([]);
        }
      }
      if (vidRes.ok) {
        const d = await vidRes.json();
        setVideos(Array.isArray(d?.videos) ? d.videos : []);
        setHasMoreVideos(d.hasMore);
      }
      if (opts?.showSyncToast) {
        showToast(locale === 'hi' ? 'स्टोरफ़्रंट सिंक हो गया' : 'Storefront synced');
      }
    } catch {
      if (opts?.showSyncToast) {
        showToast(locale === 'hi' ? 'सिंक नहीं हो सका, फिर प्रयास करें' : 'Could not sync right now');
      }
    } finally {
      if (opts?.showSyncToast) setSyncingStorefront(false);
    }
  };

  const handleLoadMoreVideos = async () => {
    setLoadingMoreVideos(true);
    try {
      const resp = await fetch(`/api/videos?offset=${videos.length}&limit=4`);
      if (resp.ok) {
        const d = (await resp.json()) as { videos: VideoReelDoc[]; hasMore: boolean };
        setVideos((prev) => {
          const existing = new Set(prev.map((v) => v.videoId));
          return [...prev, ...d.videos.filter((v) => !existing.has(v.videoId))];
        });
        setHasMoreVideos(d.hasMore);
      }
    } finally {
      setLoadingMoreVideos(false);
    }
  };

  useEffect(() => {
    refreshServerData(authToken);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pincode]);

  // Quietly verify persisted auth session on startup (only clear on explicit 401 expiry/revocation)
  useEffect(() => {
    const saved = loadStoredAuthSession();
    if (!saved?.token) return;
    let cancelled = false;
    fetch('/api/auth/me', {
      cache: 'no-store',
      headers: { Authorization: `Bearer ${saved.token}` },
    })
      .then(async (resp) => {
        if (cancelled) return;
        if (resp.status === 401) {
          clearStoredAuthSession();
          clearVerifiedEmailStorage();
          clearGoogleIdToken();
          setAuthToken(null);
          setUserProfile(null);
          return;
        }
        if (!resp.ok) return;
        const data = (await resp.json()) as { user?: BuyerProfile };
        if (data?.user) {
          saveStoredAuthSession(saved.token, data.user);
          setAuthToken(saved.token);
          setUserProfile(data.user);
          void refreshServerData(saved.token);
        }
      })
      .catch(() => {
        // Keep persisted session intact on transient network failure
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const sendHeartbeat = () => {
      if (document.visibilityState !== 'visible') return;
      void fetch('/api/linked-apps/heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ appKey: 'customer_app' }),
      }).catch(() => undefined);
    };
    sendHeartbeat();
    const id = window.setInterval(sendHeartbeat, 120_000);
    return () => window.clearInterval(id);
  }, []);

  // Live-sync catalog across tabs (e.g. immediately after Master Admin approves a seller listing)
  useEffect(() => {
    let active = true;
    const syncCatalog = async () => {
      try {
        const resp = await fetch('/api/catalog', { cache: 'no-store' });
        if (!active || !resp.ok) return;
        const d = (await resp.json()) as { products?: ProductDoc[]; serverTime?: string };
        if (Array.isArray(d.products)) setProducts((prev) => mergeCatalogProducts(prev, d.products));
        if (d.serverTime) setServerTime(d.serverTime);
      } catch {
        // Ignore transient offline polls
      }
    };
    const unsubscribe = subscribeDispatchUpdates((msg) => {
      if (msg.type === 'submission_status' && (msg.status === 'deleted' || msg.status === 'rejected')) {
        const targetId = `seller-${msg.id}`;
        setProducts((curr) => curr.filter((p) => p.id !== targetId));
      }
      void syncCatalog();
    });
    const onFocus = () => {
      void syncCatalog();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncCatalog();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Live-sync buyer orders (authenticated session OR local device orders) so Delivery App / Admin updates appear immediately
  useEffect(() => {
    let active = true;
    const syncBuyerOrders = async () => {
      try {
        const hasDeviceKeys =
          loadGuestOrderIds().length > 0 || loadSavedBuyerPhones().length > 0;
        let sessionList: MasterOrder[] = [];
        if (authToken) {
          const resp = await fetch('/api/orders', {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${authToken}` },
          });
          if (!active) return;
          if (resp.ok) {
            const d = (await resp.json()) as { orders?: MasterOrder[]; serverTime?: string };
            if (Array.isArray(d.orders)) sessionList = d.orders;
            if (d.serverTime) setServerTime(d.serverTime);
          }
        }
        let deviceList: MasterOrder[] = [];
        if (hasDeviceKeys) {
          const devRes = await fetchDeviceOrders({ authToken });
          if (!active) return;
          if (devRes) {
            deviceList = devRes.orders;
            if (devRes.serverTime) setServerTime(devRes.serverTime);
          }
        }
        if (authToken || hasDeviceKeys) {
          const merged = Array.from(
            new Map(
              [...sessionList, ...deviceList]
                .filter((o) => Boolean(o && o.masterOrderId))
                .map((o) => [o.masterOrderId, o])
            ).values()
          ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
          setOrders(merged);
        }
      } catch {
        // Ignore transient offline polls
      }
    };

    syncBuyerOrders();
    const timer = window.setInterval(syncBuyerOrders, 3000);
    const unsubscribe = subscribeDispatchUpdates(() => {
      void syncBuyerOrders();
    });
    const onFocus = () => {
      void syncBuyerOrders();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void syncBuyerOrders();
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      window.clearInterval(timer);
      unsubscribe();
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [authToken]);

  // Effective festival & color palette resolution
  const effectiveFestival = useMemo(() => {
    if (previewFestivalId) {
      return festivals.find((f) => f.id === previewFestivalId) ?? null;
    }
    return serverActiveFestival;
  }, [previewFestivalId, festivals, serverActiveFestival]);

  const festivalDecorEnabled =
    prefs.selectionMode === 'festival_auto' && !prefs.useStandardOverride && Boolean(effectiveFestival);

  const effectivePalette = useMemo(() => {
    if (prefs.useStandardOverride) return getPaletteById(DEFAULT_THEME_ID);
    if (prefs.selectionMode === 'festival_auto' && effectiveFestival) {
      return getPaletteById(effectiveFestival.paletteId);
    }
    return getPaletteById(prefs.paletteId);
  }, [prefs, effectiveFestival]);

  // Apply semantic CSS variables + Tailwind .dark class + reduce-motion class
  useEffect(() => {
    const resolvedMode = resolveBrightness(prefs.brightnessMode);
    const vars = getCssVariablesForTheme(effectivePalette, resolvedMode);
    const root = document.documentElement;
    Object.entries(vars).forEach(([k, v]) => root.style.setProperty(k, v));
    if (festivalDecorEnabled && effectiveFestival?.borderAccentHex && /^#[0-9A-Fa-f]{6}$/.test(effectiveFestival.borderAccentHex)) {
      root.style.setProperty('--zk-primary', effectiveFestival.borderAccentHex);
      root.style.setProperty('--zk-festival-accent', effectiveFestival.borderAccentHex);
    } else {
      root.style.removeProperty('--zk-festival-accent');
    }
    root.classList.toggle('dark', resolvedMode === 'dark');
    root.classList.toggle('reduce-motion', prefs.reduceMotion);
  }, [effectivePalette, prefs.brightnessMode, prefs.reduceMotion, festivalDecorEnabled, effectiveFestival]);

  // TEMPORARY BUILD SHORTCUT: Remove before final app separation.
  const TEMP_ADMIN_SHORTCUT_CODE = '316191';

  const tryOpenTempAdminFromSearch = (rawInput: string): boolean => {
    // TEMPORARY BUILD SHORTCUT: Remove before final app separation.
    if (rawInput.trim() === TEMP_ADMIN_SHORTCUT_CODE) {
      setSearchQuery('');
      if (searchInputRef.current) searchInputRef.current.value = '';
      searchInputRef.current?.blur();
      setVisualHint(undefined);
      setIsolatedEntry('admin');
      window.scrollTo({ top: 0, behavior: 'auto' });
      return true;
    }
    return false;
  };

  const handleSearchSubmit = (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const rawInput = searchInputRef.current?.value ?? searchQuery;
    if (tryOpenTempAdminFromSearch(rawInput)) return;
    if (route !== 'home') setRoute('home');
  };

  const filteredProducts = useMemo(() => {
    // TEMPORARY BUILD SHORTCUT: Never run product ranker on the shortcut code.
    const effectiveQuery = searchQuery.trim() === TEMP_ADMIN_SHORTCUT_CODE ? '' : searchQuery;
    const recentCategories = (Array.isArray(recentlyViewedIds) ? recentlyViewedIds : [])
      .map((id) => products.find((p) => p.id === id)?.category)
      .filter((c): c is CategoryKey => Boolean(c));
    return rankZivkoProducts(products, {
      query: effectiveQuery,
      category: selectedCategory,
      recentCategories,
      visualHint,
    });
  }, [products, searchQuery, selectedCategory, recentlyViewedIds, visualHint]);

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);

  const handleOpenProduct = (productId: string, variantId?: string) => {
    if (route !== 'product') {
      setPreviousRoute(route === 'category' ? 'category' : 'home');
    }
    setSelectedProductId(productId);
    setSelectedVariantId(variantId);
    setRoute('product');
    setRecentlyViewedIds((prev) => [productId, ...(Array.isArray(prev) ? prev.filter((id) => id !== productId) : [])].slice(0, 8));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleToggleWishlist = (productId: string) => {
    setWishlistIds((prev) => {
      const exists = prev.includes(productId);
      showToast(exists ? 'Removed from wishlist' : t(locale, 'wishlistSaved'));
      return exists ? prev.filter((id) => id !== productId) : [productId, ...prev];
    });
  };

  const handleAddToCart = (
    productId: string,
    variantId: string,
    size: string,
    buyNow: boolean,
    qty = 1
  ) => {
    const prod = products.find((p) => p.id === productId);
    const variant = prod?.variants.find((v) => v.variantId === variantId);
    if (!prod || !variant) return;
    const addQty = Math.min(10, Math.max(1, Math.round(Number(qty) || 1)));

    setCart((prev) => {
      const idx = prev.findIndex((i) => i.sku === variant.sku && i.size === size);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: Math.min(10, next[idx].quantity + addQty) };
        return next;
      }
      return [...prev, { productId, variantId, sku: variant.sku, size, quantity: addQty }];
    });

    if (buyNow) {
      setRoute('cart');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      showToast(
        addQty > 1
          ? `Added ${addQty} × ${prod.title} (${variant.colorName}) to cart`
          : `Added ${prod.title} (${variant.colorName}) to cart`
      );
    }
  };

  const handleUpdateQty = (sku: string, size: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((it) => (it.sku === sku && it.size === size ? { ...it, quantity: it.quantity + delta } : it))
        .filter((it) => it.quantity > 0)
    );
  };

  const handleRemoveItem = (sku: string, size: string) => {
    setCart((prev) => prev.filter((it) => !(it.sku === sku && it.size === size)));
  };

  const handleVoiceSearch = () => {
    const SpeechRec =
      (
        window as unknown as {
          SpeechRecognition?: new () => {
            lang: string;
            onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
            onerror: () => void;
            start: () => void;
          };
        }
      ).SpeechRecognition ||
      (
        window as unknown as {
          webkitSpeechRecognition?: new () => {
            lang: string;
            onresult: (e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void;
            onerror: () => void;
            start: () => void;
          };
        }
      ).webkitSpeechRecognition;

    if (!SpeechRec) {
      setSearchQuery('Kids Kurta');
      setRoute('home');
      showToast('Voice ready: searching "Kids Kurta"');
      return;
    }
    try {
      const rec = new SpeechRec();
      rec.lang = locale === 'hi' ? 'hi-IN' : 'en-IN';
      rec.onresult = (event) => {
        const spoken = event.results[0]?.[0]?.transcript ?? '';
        if (spoken) {
          if (tryOpenTempAdminFromSearch(spoken)) return;
          setSearchQuery(spoken);
          setRoute('home');
          showToast(`Voice search: ${spoken}`);
        }
      };
      rec.onerror = () => {
        showToast(locale === 'hi' ? 'वॉइस इनपुट उपलब्ध नहीं है, कृपया टाइप करें।' : 'Voice input unavailable. Please type to search.');
      };
      rec.start();
    } catch {
      showToast(locale === 'hi' ? 'वॉइस इनपुट उपलब्ध नहीं है, कृपया टाइप करें।' : 'Voice input unavailable. Please type to search.');
    }
  };

  const selectedProduct = products.find((p) => p.id === selectedProductId);

  const openSellerPortalFromAccount = () => {
    let savedToken = portalToken;
    let savedSellerId = sellerIdHint;
    if (typeof window !== 'undefined') {
      try {
        if (!savedToken) {
          savedToken =
            window.sessionStorage.getItem(SELLER_LAUNCH_TOKEN_KEY) ||
            window.localStorage.getItem(SELLER_LAUNCH_TOKEN_KEY) ||
            '';
        }
        if (!savedSellerId) {
          savedSellerId = sanitizeSellerIdHint(
            window.sessionStorage.getItem(SELLER_PORTAL_ID_KEY) ||
              window.localStorage.getItem(SELLER_PORTAL_ID_KEY)
          );
        }
        window.sessionStorage.setItem(SELLER_PORTAL_ACTIVE_KEY, '1');
        if (savedSellerId) {
          window.sessionStorage.setItem(SELLER_PORTAL_ID_KEY, savedSellerId);
          window.localStorage.setItem(SELLER_PORTAL_ID_KEY, savedSellerId);
        }
        const nextUrl = buildSellerPortalUrl(window, savedSellerId, savedToken);
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // ignore storage/history errors
      }
    }
    setPortalToken(savedToken);
    setSellerIdHint(savedSellerId);
    setIsolatedEntry('seller');
  };

  const exitIsolatedPortal = useCallback(() => {
    if (typeof window === 'undefined') return;
    const pathname = window.location.pathname.toLowerCase();
    // Strict route isolation: never redirect away from /admin, /delivery, or /seller
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      try {
        window.localStorage.removeItem('zivko_admin_session_active');
      } catch {
        // ignore
      }
      setAdminSessionToken(null);
      setIsolatedEntry('admin');
      return;
    }
    if (pathname === '/delivery' || pathname.startsWith('/delivery/')) {
      try {
        window.localStorage.removeItem('zk_delivery_session_active');
        window.localStorage.removeItem('zk_delivery_rider_id');
      } catch {
        // ignore
      }
      setIsolatedEntry('delivery');
      return;
    }
    if (pathname === '/seller' || pathname.startsWith('/seller/')) {
      try {
        window.sessionStorage.removeItem(SELLER_PORTAL_ACTIVE_KEY);
        window.localStorage.removeItem('zk_seller_session_active');
      } catch {
        // ignore
      }
      setIsolatedEntry('seller');
      return;
    }
    // Only return to storefront when not on an isolated portal pathname
    try {
      window.sessionStorage.removeItem(SELLER_PORTAL_ACTIVE_KEY);
      window.history.replaceState({}, '', '/?view=storefront');
    } catch {
      // ignore
    }
    setIsolatedEntry('none');
  }, [setAdminSessionToken]);

  const handleUpdatePortalToken = useCallback((newToken: string) => {
    const clean = newToken.trim();
    if (clean) setPortalToken(clean);
  }, []);

  if (isolatedEntry === 'admin') {
    return (
      <MasterAdminPanel
        activePaletteId={prefs.paletteId}
        initialAdminToken={adminSessionToken}
        onAdminTokenChange={setAdminSessionToken}
        onSelectPalette={(paletteId) => {
          setPrefs((prev) => ({ ...prev, paletteId, selectionMode: 'manual', useStandardOverride: false }));
        }}
        onExit={exitIsolatedPortal}
      />
    );
  }

  if (isolatedEntry === 'seller') {
    return (
      <SellerPortalApp
        launchToken={portalToken}
        initialSellerId={sellerIdHint}
        onLaunchTokenChange={handleUpdatePortalToken}
        onSellerIdentityResolved={(resolvedId) => {
          const clean = sanitizeSellerIdHint(resolvedId);
          if (clean) {
            try {
              window.sessionStorage.setItem(SELLER_PORTAL_ID_KEY, clean);
              window.localStorage.setItem(SELLER_PORTAL_ID_KEY, clean);
            } catch {
              // ignore storage errors
            }
            if (clean !== sellerIdHint) {
              setSellerIdHint(clean);
            }
          }
        }}
        onExit={exitIsolatedPortal}
      />
    );
  }

  if (isolatedEntry === 'delivery') {
    return (
      <DeliveryPortalApp
        launchToken={portalToken}
        onLaunchTokenChange={handleUpdatePortalToken}
        onExit={exitIsolatedPortal}
      />
    );
  }

  // Gate fresh installs / signed-out buyer storefront behind Google Sign-In
  // (Persisted valid sessions skip straight into the app without repeated prompts)
  if (APP_MODE === 'BUYER_ONLY' && (!authToken || !userProfile)) {
    return (
      <FirstLaunchAuthGate
        locale={locale}
        activePincode={pincode}
        serviceablePincodes={serviceablePincodes}
        onToggleLocale={() => setLocale((l) => (l === 'en' ? 'hi' : 'en'))}
        onAuthenticated={(tok, user, initialOrders, initialAddresses, mergeSummary) => {
          saveStoredAuthSession(tok, user);
          if (Array.isArray(initialOrders)) {
            setOrders(initialOrders);
          }
          if (Array.isArray(initialAddresses)) {
            setSavedAddresses(initialAddresses);
          }
          setUnreadNotifications(0);
          setAuthToken(tok);
          setUserProfile(user);
          setRoute('home');
          void refreshServerData(tok);
          if (mergeSummary) showToast(mergeSummary);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen zk-bg zk-text flex flex-col overflow-x-hidden">
      {gateVerifyOrderId && (
        <div
          className={`sticky top-0 z-50 border-b-4 px-4 py-3 text-sm font-semibold flex flex-wrap items-center justify-between gap-2 ${
            gateVerifyStatus?.verified
              ? 'bg-emerald-950/95 border-emerald-500 text-emerald-100'
              : 'bg-amber-950/95 border-amber-500 text-amber-100'
          }`}
        >
          <div className="flex items-center gap-2.5">
            <span
              className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-extrabold ${
                gateVerifyStatus?.verified
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-amber-500/25 text-amber-200 border border-amber-400/50'
              }`}
            >
              {gateVerifyStatus?.verified ? '✓' : '!'}
            </span>
            <div>
              <div className="font-mono-num tracking-wide">
                {gateVerifyStatus?.loading
                  ? `CHECKING GATE · ${gateVerifyOrderId}`
                  : gateVerifyStatus?.verified
                  ? `PAID · GATE VERIFIED · ${gateVerifyOrderId}`
                  : `HOLD AT GATE · UNVERIFIED · ${gateVerifyOrderId}`}
              </div>
              <div className="text-[11px] opacity-80">
                Payment: {(gateVerifyStatus?.paymentStatus || 'unknown').toUpperCase()}
                {gateVerifyStatus?.checkedAt ? ` · ${gateVerifyStatus.checkedAt}` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setGateVerifyOrderId('')}
            className="px-2.5 py-1 rounded-lg border border-white/20 text-xs hover:bg-white/10"
          >
            Close
          </button>
        </div>
      )}
      {/* Compact Sticky Top Bar */}
      <header className="sticky top-0 z-40 zk-header shadow-sm no-print">
        <div className="max-w-7xl mx-auto pl-5 pr-4 sm:px-6 py-2.5 space-y-2.5">
          {/* Row 1: Brand + Location + Actions */}
          <div className="flex items-center justify-between gap-3">
            <button
              onClick={() => {
                setRoute('home');
                setSelectedCategory('for_you');
                setSearchQuery('');
                setVisualHint(undefined);
              }}
              className="font-display font-extrabold text-lg sm:text-xl leading-normal tracking-tight whitespace-nowrap shrink-0 px-0.5"
            >
              {t(locale, 'brand')}
            </button>

            {/* Desktop Nav */}
            <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-white/90">
              <button onClick={() => setRoute('home')} className={`whitespace-nowrap hover:text-white ${route === 'home' ? 'underline underline-offset-4 font-semibold' : ''}`}>
                {t(locale, 'home')}
              </button>
              <button onClick={() => setRoute('categories')} className={`whitespace-nowrap hover:text-white ${route === 'categories' ? 'underline underline-offset-4 font-semibold' : ''}`}>
                {t(locale, 'categories')}
              </button>
              <button onClick={() => setRoute('cart')} className={`whitespace-nowrap hover:text-white ${route === 'cart' ? 'underline underline-offset-4 font-semibold' : ''}`}>
                {t(locale, 'cart')} ({cartCount})
              </button>
              <button
                onClick={() => {
                  setAccountInitialSubView('profile');
                  setRoute('account');
                }}
                className={`whitespace-nowrap hover:text-white ${route === 'account' ? 'underline underline-offset-4 font-semibold' : ''}`}
              >
                {t(locale, 'account')}
              </button>
            </nav>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setPincodeModalOpen(true)}
                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-mono-num whitespace-nowrap"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{pincode}</span>
              </button>
              <button
                onClick={() => setLocale((l) => (l === 'en' ? 'hi' : 'en'))}
                className="min-h-[36px] px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold whitespace-nowrap"
                aria-label="Switch language"
              >
                {locale === 'en' ? 'हिं' : 'EN'}
              </button>
              <button
                type="button"
                onClick={() => void refreshServerData(authToken, { showSyncToast: true })}
                disabled={syncingStorefront}
                aria-label="Refresh and sync storefront"
                title="Refresh / Sync Storefront"
                className="min-w-[36px] min-h-[36px] px-2 rounded-lg bg-white/15 hover:bg-white/25 disabled:opacity-60 flex items-center justify-center gap-1 text-xs font-semibold whitespace-nowrap"
              >
                <RefreshCw className={`w-4 h-4 ${syncingStorefront ? 'animate-spin' : ''}`} />
                <span className="hidden lg:inline">Sync</span>
              </button>
              <button
                onClick={() => setThemeDrawerOpen(true)}
                aria-label="Open 15 theme switcher"
                className="min-w-[36px] min-h-[36px] rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center"
              >
                <Palette className="w-4 h-4" />
              </button>
              <button
                onClick={() => {
                  setNotifOpen(true);
                  setUnreadNotifications(0);
                }}
                aria-label="Notifications"
                className="relative min-w-[36px] min-h-[36px] rounded-lg bg-white/15 hover:bg-white/25 flex items-center justify-center"
              >
                <Bell className="w-4 h-4" />
                {unreadNotifications > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center">
                    {unreadNotifications}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Row 2: Search Bar (Text + Voice + Visual Search) */}
          <form
            onSubmit={handleSearchSubmit}
            className="flex items-center gap-2 bg-white text-slate-900 rounded-xl px-3 min-h-[42px] shadow-sm"
          >
            <button
              type="submit"
              onClick={handleSearchSubmit}
              aria-label="Search"
              className="p-0.5 text-slate-400 hover:text-slate-700 shrink-0"
            >
              <Search className="w-4 h-4" />
            </button>
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => {
                const rawValue = e.target.value;
                setSearchQuery(rawValue);
                if (rawValue.trim() !== TEMP_ADMIN_SHORTCUT_CODE && route !== 'home') {
                  setRoute('home');
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  handleSearchSubmit(e);
                }
              }}
              placeholder={t(locale, 'searchPlaceholder')}
              className="flex-1 bg-transparent text-sm focus:outline-none min-w-0"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} aria-label="Clear search" className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={handleVoiceSearch}
              aria-label="Voice search"
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
              title="Voice Search"
            >
              <Mic className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setVisualSearchOpen(true)}
              aria-label="Visual product search"
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600"
              title="Visual Product Search"
            >
              <Camera className="w-4 h-4" />
            </button>
          </form>
          {/* Row 3: Slim PIN-code Delivery Strip */}
          <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-white/95 border-t border-white/15">
            <button
              onClick={() => setPincodeModalOpen(true)}
              className="inline-flex items-center gap-1.5 hover:underline min-w-0 truncate"
            >
              <MapPin className="w-3.5 h-3.5 text-[#4ADE80] shrink-0" />
              <span className="truncate">
                {t(locale, 'deliveryToPin')} <strong className="font-mono-num">{pincode}</strong>
                {typeof policyConfig?.freeDeliveryMinOrder === 'number'
                  ? ` · ${t(locale, 'freeDelivery')}${policyConfig.freeDeliveryMinOrder > 0 ? ` ₹${policyConfig.freeDeliveryMinOrder}+` : ''}`
                  : ''}
              </span>
            </button>
            <button
              onClick={() => setPincodeModalOpen(true)}
              className="shrink-0 font-semibold text-[#86EFAC] hover:underline whitespace-nowrap"
            >
              {t(locale, 'changePin')}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1">
        {route === 'home' && (
          <HomeFeed
            locale={locale}
            products={products}
            filteredProducts={filteredProducts}
            selectedCategory={selectedCategory}
            searchQuery={searchQuery}
            activeFestival={effectiveFestival}
            festivalDecorEnabled={festivalDecorEnabled}
            reduceMotion={prefs.reduceMotion}
            campaigns={campaigns}
            videos={videos}
            hasMoreVideos={hasMoreVideos}
            loadingMoreVideos={loadingMoreVideos}
            serverTime={serverTime}
            wishlistIds={wishlistIds}
            recentlyViewedIds={recentlyViewedIds}
            onToggleWishlist={handleToggleWishlist}
            onSelectCategory={(cat) => {
              setSelectedCategory(cat);
              setRoute('home');
            }}
            onSelectProduct={handleOpenProduct}
            onAddToCart={handleAddToCart}
            onLoadMoreVideos={handleLoadMoreVideos}
            onSearchTag={(tag) => {
              if (tryOpenTempAdminFromSearch(tag)) return;
              setSearchQuery(tag);
              setRoute('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onCopyCoupon={(code) => {
              setCopiedCoupon(code);
              navigator.clipboard?.writeText(code).catch(() => undefined);
              showToast(`Coupon ${code} ready to apply in cart`);
            }}
            onOpenThemes={() => setThemeDrawerOpen(true)}
            onResetFilters={() => {
              setSelectedCategory('for_you');
              setSearchQuery('');
              setVisualHint(undefined);
            }}
          />
        )}

        {route === 'categories' && (
          <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-24 pt-5 space-y-5">
            <div className="flex flex-wrap items-end justify-between gap-2">
              <div>
                <h1 className="font-display font-bold text-2xl">{t(locale, 'categories')}</h1>
                <p className="text-xs zk-muted mt-0.5">
                  {locale === 'hi'
                    ? 'अपनी पसंदीदा श्रेणी चुनें — सत्यापित विक्रेता और 3-दिन आसान वापसी'
                    : 'Explore curated collections with verified sellers and 3-day returns'}
                </p>
              </div>
              <span className="text-xs font-mono-num zk-muted">{ZIVKO_CATEGORIES.length} departments</span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {ZIVKO_CATEGORIES.map((cat) => {
                const count = cat.key === 'for_you' ? products.length : products.filter((p) => p.category === cat.key).length;
                const isComingSoon = count === 0;
                return (
                  <button
                    key={cat.key}
                    onClick={() => {
                      if (isComingSoon) {
                        showToast(`${locale === 'hi' ? cat.labelHi : cat.label} — ${t(locale, 'comingSoon')}`);
                        return;
                      }
                      setSelectedCategory(cat.key);
                      setSearchQuery('');
                      setVisualHint(undefined);
                      setRoute('category');
                      window.scrollTo({ top: 0, behavior: 'smooth' });
                    }}
                    className="relative aspect-[4/5] rounded-2xl overflow-hidden text-left group border-2 transition-all duration-200 hover:-translate-y-0.5 shadow-sm hover:shadow-md"
                    style={{
                      borderColor: cat.color === '#16A34A' ? 'rgba(22, 163, 74, 0.35)' : 'rgba(15, 76, 129, 0.32)',
                    }}
                  >
                    <img
                      src={cat.imageUrl}
                      alt={locale === 'hi' ? cat.labelHi : cat.label}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="absolute inset-0 w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/30 to-black/15" />

                    {/* Accent top framing bar */}
                    <div
                      className="absolute top-0 left-0 right-0 h-1"
                      style={{ backgroundColor: cat.color }}
                    />

                    {/* Subtle Coming Soon pill for zero-count categories */}
                    {isComingSoon && (
                      <div className="absolute top-3 left-3 px-2 py-0.5 rounded-full bg-white/95 text-[#0F4C81] text-[10px] font-bold shadow-sm">
                        {t(locale, 'comingSoon')}
                      </div>
                    )}

                    <div className="absolute bottom-3.5 left-3.5 right-3.5 text-white space-y-0.5">
                      <div className="font-display font-bold text-base sm:text-lg leading-tight drop-shadow-sm">
                        {locale === 'hi' ? cat.labelHi : cat.label}
                      </div>
                      <div className="text-[11px] text-white/85 flex items-center justify-between gap-2">
                        <span className="truncate">{locale === 'hi' ? cat.taglineHi : cat.tagline}</span>
                        {!isComingSoon && (
                          <span className="font-mono-num text-[10px] px-1.5 py-0.5 rounded bg-[#16A34A]/90 text-white font-bold shrink-0">
                            {count}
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

        {route === 'category' && (
          <CategoryListingView
            categoryKey={selectedCategory}
            products={
              selectedCategory === 'for_you'
                ? products
                : products.filter((p) => p.category === selectedCategory)
            }
            allProducts={products}
            organicVideos={Array.from(
              new Map(
                [...(Array.isArray(videos) ? videos : []), ...(Array.isArray(ZIVKO_VIDEO_REELS) ? ZIVKO_VIDEO_REELS : [])]
                  .filter((clip) => !clip.isAd)
                  .map((clip) => [clip.videoId, clip])
              ).values()
            )}
            locale={locale}
            reduceMotion={prefs.reduceMotion}
            wishlistIds={wishlistIds}
            onBackToCategories={() => {
              setRoute('categories');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSelectCategory={(cat) => {
              setSelectedCategory(cat);
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onToggleWishlist={handleToggleWishlist}
            onSelectProduct={(pid, vid) => {
              setPreviousRoute('category');
              handleOpenProduct(pid, vid);
            }}
            onAddToCart={handleAddToCart}
          />
        )}

        {route === 'product' && selectedProduct && (
          <ProductDetailView
            key={`${selectedProduct.id}-${selectedVariantId ?? 'default'}`}
            product={selectedProduct}
            initialVariantId={selectedVariantId}
            allProducts={products}
            locale={locale}
            defaultPincode={pincode}
            activeCity={serviceablePincodes.find((entry) => entry.pincode === pincode)?.city}
            wishlisted={wishlistIds.includes(selectedProduct.id)}
            authToken={authToken}
            userProfile={userProfile}
            onToggleWishlist={handleToggleWishlist}
            onBack={() => setRoute(previousRoute === 'category' ? 'category' : 'home')}
            onSelectProduct={handleOpenProduct}
            onAddToCart={handleAddToCart}
            onSearchSubmit={(q) => {
              const trimmed = q.trim();
              setSearchQuery(trimmed);
              if (tryOpenTempAdminFromSearch(trimmed)) return;
              setRoute('home');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenLocationPicker={() => setPincodeModalOpen(true)}
            onRequireSignIn={() => {
              setRoute('account');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {route === 'cart' && (
          <CartCheckoutView
            key={userProfile?.userId ?? 'guest'}
            locale={locale}
            cart={cart}
            products={products}
            defaultPincode={pincode}
            initialCoupon={copiedCoupon}
            authToken={authToken}
            userProfile={userProfile}
            savedAddresses={savedAddresses}
            policyConfig={policyConfig}
            onShowToast={showToast}
            onRequireSignIn={() => {
              setRoute('account');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onUpdateQty={handleUpdateQty}
            onRemoveItem={handleRemoveItem}
            onSelectProduct={handleOpenProduct}
            onAddToCart={handleAddToCart}
            onBrowseDeals={() => setRoute('home')}
            onOrderCreated={(newOrder) => {
              setCart([]);
              setOrders((prev) => [newOrder, ...(Array.isArray(prev) ? prev.filter((o) => o.masterOrderId !== newOrder.masterOrderId) : [])]);
              setUnreadNotifications((c) => c + 1);
              notifyDispatchUpdated();
              refreshServerData(authToken);
              showToast(`Order ${newOrder.masterOrderId} confirmed!`);
            }}
            onViewOrders={() => {
              setAccountInitialSubView('orders');
              setRoute('account');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {route === 'account' && APP_MODE === 'BUYER_ONLY' && (
          <OrdersAccountView
            locale={locale}
            orders={orders}
            savedAddresses={savedAddresses}
            products={products}
            wishlistIds={wishlistIds}
            recentlyViewedIds={recentlyViewedIds}
            brightnessMode={prefs.brightnessMode}
            serverTime={serverTime}
            authToken={authToken}
            userProfile={userProfile}
            initialSubView={accountInitialSubView}
            onBack={() => {
              setAccountInitialSubView('profile');
              setRoute('home');
            }}
            onChangeBrightness={(mode) =>
              setPrefs((prev) => ({ ...prev, brightnessMode: mode }))
            }
            onToggleLocale={() => setLocale((l) => (l === 'en' ? 'hi' : 'en'))}
            onToggleWishlist={handleToggleWishlist}
            onSelectProduct={(pid) => handleOpenProduct(pid)}
            onLoginSuccess={(tok, user, initialOrders, initialAddresses) => {
              saveStoredAuthSession(tok, user);
              if (Array.isArray(initialOrders)) {
                setOrders(initialOrders);
              }
              if (Array.isArray(initialAddresses)) {
                setSavedAddresses(initialAddresses);
              }
              setUnreadNotifications(0);
              setAuthToken(tok);
              setUserProfile(user);
              refreshServerData(tok);
            }}
            onLogout={() => {
              const prevToken = authToken;
              if (prevToken) {
                fetch('/api/auth/logout', {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${prevToken}` },
                }).catch(() => undefined);
              }
              clearStoredAuthSession();
              clearVerifiedEmailStorage();
              clearGoogleIdToken();
              disableGoogleAutoSelect();
              setAuthToken(null);
              setUserProfile(null);
              setOrders([]);
              setSavedAddresses([]);
              setUnreadNotifications(0);
              setAccountInitialSubView('profile');
            }}
            onOrderUpdated={(updated) => {
              setOrders((prev) => (Array.isArray(prev) ? prev.map((o) => (o.masterOrderId === updated.masterOrderId ? updated : o)) : []));
              notifyDispatchUpdated();
              refreshServerData(authToken);
            }}
            onAddressesUpdated={(next) => setSavedAddresses(next)}
            onAddToCart={handleAddToCart}
            onRemoveRecentItem={(pid) =>
              setRecentlyViewedIds((prev) => prev.filter((id) => id !== pid))
            }
            activePincode={pincode}
            serviceablePincodes={serviceablePincodes}
            onOpenSellerPortal={openSellerPortalFromAccount}
            hasSavedSellerPortal={
              typeof window !== 'undefined' &&
              (() => {
                try {
                  return Boolean(
                    window.sessionStorage.getItem(SELLER_LAUNCH_TOKEN_KEY) ||
                      window.localStorage.getItem(SELLER_LAUNCH_TOKEN_KEY)
                  );
                } catch {
                  return false;
                }
              })()
            }
          />
        )}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-40 zk-surface/95 backdrop-blur-md border-t zk-border grid grid-cols-4 h-16 no-print">
        {(
          [
            ['home', Home, t(locale, 'home'), 0],
            ['categories', Grid, t(locale, 'categories'), 0],
            ['cart', ShoppingCart, t(locale, 'cart'), cartCount],
            ['account', User, t(locale, 'account'), orders.length],
          ] as Array<[ActiveRoute, typeof Home, string, number]>
        ).map(([tabKey, Icon, label, badge]) => {
          const active =
            route === tabKey ||
            (tabKey === 'home' && route === 'product' && previousRoute !== 'category') ||
            (tabKey === 'categories' &&
              (route === 'category' || (route === 'product' && previousRoute === 'category')));
          return (
            <button
              key={tabKey}
              onClick={() => {
                if (tabKey === 'account') setAccountInitialSubView('profile');
                setRoute(tabKey);
              }}
              className={`relative flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold ${
                active ? 'zk-primary-text' : 'zk-muted'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span>{label}</span>
              {badge > 0 && (
                <span className="absolute top-1.5 right-6 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Theme Switcher Drawer */}
      <ThemeSwitcherDrawer
        open={themeDrawerOpen}
        onClose={() => setThemeDrawerOpen(false)}
        locale={locale}
        prefs={prefs}
        onUpdatePrefs={setPrefs}
        serverActiveFestival={serverActiveFestival}
        festivals={festivals}
        previewFestivalId={previewFestivalId}
        onSelectPreviewFestival={setPreviewFestivalId}
      />

      {/* PIN-code Selector Modal */}
      {pincodeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
          <div className="zk-surface zk-text rounded-2xl border zk-border max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">Select Delivery PIN-code</h3>
              <button onClick={() => setPincodeModalOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <input
              value={pincode}
              onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="e.g., 207123"
              className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt font-mono-num"
            />
            <div className="flex flex-wrap gap-1.5">
              {(serviceablePincodes.length > 0
                ? serviceablePincodes
                : [{ pincode: '207123', city: 'Kasganj', addedAt: '' }]
              ).map((entry) => (
                <button
                  key={entry.pincode}
                  type="button"
                  onClick={() => setPincode(entry.pincode)}
                  className={`px-2.5 py-1 rounded border text-xs font-mono-num ${
                    pincode === entry.pincode
                      ? 'zk-primary-bg border-transparent font-bold'
                      : 'zk-border'
                  }`}
                >
                  {entry.pincode} · {entry.city}
                </button>
              ))}
            </div>
            <button
              onClick={() => {
                setPincodeModalOpen(false);
                showToast(`Delivery PIN updated to ${pincode}`);
              }}
              className="w-full min-h-[42px] rounded-xl zk-primary-bg text-sm font-semibold"
            >
              Save Location
            </button>
          </div>
        </div>
      )}

      {/* Visual Color / Category Match Search Modal */}
      {visualSearchOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
          <div className="zk-surface zk-text rounded-2xl border zk-border max-w-sm w-full p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">Visual Product Search</h3>
              <button onClick={() => setVisualSearchOpen(false)} aria-label="Close visual product search"><X className="w-4 h-4" /></button>
            </div>
            <p className="text-xs zk-muted">Choose a color tone or style cue to find matching catalog items. This tool searches products only and never captures personal photos.</p>
            <div className="grid grid-cols-2 gap-2">
              {(
                [
                  ['blue', 'Navy & Indigo', '#1E3A5F'],
                  ['teal', 'Teal & Green', '#0F6B7A'],
                  ['wood', 'Natural Wood', '#B45309'],
                  ['dark', 'Matte Dark Tech', '#1F2937'],
                  ['amber', 'Brass & Gold', '#CA8A04'],
                  ['festive', 'Festive Gift Edit', '#BE185D'],
                ] as const
              ).map(([hint, label, hex]) => (
                <button
                  key={hint}
                  onClick={() => {
                    setVisualHint(hint);
                    setSelectedCategory('for_you');
                    setRoute('home');
                    setVisualSearchOpen(false);
                    showToast(`Matched visual tone: ${label}`);
                  }}
                  className="p-2.5 rounded-xl border zk-border flex items-center gap-2 text-xs font-semibold text-left"
                >
                  <span className="w-5 h-5 rounded-full shrink-0" style={{ backgroundColor: hex }} />
                  <span className="truncate">{label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Notifications Sheet */}
      {notifOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 p-4 flex items-center justify-center">
          <div className="zk-surface zk-text rounded-2xl border zk-border max-w-sm w-full p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-display font-bold text-base">{t(locale, 'notifications')}</h3>
              <button onClick={() => setNotifOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <div className="divide-y zk-border text-xs">
              {orders.length > 0 ? (
                (Array.isArray(orders) ? orders.slice(0, 3) : []).map((ord) => (
                  <div key={ord.masterOrderId} className="py-2.5 space-y-0.5">
                    <div className="font-semibold">
                      {locale === 'hi' ? `ऑर्डर ${ord.masterOrderId}` : `Order ${ord.masterOrderId}`}
                    </div>
                    <div className="zk-muted">
                      {locale === 'hi'
                        ? 'ऑर्डर रसीद और स्थिति "खाता → सभी ऑर्डर" में देखें।'
                        : 'View your receipt and status in Account → All Orders.'}
                    </div>
                  </div>
                ))
              ) : (
                <div className="py-2.5 space-y-0.5">
                  <div className="font-semibold">
                    {locale === 'hi' ? 'कोई नया ऑर्डर अपडेट नहीं' : 'No order updates yet'}
                  </div>
                  <div className="zk-muted">
                    {locale === 'hi'
                      ? 'ऑर्डर करने के बाद आपकी रसीद और स्थिति यहाँ दिखेगी।'
                      : 'Your order receipts and updates will appear here after checkout.'}
                  </div>
                </div>
              )}
              <div className="py-2.5 space-y-0.5">
                <div className="font-semibold">
                  {locale === 'hi' ? 'फेस्टिवल थीम विकल्प उपलब्ध' : 'Seasonal Theme Options Ready'}
                </div>
                <div className="zk-muted">
                  {locale === 'hi'
                    ? 'थीम्स में 15 रंग पैलेट में से कभी भी चुनें।'
                    : 'Switch anytime among 15 curated palettes in Themes.'}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast Feedback */}
      {toastMsg && (
        <div className="fixed bottom-20 md:bottom-6 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-semibold shadow-lg max-w-md text-center break-words no-print">
          {toastMsg}
        </div>
      )}
    </div>
  );
}
