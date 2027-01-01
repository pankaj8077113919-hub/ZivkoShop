import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BadgePercent,
  Bell,
  Bookmark,
  Cake,
  ChevronRight,
  CreditCard,
  Download,
  FileText,
  FlaskConical,
  Gift,
  Heart,
  Headphones,
  Info,
  Leaf,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  Moon,
  Package,
  Phone,
  RotateCcw,
  Share2,
  Shield,
  SlidersHorizontal,
  Smartphone,
  Star,
  Store,
  Sun,
  Upload,
  User,
  Wallet,
  X,
} from 'lucide-react';
import {
  resolveOrderReturnSyncState,
  type BrightnessMode,
  type BuyerProfile,
  type DeliveryLocationRecord,
  type Locale,
  type MasterOrder,
  type OrderStatus,
  type ProductDoc,
  type RefundMethod,
  type ReturnType,
  type SavedAddress,
  type ServiceablePincodeEntry,
  type WalletSummary,
} from '../../shared/contracts.ts';
import { GpsAddressSuggestions } from './GpsAddressSuggestions.tsx';
import { ServiceAreaMapPicker } from './ServiceAreaMapPicker.tsx';
import { OrderItemThumbnail, SafeProofThumbnail } from './OrderItemThumbnail.tsx';
import { ZivkoWalletCard } from './ZivkoWalletCard.tsx';
import { checkReturnEligibility72h } from '../../shared/zivkoRiskGuard.ts';
import { playClickBeep, setClickSoundEnabled } from '../lib/clickSound.ts';
import { notifyDispatchUpdated, subscribeDispatchUpdates } from '../lib/dispatchSync.ts';
import {
  buildAccountHelpContext,
  loadAccountLocalState,
  mergeGuestAccountStateIntoUser,
  saveAccountLocalState,
  type AccountLocalState,
} from '../lib/accountState.ts';
import { downloadOrderReceiptPdf } from '../lib/receiptPdf.ts';
import { OrderReceiptModal } from './OrderReceiptModal.tsx';
import { OrderRatingModal } from './OrderRatingModal.tsx';
import {
  getOrderRatingSummary,
  loadAllOrderRatings,
  RATINGS_UPDATED_EVENT,
  type OrderRatingRecord,
} from '../lib/orderRatings.ts';
import {
  aggregateOrderRatings,
  getSupportQuickReplies,
} from '../lib/smartHelpers.ts';
import {
  clearGoogleIdToken,
  fetchDeviceOrders,
  fetchGoogleAccountOrders,
  linkGuestOrdersToGoogle,
  loadCachedDeviceOrders,
  loadGoogleIdToken,
  loadGuestOrderIds,
  loadSavedBuyerPhones,
  rememberBuyerPhone,
  rememberGuestOrderId,
  saveCachedDeviceOrders,
  syncGoogleSessionAndMerge,
} from '../lib/guestOrders.ts';
import EmailOtpBox, {
  clearVerifiedEmailStorage,
  disableGoogleAutoSelect,
  loadVerifiedEmailFromStorage,
  type StoredAccountProfile,
} from './EmailOtpBox.tsx';
import {
  ProfileSubSheets,
  type BuyerProfileMeta,
  type ProfileSheetKey,
} from './ProfileSubSheets.tsx';
import type { AiHelpMode } from './ZivkoAiHelpModal.tsx';

const LazyZivkoAiHelpModal = lazy(() => import('./ZivkoAiHelpModal.tsx'));

interface OrdersAccountViewProps {
  locale: Locale;
  orders: MasterOrder[];
  savedAddresses: SavedAddress[];
  products: ProductDoc[];
  wishlistIds: string[];
  recentlyViewedIds: string[];
  brightnessMode: BrightnessMode;
  serverTime: string;
  authToken: string | null;
  userProfile: BuyerProfile | null;
  initialSubView?: 'profile' | 'orders';
  onBack: () => void;
  onChangeBrightness: (mode: 'light' | 'dark') => void;
  onToggleLocale: () => void;
  onToggleWishlist: (productId: string) => void;
  onSelectProduct: (productId: string) => void;
  onLoginSuccess: (
    token: string,
    user: BuyerProfile,
    initialOrders?: MasterOrder[],
    initialAddresses?: SavedAddress[]
  ) => void;
  onLogout: () => void;
  onOrderUpdated: (order: MasterOrder) => void;
  onAddressesUpdated: (addresses: SavedAddress[]) => void;
  onAddToCart?: (productId: string, variantId: string, size: string, buyNow: boolean) => void;
  onRemoveRecentItem?: (productId: string) => void;
  activePincode?: string;
  serviceablePincodes?: ServiceablePincodeEntry[];
  onOpenSellerPortal?: () => void;
  hasSavedSellerPortal?: boolean;
}

const DEFAULT_META: BuyerProfileMeta = {
  birthday: '',
  gstNumber: '',
  businessName: '',
  soundEnabled: true,
  emailAlerts: true,
  orderAlerts: true,
  festiveAlerts: true,
  betaEnrolled: false,
  topics: ['Fashion', 'Kids'],
  docsNote: '',
};

const ORDER_STATUS_LABELS: Record<OrderStatus, { en: string; hi: string; badge: string }> = {
  pending_payment: {
    en: 'Pending Payment',
    hi: 'भुगतान बाकी',
    badge: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
  },
  confirmed: {
    en: 'Confirmed',
    hi: 'ऑर्डर कन्फर्म',
    badge: 'bg-sky-500/15 text-sky-800 dark:text-sky-300',
  },
  packed: {
    en: 'Packed',
    hi: 'पैक किया गया',
    badge: 'bg-indigo-500/15 text-indigo-800 dark:text-indigo-300',
  },
  shipped: {
    en: 'Shipped',
    hi: 'भेजा गया',
    badge: 'bg-blue-500/15 text-blue-800 dark:text-blue-300',
  },
  out_for_delivery: {
    en: 'Out for Delivery',
    hi: 'डिलीवरी के लिए निकला',
    badge: 'bg-teal-500/15 text-teal-800 dark:text-teal-300',
  },
  delivery_failed: {
    en: 'Delivery Failed',
    hi: 'डिलीवरी असफल',
    badge: 'bg-rose-500/15 text-rose-800 dark:text-rose-300',
  },
  delivered: {
    en: 'Delivered',
    hi: 'डिलीवर हुआ',
    badge: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
  },
  cancelled: {
    en: 'Cancelled',
    hi: 'रद्द किया गया',
    badge: 'bg-rose-500/15 text-rose-800 dark:text-rose-300',
  },
  return_requested: {
    en: 'Return Requested',
    hi: 'वापसी अनुरोधित',
    badge: 'bg-orange-500/15 text-orange-800 dark:text-orange-300',
  },
  return_picked_up: {
    en: 'Return Picked Up',
    hi: 'रिटर्न पिकअप हो चुका',
    badge: 'bg-purple-500/15 text-purple-800 dark:text-purple-300',
  },
  refunded: {
    en: 'Refunded',
    hi: 'रिफंड किया गया',
    badge: 'bg-slate-500/15 text-slate-800 dark:text-slate-300',
  },
};

const ORDER_TABS: Array<{ key: 'all' | 'delivered'; label: string; labelHi: string }> = [
  { key: 'all', label: 'All', labelHi: 'सभी' },
  { key: 'delivered', label: 'Delivered', labelHi: 'डिलीवर' },
];

function flattenOrderItems(order: MasterOrder) {
  return order.sellerOrders.flatMap((so) => so.items);
}

function computeOrderTotals(order: MasterOrder) {
  const items = flattenOrderItems(order);
  const itemsSubtotal = items.reduce((sum, it) => sum + it.lineTotal, 0);
  const subtotal = order.subtotal > 0 ? order.subtotal : itemsSubtotal;
  const discountAmount = Math.max(0, order.discountAmount || 0);
  const deliveryFee = Math.max(0, order.deliveryFee || 0);
  const computedTotal = Math.max(0, subtotal - discountAmount + deliveryFee);
  return { items, subtotal, discountAmount, deliveryFee, totalAmount: computedTotal };
}

function loadProfileMeta(userId?: string): BuyerProfileMeta {
  const key = userId ? `zk_profile_meta_${userId}` : 'zk_profile_meta_guest';
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return DEFAULT_META;
    return { ...DEFAULT_META, ...(JSON.parse(raw) as Partial<BuyerProfileMeta>) };
  } catch {
    return DEFAULT_META;
  }
}

function mergeGuestMetaIntoUser(userId: string): BuyerProfileMeta {
  const userMeta = loadProfileMeta(userId);
  const guestMeta = loadProfileMeta(undefined);
  const mergedTopics = Array.from(new Set([...userMeta.topics, ...guestMeta.topics]));
  const merged: BuyerProfileMeta = {
    birthday: userMeta.birthday || guestMeta.birthday,
    gstNumber: userMeta.gstNumber || guestMeta.gstNumber,
    businessName: userMeta.businessName || guestMeta.businessName,
    soundEnabled: userMeta.soundEnabled,
    emailAlerts: userMeta.emailAlerts,
    orderAlerts: userMeta.orderAlerts,
    festiveAlerts: userMeta.festiveAlerts,
    betaEnrolled: userMeta.betaEnrolled || guestMeta.betaEnrolled,
    topics: mergedTopics.length > 0 ? mergedTopics : DEFAULT_META.topics,
    docsNote: userMeta.docsNote || guestMeta.docsNote,
  };
  try {
    localStorage.setItem(`zk_profile_meta_${userId}`, JSON.stringify(merged));
  } catch {
    // Ignore storage errors
  }
  return merged;
}

export function OrdersAccountView({
  locale,
  orders,
  savedAddresses,
  products,
  wishlistIds,
  recentlyViewedIds,
  brightnessMode,
  serverTime,
  authToken,
  userProfile,
  initialSubView = 'profile',
  onBack,
  onChangeBrightness,
  onToggleLocale,
  onToggleWishlist,
  onSelectProduct,
  onLoginSuccess,
  onLogout,
  onOrderUpdated,
  onAddressesUpdated,
  onAddToCart,
  onRemoveRecentItem,
  activePincode,
  serviceablePincodes,
  onOpenSellerPortal,
  hasSavedSellerPortal,
}: OrdersAccountViewProps) {
  const isHi = locale === 'hi';
  const [subView, setSubView] = useState<'profile' | 'orders'>(initialSubView);
  const [activeSheet, setActiveSheet] = useState<ProfileSheetKey>(null);
  const [aiHelpMode, setAiHelpMode] = useState<AiHelpMode | null>(null);
  const [activeTab, setActiveTab] = useState<'all' | 'delivered'>('all');
  const [selectedInvoiceOrder, setSelectedInvoiceOrder] = useState<MasterOrder | null>(null);
  const [returnTarget, setReturnTarget] = useState<MasterOrder | null>(null);
  const [ratingTarget, setRatingTarget] = useState<MasterOrder | null>(null);
  const [cancelTarget, setCancelTarget] = useState<MasterOrder | null>(null);
  const [cancelReason, setCancelReason] = useState<string>('Changed my mind');
  const [cancelNote, setCancelNote] = useState<string>('');
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);

  const handleConfirmCancelOrder = async () => {
    if (!cancelTarget) return;
    const target = cancelTarget;
    const reason = cancelReason === 'Other' && cancelNote.trim() ? cancelNote.trim() : cancelReason;
    setCancellingOrderId(target.id);
    const updatedOrder = {
      ...target,
      status: 'cancelled' as OrderStatus,
      cancelReason: reason,
      cancelledAt: new Date().toISOString(),
    } as MasterOrder;
    try {
      await fetch(`/api/orders/${encodeURIComponent(target.id)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, note: cancelNote.trim() }),
      }).catch(() => null);
    } finally {
      onOrderUpdated(updatedOrder);
      setCancellingOrderId(null);
      setCancelTarget(null);
      setCancelNote('');
    }
  };
  const [ratingsMap, setRatingsMap] = useState<Record<string, OrderRatingRecord>>(() =>
    loadAllOrderRatings()
  );
  const [dismissedRatingPromptId, setDismissedRatingPromptId] = useState<string | null>(null);
  const [activeQuickReplyId, setActiveQuickReplyId] = useState<string | null>(null);
  const [returnType, setReturnType] = useState<'return' | 'exchange'>('return');
  const [returnKind, setReturnKind] = useState<ReturnType>('refund');
  const [returnSelectedQty, setReturnSelectedQty] = useState<Record<string, number>>({});
  const [returnRefundMethod, setReturnRefundMethod] = useState<RefundMethod>('original_payment');
  const [returnRefundUpiId, setReturnRefundUpiId] = useState('');
  const [returnRefundAccountHolder, setReturnRefundAccountHolder] = useState('');
  const [returnReason, setReturnReason] = useState('Size fit mismatch');
  const [returnProofUrl, setReturnProofUrl] = useState('');
  const [returnProofUrls, setReturnProofUrls] = useState<string[]>([]);
  const [returnProofNote, setReturnProofNote] = useState('');
  const [returnPickupLoc, setReturnPickupLoc] = useState<DeliveryLocationRecord | null>(null);
  const [showReturnMapPicker, setShowReturnMapPicker] = useState(false);
  const [returnSubmitting, setReturnSubmitting] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionNoticeIsError, setActionNoticeIsError] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);

  // Scoped profile metadata (birthday, GST, preferences — keyed strictly by user_id)
  const [meta, setMeta] = useState<BuyerProfileMeta>(() => loadProfileMeta(userProfile?.userId));
  const [accountState, setAccountState] = useState<AccountLocalState>(() =>
    loadAccountLocalState(userProfile?.userId)
  );
  const [liveWallet, setLiveWallet] = useState<WalletSummary | null>(null);
  const [liveServiceablePincodes, setLiveServiceablePincodes] = useState<ServiceablePincodeEntry[]>(
    () =>
      serviceablePincodes && serviceablePincodes.length > 0
        ? serviceablePincodes
        : [{ pincode: '207123', city: 'Kasganj', addedAt: '' }]
  );

  useEffect(() => {
    const nextMeta = loadProfileMeta(userProfile?.userId);
    setMeta(nextMeta);
    setClickSoundEnabled(nextMeta.soundEnabled);
    setAccountState(loadAccountLocalState(userProfile?.userId));
  }, [userProfile?.userId]);

  useEffect(() => {
    if (serviceablePincodes && serviceablePincodes.length > 0) {
      setLiveServiceablePincodes(serviceablePincodes);
    }
  }, [serviceablePincodes]);

  const updateAccountState = useCallback(
    (next: AccountLocalState) => {
      setAccountState(next);
      saveAccountLocalState(next, userProfile?.userId);
    },
    [userProfile?.userId]
  );

  const refreshServiceableZones = useCallback(async () => {
    try {
      const resp = await fetch('/api/serviceable-pincodes', { cache: 'no-store' });
      if (!resp.ok) return;
      const data = (await resp.json()) as { serviceablePincodes?: ServiceablePincodeEntry[] };
      if (Array.isArray(data.serviceablePincodes) && data.serviceablePincodes.length > 0) {
        setLiveServiceablePincodes(data.serviceablePincodes);
      }
    } catch {
      // Keep last known active serviceable zones
    }
  }, []);

  useEffect(() => {
    setSubView(initialSubView);
  }, [initialSubView]);

  useEffect(() => {
    const syncRatings = () => setRatingsMap(loadAllOrderRatings());
    window.addEventListener(RATINGS_UPDATED_EVENT, syncRatings);
    return () => window.removeEventListener(RATINGS_UPDATED_EVENT, syncRatings);
  }, []);

  const [localVerifiedProfile, setLocalVerifiedProfile] = useState<StoredAccountProfile | null>(() =>
    loadVerifiedEmailFromStorage()
  );
  const [googleOrders, setGoogleOrders] = useState<MasterOrder[]>([]);
  const [deviceOrders, setDeviceOrders] = useState<MasterOrder[]>(() => loadCachedDeviceOrders());
  const [linkInput, setLinkInput] = useState('');
  const [linkingOrder, setLinkingOrder] = useState(false);
  const [trackInput, setTrackInput] = useState('');
  const [trackingOrder, setTrackingOrder] = useState(false);

  const isSignedInWithGoogle = localVerifiedProfile?.provider === 'google';
  const [googleSyncState, setGoogleSyncState] = useState<'idle' | 'syncing' | 'synced' | 'pending'>(
    () => (userProfile ? 'synced' : isSignedInWithGoogle ? 'pending' : 'idle')
  );
  const [googleSyncDetail, setGoogleSyncDetail] = useState<string>('');
  const syncInFlightRef = useRef(false);

  const runGoogleSessionSync = useCallback(async () => {
    const idToken = loadGoogleIdToken();
    if (!idToken) {
      if (isSignedInWithGoogle && !userProfile) {
        setGoogleSyncState('pending');
        setGoogleSyncDetail(
          isHi
            ? 'लोकल Google प्रोफ़ाइल सक्रिय है। क्लाउड सिंक के लिए दोबारा साइन इन करें।'
            : 'Local Google profile active. Sign in again to refresh cloud sync.'
        );
      }
      return;
    }
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setGoogleSyncState('syncing');
    setGoogleSyncDetail(
      isHi ? 'गेस्ट ऑर्डर, पते व रिवॉर्ड्स सिंक हो रहे हैं...' : 'Merging guest orders, addresses & rewards...'
    );
    try {
      const guestState = loadAccountLocalState(null);
      const guestOrderIds = loadGuestOrderIds();
      const guestPhones = loadSavedBuyerPhones();
      const syncRes = await syncGoogleSessionAndMerge({
        idToken,
        guestOrderIds,
        guestPhones,
        guestAddresses: guestState.guestAddresses.map((a) => ({
          label: a.label,
          line: a.line,
          city: a.city,
          pincode: a.pincode,
        })),
      });

      if (syncRes.ok && syncRes.token && syncRes.user) {
        const mergedLocal = mergeGuestAccountStateIntoUser(syncRes.user.userId, guestState);
        const mergedMeta = mergeGuestMetaIntoUser(syncRes.user.userId);
        setAccountState(mergedLocal.merged);
        setMeta(mergedMeta);
        setClickSoundEnabled(mergedMeta.soundEnabled);
        if (Array.isArray(syncRes.orders)) {
          setGoogleOrders(syncRes.orders);
          setDeviceOrders((prev) => {
            const combined = Array.from(
              new Map([...syncRes.orders!, ...prev].map((o) => [o.masterOrderId, o])).values()
            ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            if (combined.length > 0) saveCachedDeviceOrders(combined);
            return combined;
          });
        }
        if (Array.isArray(syncRes.addresses)) {
          onAddressesUpdated(syncRes.addresses);
        }
        onLoginSuccess(syncRes.token, syncRes.user, syncRes.orders, syncRes.addresses);
        notifyDispatchUpdated();
        const linkedCount = syncRes.linkedOrderIds?.length ?? 0;
        const addrCount = syncRes.mergedAddressCount ?? 0;
        setGoogleSyncState('synced');
        setGoogleSyncDetail(
          isHi
            ? `क्लाउड सिंक पूरा${linkedCount > 0 ? ` · ${linkedCount} ऑर्डर जुड़े` : ''}${addrCount > 0 ? ` · ${addrCount} पते जुड़े` : ''}`
            : `Cloud synced${linkedCount > 0 ? ` · ${linkedCount} order${linkedCount === 1 ? '' : 's'} merged` : ''}${addrCount > 0 ? ` · ${addrCount} address${addrCount === 1 ? '' : 'es'} merged` : ''}`
        );
        if (linkedCount > 0 || addrCount > 0 || mergedLocal.mergedGiftCards > 0) {
          notify(
            isHi
              ? 'आपका गेस्ट डेटा Google खाते में सुरक्षित मर्ज हो गया।'
              : 'Guest orders, addresses, and rewards merged into your Google account.'
          );
        }
        return;
      }

      // Non-blocking fallback: try linking guest orders using ID token directly
      if (guestOrderIds.length > 0) {
        const linked = await linkGuestOrdersToGoogle({ idToken, orderIds: guestOrderIds });
        if (linked.ok) {
          setGoogleOrders(linked.orders);
          setGoogleSyncState('pending');
          setGoogleSyncDetail(
            syncRes.error ||
              (isHi
                ? 'ऑर्डर सिंक हुए; पूरा क्लाउड सेशन लंबित है।'
                : 'Orders synced; full account session sync pending.')
          );
          return;
        }
      }
      const fetched = await fetchGoogleAccountOrders(idToken);
      if (fetched) {
        setGoogleOrders(fetched);
      }
      setGoogleSyncState('pending');
      setGoogleSyncDetail(
        syncRes.error ||
          (isHi
            ? 'लोकल सेशन सुरक्षित है; Google क्लाउड सिंक फिर से प्रयास करें।'
            : 'Local session active & safe; tap Retry sync to finish cloud backup.')
      );
    } finally {
      syncInFlightRef.current = false;
    }
  }, [isHi, isSignedInWithGoogle, onAddressesUpdated, onLoginSuccess, userProfile]);

  useEffect(() => {
    if (userProfile) {
      setGoogleSyncState('synced');
      return;
    }
    if (!isSignedInWithGoogle) {
      setGoogleOrders([]);
      setGoogleSyncState('idle');
      setGoogleSyncDetail('');
      return;
    }
    void runGoogleSessionSync();
  }, [isSignedInWithGoogle, localVerifiedProfile?.email, userProfile, runGoogleSessionSync]);

  // Always load & live-sync orders placed on this device/browser (by orderId or phone) even without Google OAuth
  useEffect(() => {
    let cancelled = false;
    const syncLocalOrders = async () => {
      const ids = loadGuestOrderIds();
      const phones = loadSavedBuyerPhones();
      if (!authToken && ids.length === 0 && phones.length === 0 && !userProfile?.email) return;
      const res = await fetchDeviceOrders({ orderIds: ids, phones, authToken });
      if (!cancelled && res) {
        setDeviceOrders(res.orders);
        if (res.orders.length > 0) saveCachedDeviceOrders(res.orders);
      }
      if (userProfile?.email) {
        fetch(`/api/orders?email=${encodeURIComponent(userProfile.email)}`)
          .then((r) => r.json())
          .then((data) => {
            if (!cancelled && Array.isArray(data.orders) && data.orders.length > 0) {
              setDeviceOrders((prev) => {
                const map = new Map(prev.map((o) => [o.masterOrderId, o]));
                for (const o of data.orders) {
                  map.set(o.masterOrderId, o);
                }
                const merged = Array.from(map.values());
                saveCachedDeviceOrders(merged);
                return merged;
              });
            }
          })
          .catch(() => undefined);
      }
    };
    void syncLocalOrders();
    void refreshServiceableZones();
    const unsub = subscribeDispatchUpdates(() => {
      if (cancelled) return;
      void syncLocalOrders();
      void refreshServiceableZones();
      setAccountState(loadAccountLocalState(userProfile?.userId));
    });
    const timer = subView === 'orders' ? window.setInterval(syncLocalOrders, 4000) : null;
    return () => {
      cancelled = true;
      unsub();
      if (timer !== null) window.clearInterval(timer);
    };
  }, [subView, authToken, refreshServiceableZones, userProfile?.userId]);

  const handleTrackLocalOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = trackInput.trim();
    if (!raw) {
      notify(
        isHi
          ? 'कृपया ऑर्डर ID या 10-अंक मोबाइल नंबर लिखें।'
          : 'Enter an Order ID or 10-digit mobile number.',
        true
      );
      return;
    }
    const digits = raw.replace(/\D/g, '');
    const isPhone = /^\d{10}$/.test(digits) && !/[a-zA-Z]/.test(raw);
    setTrackingOrder(true);
    try {
      const res = await fetchDeviceOrders({
        orderIds: isPhone ? undefined : [raw],
        phones: isPhone ? [digits] : undefined,
        authToken,
      });
      if (!res) {
        notify(isHi ? 'ऑर्डर खोजा नहीं जा सका।' : 'Could not check orders right now.', true);
        return;
      }
      if (res.orders.length === 0) {
        notify(
          isHi
            ? 'इस ऑर्डर ID या फ़ोन नंबर से कोई ऑर्डर नहीं मिला।'
            : 'No order found for that Order ID or phone number.',
          true
        );
        return;
      }
      if (isPhone) {
        rememberBuyerPhone(digits);
      } else {
        res.orders.forEach((o) => {
          rememberGuestOrderId(o.masterOrderId);
          if (o.customerPhone) rememberBuyerPhone(o.customerPhone);
        });
      }
      setDeviceOrders((prev) => {
        const merged = Array.from(
          new Map([...res.orders, ...prev].map((o) => [o.masterOrderId, o])).values()
        ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
        saveCachedDeviceOrders(merged);
        return merged;
      });
      setTrackInput('');
      notify(
        isHi
          ? `${res.orders.length} ऑर्डर लोड हो गए।`
          : `Found ${res.orders.length} order${res.orders.length === 1 ? '' : 's'}.`
      );
    } finally {
      setTrackingOrder(false);
    }
  };

  const handleLinkGuestOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = linkInput.trim();
    if (!raw) {
      notify(
        isHi ? 'कृपया ऑर्डर ID या 10-अंक मोबाइल नंबर लिखें।' : 'Enter an Order ID or 10-digit mobile number.',
        true
      );
      return;
    }
    const idToken = loadGoogleIdToken();
    if (!idToken) {
      notify(
        isHi
          ? 'ऑर्डर जोड़ने के लिए कृपया Google से दोबारा साइन इन करें।'
          : 'Please sign in with Google again to link guest orders.',
        true
      );
      return;
    }
    const digits = raw.replace(/\D/g, '');
    const isPhone = /^\d{10}$/.test(digits) && !/[a-zA-Z]/.test(raw);
    setLinkingOrder(true);
    try {
      const res = await linkGuestOrdersToGoogle({
        idToken,
        orderIds: isPhone ? undefined : [raw],
        phone: isPhone ? digits : undefined,
      });
      if (!res.ok) {
        notify(res.error || 'Could not link guest order.', true);
        return;
      }
      setGoogleOrders(res.orders);
      if (res.linkedCount > 0) {
        setLinkInput('');
        notify(
          isHi
            ? `${res.linkedCount} ऑर्डर आपके Google खाते से जुड़ गए।`
            : `Linked ${res.linkedCount} order${res.linkedCount === 1 ? '' : 's'} to your Google account.`
        );
      } else {
        notify(
          isHi
            ? 'कोई नया अनलिंक्ड गेस्ट ऑर्डर नहीं मिला।'
            : 'No matching unlinked guest order found.',
          true
        );
      }
    } finally {
      setLinkingOrder(false);
    }
  };

  const isDeliveredFamily = (o: MasterOrder) =>
    o.status === 'delivered' ||
    o.status === 'return_requested' ||
    o.status === 'return_picked_up' ||
    o.status === 'refunded' ||
    Boolean(o.deliveredAt);
  const validOrders = Array.from(
    new Map(
      [...googleOrders, ...deviceOrders, ...orders]
        .filter((o) => Boolean(o && o.masterOrderId))
        .map((o) => [o.masterOrderId, o])
    ).values()
  ).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  const visibleOrders =
    activeTab === 'all' ? validOrders : validOrders.filter((o) => isDeliveredFamily(o));

  const resolvedActivePin =
    activePincode && liveServiceablePincodes.some((z) => z.pincode === activePincode)
      ? activePincode
      : liveServiceablePincodes[0]?.pincode || '207123';
  const primaryZone =
    liveServiceablePincodes.find((z) => z.pincode === resolvedActivePin) ||
    liveServiceablePincodes[0] || { pincode: '207123', city: 'Kasganj', addedAt: '' };
  const activeZoneLabel = `${primaryZone.city} ${primaryZone.pincode}`;
  const effectiveAddressCount = userProfile
    ? savedAddresses.length
    : accountState.guestAddresses.length;
  const activeNotifCount = [meta.orderAlerts, meta.festiveAlerts, meta.emailAlerts].filter(
    Boolean
  ).length;
  const latestOrder = validOrders[0] || null;
  const helpContext = useMemo(
    () =>
      buildAccountHelpContext({
        orders: validOrders,
        activePincode: resolvedActivePin,
        serviceablePincodes: liveServiceablePincodes,
        defaultPaymentMethod: accountState.defaultPaymentMethod,
        zivkoMoneyBalance: accountState.zivkoMoneyBalance,
      }),
    [
      validOrders,
      resolvedActivePin,
      liveServiceablePincodes,
      accountState.defaultPaymentMethod,
      accountState.zivkoMoneyBalance,
    ]
  );

  const notify = (msg: string, isError = false) => {
    setActionNotice(msg);
    setActionNoticeIsError(isError);
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setActionNotice(null);
      setActionNoticeIsError(false);
      noticeTimerRef.current = null;
    }, 3600);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const updateMeta = (patch: Partial<BuyerProfileMeta>) => {
    setMeta((prev) => {
      const next = { ...prev, ...patch };
      if (typeof patch.soundEnabled === 'boolean') {
        setClickSoundEnabled(patch.soundEnabled);
      }
      const metaKey = userProfile?.userId ? `zk_profile_meta_${userProfile.userId}` : 'zk_profile_meta_guest';
      try {
        localStorage.setItem(metaKey, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const isSafeReturnImageUrl = (raw?: string): boolean => {
    if (!raw) return false;
    return raw.startsWith('data:image/') || raw.startsWith('https://') || raw.startsWith('http://');
  };

  const handleReturnProofFiles = (files: FileList | null) => {
    setReturnError(null);
    if (!files || files.length === 0) return;
    const remaining = Math.max(0, 4 - returnProofUrls.length);
    if (remaining === 0) {
      setReturnError(
        isHi ? 'अधिकतम 4 साक्ष्य फ़ोटो जोड़े जा सकते हैं।' : 'Maximum 4 return evidence photos allowed.'
      );
      return;
    }
    const chosen = Array.from(files).slice(0, remaining);
    for (const file of chosen) {
      if (!file.type.startsWith('image/')) {
        setReturnError(
          isHi
            ? 'कृपया केवल फोटो (JPG/PNG/WebP) अपलोड करें।'
            : 'Please upload image files only (JPG, PNG, or WebP).'
        );
        continue;
      }
      if (file.size > 2.5 * 1024 * 1024) {
        setReturnError(
          isHi ? 'फोटो का आकार 2.5 MB से कम रखें।' : 'Please choose images smaller than 2.5 MB.'
        );
        continue;
      }
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          const dataUrl = reader.result;
          setReturnProofUrls((prev) => {
            if (prev.length >= 4) return prev;
            const next = [...prev, dataUrl];
            setReturnProofUrl(next[0] || '');
            return next;
          });
        }
      };
      reader.onerror = () => {
        setReturnError(isHi ? 'फोटो पढ़ने में समस्या आई।' : 'Could not read the selected image.');
      };
      reader.readAsDataURL(file);
    }
  };

  const removeReturnProofAt = (idx: number) => {
    setReturnProofUrls((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      setReturnProofUrl(next[0] || '');
      return next;
    });
  };

  const closeReturnModal = () => {
    if (returnSubmitting) return;
    setReturnTarget(null);
    setReturnProofUrl('');
    setReturnProofUrls([]);
    setReturnProofNote('');
    setReturnSelectedQty({});
    setReturnRefundUpiId('');
    setReturnRefundAccountHolder('');
    setReturnPickupLoc(null);
    setShowReturnMapPicker(false);
    setReturnError(null);
  };

  const submitReturn = async () => {
    playClickBeep();
    if (!returnTarget || !authToken || returnSubmitting) return;
    const allItems = flattenOrderItems(returnTarget);
    const chosenItems = allItems
      .map((it) => {
        const key = `${it.sku}::${it.size}`;
        const rawQty = returnSelectedQty[key] ?? (returnKind === 'partial_return' ? 0 : it.quantity);
        const qty = Math.max(0, Math.min(it.quantity, rawQty));
        return qty > 0 ? { sku: it.sku, size: it.size, returnQty: qty } : null;
      })
      .filter((x): x is { sku: string; size: string; returnQty: number } => Boolean(x));

    if (chosenItems.length === 0) {
      setReturnError(
        isHi
          ? 'कृपया वापसी/एक्सचेंज के लिए कम से कम एक आइटम चुनें।'
          : 'Select at least one item and quantity to return.'
      );
      return;
    }

    const isCodRefund =
      returnTarget.paymentMethod === 'COD' &&
      returnKind !== 'replacement' &&
      returnKind !== 'exchange';
    if (isCodRefund && returnRefundMethod === 'upi_manual' && returnRefundUpiId.trim() && !returnRefundUpiId.includes('@')) {
      setReturnError(
        isHi
          ? 'कृपया सही UPI ID दर्ज करें (जैसे name@upi)।'
          : 'Enter a valid UPI ID (e.g. name@upi) or leave blank for manual follow-up.'
      );
      return;
    }

    setReturnSubmitting(true);
    setReturnError(null);
    try {
      const effectivePickupLoc: DeliveryLocationRecord = returnPickupLoc ?? {
        lat: returnTarget.delivery_location?.lat ?? null,
        lng: returnTarget.delivery_location?.lng ?? null,
        source: returnTarget.delivery_location?.source ?? 'manual',
        pincode: returnTarget.delivery_location?.pincode ?? returnTarget.pincode,
        city: returnTarget.delivery_location?.city ?? returnTarget.city,
        addressText: returnTarget.delivery_location?.addressText ?? returnTarget.addressLine,
      };
      const effectiveType: 'return' | 'exchange' =
        returnKind === 'exchange' || returnKind === 'replacement' ? 'exchange' : 'return';
      const effectiveMethod: RefundMethod =
        returnKind === 'replacement' || returnKind === 'exchange'
          ? 'replacement'
          : returnTarget.paymentMethod === 'COD'
          ? returnRefundMethod === 'original_payment'
            ? 'upi_manual'
            : returnRefundMethod
          : returnRefundMethod;

      const resp = await fetch(`/api/orders/${returnTarget.masterOrderId}/return`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${authToken}`,
        },
        body: JSON.stringify({
          type: effectiveType,
          return_type: returnKind,
          reason: returnReason,
          selectedItems: chosenItems,
          proofUrl: returnProofUrls[0] || returnProofUrl || undefined,
          proofUrls: returnProofUrls.length > 0 ? returnProofUrls : undefined,
          proofNote: returnProofNote.trim() || undefined,
          refundMethod: effectiveMethod,
          refundUpiId: returnRefundUpiId.trim() || undefined,
          refundAccountHolder: returnRefundAccountHolder.trim() || undefined,
          delivery_location: effectivePickupLoc,
        }),
      });
      const data = (await resp.json().catch(() => ({}))) as { order?: MasterOrder; error?: string };
      if (resp.ok && data.order) {
        fetch('/api/refunds', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            masterOrderId: returnTarget.masterOrderId,
            customerEmail: userProfile?.email || returnTarget.customerEmail,
            amount: returnTarget.totalAmount,
            reason: returnReason,
          }),
        }).catch(() => undefined);
        onOrderUpdated(data.order);
        notifyDispatchUpdated();
        setReturnTarget(null);
        setReturnProofUrl('');
        setReturnProofUrls([]);
        setReturnProofNote('');
        setReturnSelectedQty({});
        setReturnRefundUpiId('');
        setReturnRefundAccountHolder('');
        setReturnPickupLoc(null);
        setShowReturnMapPicker(false);
        setReturnError(null);
        notify(
          isHi
            ? 'वापसी / एक्सचेंज अनुरोध दर्ज हो गया।'
            : `${returnKind.replace(/_/g, ' ')} request submitted & synced.`
        );
      } else {
        const msg = data.error ?? (isHi ? 'अनुरोध दर्ज नहीं हो सका।' : 'Unable to submit return request.');
        setReturnError(msg);
        notify(msg, true);
      }
    } catch {
      const msg = isHi
        ? 'सर्वर से कनेक्ट नहीं हो सका। कृपया फिर से प्रयास करें।'
        : 'Network error while submitting return request. Please try again.';
      setReturnError(msg);
      notify(msg, true);
    } finally {
      setReturnSubmitting(false);
    }
  };

  const handleShareApp = async () => {
    playClickBeep();
    const shareText = isHi
      ? 'ZivkoShop — आसान Cash on Delivery और वापसी सुविधा के साथ शॉपिंग करें!'
      : 'Shop on ZivkoShop with Cash on Delivery and easy returns!';
    const shareUrl = window.location.origin;
    if (navigator.share) {
      try {
        await navigator.share({ title: 'ZivkoShop', text: shareText, url: shareUrl });
        return;
      } catch {
        // Fallback to copying link below when share sheet is unavailable/cancelled
      }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(`${shareText} ${shareUrl}`).catch(() => undefined);
      notify(isHi ? 'ऐप लिंक कॉपी हुआ।' : 'App link copied to clipboard.');
    } else {
      notify(shareUrl);
    }
  };

  const shareInvoice = async (order: MasterOrder) => {
    playClickBeep();
    const { totalAmount } = computeOrderTotals(order);
    const statusLabel = ORDER_STATUS_LABELS[order.status]?.[locale] ?? order.status;
    const text = `ZivkoShop Order ${order.masterOrderId} — ₹${totalAmount.toLocaleString('en-IN')} (${statusLabel})`;
    if (navigator.share) {
      await navigator.share({ title: 'ZivkoShop Receipt', text }).catch(() => undefined);
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
      notify(isHi ? 'रसीद विवरण कॉपी हुआ।' : 'Receipt summary copied.');
    }
  };

  const openSheet = (sheet: ProfileSheetKey) => {
    playClickBeep();
    setActiveSheet(sheet);
  };

  const invoiceTotals = selectedInvoiceOrder ? computeOrderTotals(selectedInvoiceOrder) : null;
  const resolvedDark = brightnessMode === 'dark';

  const rowBtnClass =
    'w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-black/[0.025] dark:hover:bg-white/[0.04] active:scale-[0.995] transition-all';

  const renderSectionRow = (
    icon: typeof MapPin,
    title: string,
    subtitle: string | undefined,
    onClick: () => void,
    rightSlot?: React.ReactNode
  ) => {
    const Icon = icon;
    return (
      <button type="button" onClick={onClick} className={rowBtnClass}>
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-8 h-8 rounded-full zk-surface-alt border zk-border flex items-center justify-center shrink-0">
            <Icon className="w-4 h-4 zk-muted" />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold zk-text leading-snug truncate">{title}</div>
            {subtitle && <div className="text-[11px] zk-muted truncate">{subtitle}</div>}
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {rightSlot}
          <ChevronRight className="w-4 h-4 zk-muted" />
        </div>
      </button>
    );
  };

  /* ------------------------------------------------------------------------ */
  /*  Orders Sub-View (All + Delivered pills hidden at 0, 3-day returns, PDF) */
  /* ------------------------------------------------------------------------ */
  if (subView === 'orders') {
    return (
      <div className="max-w-2xl mx-auto px-4 pb-28 pt-4 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              playClickBeep();
              setSubView('profile');
            }}
            className="inline-flex items-center gap-2 text-sm font-bold hover:opacity-80"
          >
            <ArrowLeft className="w-5 h-5" />
            <span>{isHi ? 'प्रोफ़ाइल' : 'Profile'}</span>
          </button>
          <div className="text-xs font-mono-num zk-muted font-semibold">
            {isHi ? 'आपके ऑर्डर' : 'Your orders'} ({validOrders.length})
          </div>
        </div>

        {actionNotice && (
          <div
            role={actionNoticeIsError ? 'alert' : 'status'}
            className={`fixed bottom-20 md:bottom-5 right-4 z-50 max-w-sm px-4 py-3 rounded-xl text-xs font-bold shadow-xl border ${
              actionNoticeIsError
                ? 'bg-rose-600 text-white border-rose-500'
                : 'bg-emerald-600 text-white border-emerald-500'
            }`}
          >
            {actionNotice}
          </div>
        )}

        <h1 className="font-display font-bold text-2xl">
          {isHi ? 'सभी ऑर्डर' : 'All Orders'}{' '}
          <span className="text-base font-mono-num zk-muted">({validOrders.length})</span>
        </h1>

        {isSignedInWithGoogle ? (
          <form
            onSubmit={handleLinkGuestOrderSubmit}
            className="p-3.5 rounded-2xl zk-surface border zk-border space-y-2"
          >
            <div className="text-xs font-bold">
              {isHi ? 'पुराना गेस्ट ऑर्डर जोड़ें' : 'Link a guest order to your Google account'}
            </div>
            <div className="flex gap-2">
              <input
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                placeholder={isHi ? 'Order ID या 10-अंक मोबाइल नंबर' : 'Order ID (e.g. ZKO-...) or 10-digit phone'}
                className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl border zk-border zk-surface-alt text-xs"
              />
              <button
                type="submit"
                disabled={linkingOrder}
                className="min-h-[38px] px-4 rounded-xl zk-primary-bg text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                {linkingOrder ? (isHi ? 'जोड़ रहे हैं...' : 'Linking...') : isHi ? 'जोड़ें' : 'Link Order'}
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-2.5">
            <form
              onSubmit={handleTrackLocalOrderSubmit}
              className="p-3.5 rounded-2xl zk-surface border zk-border space-y-2"
            >
              <div className="text-xs font-bold">
                {isHi
                  ? 'Order ID या मोबाइल नंबर से ऑर्डर खोजें'
                  : 'Find an order by Order ID or 10-digit phone'}
              </div>
              <div className="flex gap-2">
                <input
                  value={trackInput}
                  onChange={(e) => setTrackInput(e.target.value)}
                  placeholder={
                    isHi
                      ? 'Order ID (ZKO-...) या 10-अंक फ़ोन'
                      : 'Order ID (e.g. ZKO-...) or 10-digit phone'
                  }
                  className="flex-1 min-w-0 min-h-[38px] px-3 rounded-xl border zk-border zk-surface-alt text-xs"
                />
                <button
                  type="submit"
                  disabled={trackingOrder}
                  className="min-h-[38px] px-4 rounded-xl zk-primary-bg text-xs font-semibold whitespace-nowrap disabled:opacity-50"
                >
                  {trackingOrder
                    ? isHi
                      ? 'खोज रहे हैं...'
                      : 'Finding...'
                    : isHi
                    ? 'ऑर्डर देखें'
                    : 'Find Order'}
                </button>
              </div>
            </form>
            {!userProfile && (
              <EmailOtpBox
                locale={locale}
                compact
                syncState={googleSyncState}
                syncDetail={googleSyncDetail}
                onRetrySync={() => void runGoogleSessionSync()}
                onVerified={() => {
                  const prof = loadVerifiedEmailFromStorage();
                  setLocalVerifiedProfile(prof);
                  void runGoogleSessionSync();
                }}
                onChangeAccount={() => {
                  clearGoogleIdToken();
                  setLocalVerifiedProfile(null);
                  setGoogleOrders([]);
                  setGoogleSyncState('idle');
                  setGoogleSyncDetail('');
                }}
                onSignOut={() => {
                  clearGoogleIdToken();
                  setLocalVerifiedProfile(null);
                  setGoogleOrders([]);
                  setGoogleSyncState('idle');
                  setGoogleSyncDetail('');
                  onLogout();
                }}
                onNotify={notify}
              />
            )}
          </div>
        )}

        {(() => {
          const latestUnratedDelivered = validOrders.find(
            (o) =>
              o.status === 'delivered' &&
              !ratingsMap[o.masterOrderId] &&
              o.masterOrderId !== dismissedRatingPromptId
          );
          if (!latestUnratedDelivered) return null;
          return (
            <div className="p-3.5 rounded-2xl border border-amber-400/50 bg-amber-50/80 dark:bg-amber-950/30 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-amber-400/20 text-amber-700 dark:text-amber-300 flex items-center justify-center shrink-0">
                  <Star className="w-4 h-4 fill-current" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-amber-950 dark:text-amber-100">
                    {isHi
                      ? `ऑर्डर ${latestUnratedDelivered.masterOrderId} डिलीवर हो गया — रेटिंग दें!`
                      : `Order ${latestUnratedDelivered.masterOrderId} delivered — Rate your experience`}
                  </div>
                  <div className="text-[11px] text-amber-900/80 dark:text-amber-200/80 mt-0.5">
                    {isHi
                      ? 'उत्पादों और डिलीवरी बॉय को अलग-अलग 1–5 स्टार दें।'
                      : 'Rate your purchased items and delivery boy (1–5 stars).'}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    playClickBeep();
                    setRatingTarget(latestUnratedDelivered);
                  }}
                  className="min-h-[36px] px-3.5 rounded-xl zk-primary-bg text-xs font-bold inline-flex items-center gap-1.5"
                >
                  <Star className="w-3.5 h-3.5 fill-current" />
                  <span>{isHi ? 'अभी रेट करें' : 'Rate Order & Delivery'}</span>
                </button>
                <button
                  type="button"
                  aria-label={isHi ? 'बंद करें' : 'Dismiss'}
                  onClick={() => setDismissedRatingPromptId(latestUnratedDelivered.masterOrderId)}
                  className="w-8 h-8 rounded-lg border border-amber-400/40 flex items-center justify-center text-amber-900 dark:text-amber-200 hover:bg-amber-400/15"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          );
        })()}

        {(() => {
          const ratingBreakdown = aggregateOrderRatings(ratingsMap);
          const hasSummary =
            ratingBreakdown.productCount > 0 || ratingBreakdown.deliveryCount > 0;
          if (!hasSummary) return null;
          return (
            <div className="p-3.5 rounded-2xl zk-surface border zk-border space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold">
                  {isHi ? 'आपकी रेटिंग का सारांश' : 'Your Feedback Summary'}
                </span>
                <div className="flex flex-wrap items-center gap-2 font-mono-num text-[11px]">
                  {ratingBreakdown.productAvg !== null && (
                    <span className="px-2 py-0.5 rounded-full bg-amber-400/15 text-amber-900 dark:text-amber-200 font-semibold">
                      {isHi ? 'उत्पाद' : 'Items'}: ★ {ratingBreakdown.productAvg.toFixed(1)} ({ratingBreakdown.productCount})
                    </span>
                  )}
                  {ratingBreakdown.deliveryAvg !== null && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-800 dark:text-emerald-200 font-semibold">
                      {isHi ? 'डिलीवरी' : 'Delivery'}: ★ {ratingBreakdown.deliveryAvg.toFixed(1)} ({ratingBreakdown.deliveryCount})
                    </span>
                  )}
                </div>
              </div>
              {ratingBreakdown.tagGroups.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {ratingBreakdown.tagGroups.slice(0, 5).map((tag) => (
                    <span
                      key={tag.label}
                      className="px-2 py-0.5 rounded-full border zk-border zk-surface-alt text-[10px] font-semibold zk-muted"
                    >
                      {tag.label} · {tag.count}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })()}

        {(() => {
          const quickReplies = getSupportQuickReplies(validOrders, locale);
          if (quickReplies.length === 0) return null;
          const activeReply = quickReplies.find((r) => r.id === activeQuickReplyId) ?? null;
          return (
            <div className="p-3.5 rounded-2xl zk-surface border zk-border space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-bold">
                <Headphones className="w-3.5 h-3.5 zk-primary-text" />
                <span>{isHi ? 'त्वरित ऑर्डर एवं रिटर्न मदद' : 'Quick Order & Return Help'}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {quickReplies.map((qr) => (
                  <button
                    key={qr.id}
                    type="button"
                    onClick={() => {
                      playClickBeep();
                      setActiveQuickReplyId((prev) => (prev === qr.id ? null : qr.id));
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-[11px] font-semibold transition-colors ${
                      activeQuickReplyId === qr.id
                        ? 'zk-primary-bg border-transparent'
                        : 'zk-surface-alt zk-border hover:border-[var(--zk-primary)]'
                    }`}
                  >
                    {qr.label}
                  </button>
                ))}
              </div>
              {activeReply && (
                <div className="p-2.5 rounded-xl zk-surface-alt border zk-border text-xs leading-relaxed">
                  {activeReply.answer}
                </div>
              )}
            </div>
          );
        })()}

        {validOrders.length > 0 && (
          <div className="flex items-center gap-2">
            {ORDER_TABS.map((tab) => {
              const active = activeTab === tab.key;
              const count =
                tab.key === 'all'
                  ? validOrders.length
                  : validOrders.filter((o) => isDeliveredFamily(o)).length;
              return (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => {
                    playClickBeep();
                    setActiveTab(tab.key);
                  }}
                  className={`min-h-[38px] px-4 rounded-xl border text-xs font-semibold transition-colors ${
                    active
                      ? 'zk-primary-bg border-transparent'
                      : 'zk-surface zk-border zk-muted hover:zk-text'
                  }`}
                >
                  {isHi ? tab.labelHi : tab.label} ({count})
                </button>
              );
            })}
          </div>
        )}

        {visibleOrders.length === 0 ? (
          <div className="p-8 rounded-2xl zk-surface border zk-border text-center space-y-2">
            <Package className="w-8 h-8 zk-muted mx-auto" />
            <div className="text-sm font-semibold">
              {activeTab === 'all'
                ? isHi
                  ? 'अभी इस डिवाइस पर कोई ऑर्डर नहीं मिला।'
                  : 'No orders found on this device yet.'
                : isHi
                ? 'कोई डिलीवर ऑर्डर नहीं है।'
                : 'No delivered orders yet.'}
            </div>
            <p className="text-xs zk-muted">
              {isHi
                ? 'नए ऑर्डर यहाँ अपने-आप दिखेंगे। पुराना ऑर्डर देखने के लिए ऊपर Order ID या 10-अंक मोबाइल नंबर दर्ज करें।'
                : 'Placed orders appear here automatically. To pull up an earlier order, enter its Order ID or 10-digit phone number above.'}
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {visibleOrders.map((order) => {
              const statusMeta = ORDER_STATUS_LABELS[order.status] ?? {
                en: order.status.replace(/_/g, ' '),
                hi: order.status.replace(/_/g, ' '),
                badge: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
              };
              const returnEligibility = checkReturnEligibility72h(order.deliveredAt, serverTime);
              const { items, subtotal, discountAmount, deliveryFee, totalAmount } =
                computeOrderTotals(order);
              const isCod = order.paymentMethod === 'COD';
              const isPaid = order.paymentStatus === 'paid';
              const collectedVia = order.deliveryCollection?.collectedVia;
              const viaText =
                collectedVia === 'upi'
                  ? 'UPI'
                  : collectedVia === 'bank_transfer'
                  ? 'BANK TRANSFER'
                  : 'CASH';
              const refText = order.deliveryCollection?.referenceId;
              const paymentBadgeLabel =
                order.paymentMethod === 'WALLET'
                  ? isHi
                    ? `वॉलेट · भुगतान पूर्ण`
                    : `WALLET · PAID`
                  : isCod
                  ? isPaid
                    ? isHi
                      ? `COD · ${viaText} भुगतान`
                      : `COD · ${viaText}`
                    : (order.walletUsedAmount ?? 0) > 0
                    ? isHi ? 'COD + वॉलेट' : 'COD + WALLET'
                    : 'COD'
                  : isPaid
                  ? isHi ? 'ऑनलाइन भुगतान पूर्ण' : 'ONLINE PAID'
                  : `${order.paymentMethod} · ${order.paymentStatus.toUpperCase()}`;
              const paymentBadgeClass = isPaid
                ? 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border-emerald-500/30'
                : isCod
                ? 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border-amber-500/30'
                : 'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30';
              const remPayable =
                order.remainingPayableAmount ??
                Math.max(0, totalAmount - (order.walletUsedAmount ?? 0));
              const paymentLine =
                order.paymentMethod === 'WALLET'
                  ? isHi
                    ? `ज़िवकोशॉप वॉलेट से भुगतान${order.walletTxnId ? ` (${order.walletTxnId})` : ''} — ₹0 देय`
                    : `PAID VIA WALLET${order.walletTxnId ? ` (${order.walletTxnId})` : ''} — ₹0 TO COLLECT`
                  : isCod
                  ? isPaid
                    ? isHi
                      ? `COD प्राप्त (${viaText})${refText ? ` · Ref: ${refText}` : ''} — ₹0 देय`
                      : `COD COLLECTED VIA ${viaText}${refText ? ` · Ref: ${refText}` : ''} — ₹0 TO COLLECT`
                    : (order.walletUsedAmount ?? 0) > 0
                    ? isHi
                      ? `वॉलेट ₹${(order.walletUsedAmount ?? 0).toLocaleString('en-IN')} घटाकर COD देय ₹${remPayable.toLocaleString('en-IN')}`
                      : `WALLET ₹${(order.walletUsedAmount ?? 0).toLocaleString('en-IN')} APPLIED · COD DUE ₹${remPayable.toLocaleString('en-IN')}`
                    : isHi
                    ? `डिलीवरी पर देय नकद ₹${totalAmount.toLocaleString('en-IN')}`
                    : `COD CASH TO COLLECT ₹${totalAmount.toLocaleString('en-IN')}`
                  : isPaid
                  ? isHi
                    ? 'ऑनलाइन भुगतान हो चुका — ₹0 देय'
                    : 'PAID ONLINE — ₹0 TO COLLECT'
                  : isHi
                  ? `भुगतान बाकी ₹${remPayable.toLocaleString('en-IN')}`
                  : `PAYMENT DUE ₹${remPayable.toLocaleString('en-IN')}`;

              return (
                <article
                  key={order.masterOrderId}
                  className="p-4 sm:p-5 rounded-2xl zk-surface border zk-border space-y-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b zk-border">
                    <div>
                      <div className="font-display font-bold text-sm font-mono-num">
                        {order.masterOrderId}
                      </div>
                      <div className="text-[11px] zk-muted mt-0.5">
                        {new Date(order.createdAt).toLocaleDateString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
                        <span className={`inline-block px-2 py-0.5 rounded-full border text-[10px] font-bold ${paymentBadgeClass}`}>
                          {paymentBadgeLabel}
                        </span>
                        {isPaid && (
                          <span className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                const gateUrl = `${window.location.origin}/?gateVerify=${encodeURIComponent(order.masterOrderId)}`;
                                void navigator.clipboard?.writeText(gateUrl);
                                window.open(gateUrl, '_blank', 'noopener,noreferrer');
                              }}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-[10px] font-bold hover:bg-emerald-500/20"
                            >
                              ✓ Gate Link
                            </button>
                          </span>
                        )}
                        <span className="text-[10px] font-bold zk-muted font-mono-num">
                          {paymentLine}
                        </span>
                      </div>
                    </div>
                    <div className="text-right space-y-1">
                      <div className="font-display font-extrabold text-base font-mono-num">
                        ₹{totalAmount.toLocaleString('en-IN')}
                      </div>
                      <span
                        className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusMeta.badge}`}
                      >
                        {isHi ? statusMeta.hi : statusMeta.en}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-xl zk-surface-alt border zk-border px-3 py-2 text-xs font-medium flex flex-wrap items-center justify-between gap-2">
                    <span>{isHi ? `स्थिति: ${statusMeta.hi}` : `Status: ${statusMeta.en}`}</span>
                    {order.riderLiveLocation && typeof order.approxDistanceMeters === 'number' && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 dark:text-emerald-200 font-mono-num">
                        <MapPin className="w-3 h-3 shrink-0" />
                        <span>
                          {order.approxDistanceMeters < 1000
                            ? `~${order.approxDistanceMeters} m`
                            : `~${(order.approxDistanceMeters / 1000).toFixed(1)} km`}{' '}
                          {isHi ? 'दूर' : 'away'}
                        </span>
                      </span>
                    )}
                    {order.deliveredAt && (
                      <span className="text-[11px] font-mono-num zk-muted">
                        {isHi ? 'डिलीवरी समय: ' : 'Delivered At: '}
                        {new Date(order.deliveredAt).toLocaleString('en-IN', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                    )}
                  </div>

                  {order.deliveryFailure && (
                    <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-800 dark:text-rose-200 space-y-0.5">
                      <div className="font-bold">
                        {isHi ? 'डिलीवरी पूरी नहीं हो सकी:' : 'Delivery Attempt Unsuccessful:'}{' '}
                        {order.deliveryFailure.reason}
                      </div>
                      {order.deliveryFailure.note && (
                        <div className="text-[11px] opacity-90">{order.deliveryFailure.note}</div>
                      )}
                      <div className="text-[10px] font-mono-num opacity-80">
                        {new Date(order.deliveryFailure.failedAt).toLocaleString('en-IN')}
                      </div>
                    </div>
                  )}

                  <div className="divide-y zk-border">
                    {items.map((it) => (
                      <div
                        key={`${it.sku}-${it.size}`}
                        className="py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <OrderItemThumbnail
                            item={it}
                            alt={it.title}
                            sizeClass="w-14 h-14"
                            roundedClass="rounded-xl"
                            clickable
                          />
                          <div className="min-w-0">
                            <div className="font-semibold truncate">{it.title}</div>
                            <div className="zk-muted">
                              {it.colorName} · {it.size} × {it.quantity}
                            </div>
                          </div>
                        </div>
                        <span className="font-mono-num font-semibold shrink-0">
                          ₹{it.lineTotal.toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl zk-surface-alt border zk-border p-3 space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="zk-muted">{isHi ? 'उप-योग' : 'Items Subtotal'}</span>
                      <span className="font-mono-num">₹{subtotal.toLocaleString('en-IN')}</span>
                    </div>
                    {discountAmount > 0 && (
                      <div className="flex justify-between zk-accent-text font-semibold">
                        <span>{isHi ? 'कूपन छूट' : 'Coupon Discount'}</span>
                        <span className="font-mono-num">−₹{discountAmount.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="zk-muted">{isHi ? 'डिलीवरी शुल्क' : 'Delivery Fee'}</span>
                      <span className="font-mono-num">
                        {deliveryFee === 0 ? (isHi ? 'मुफ़्त' : 'FREE') : `₹${deliveryFee}`}
                      </span>
                    </div>
                    <div className="flex justify-between font-bold text-sm pt-1.5 border-t zk-border">
                      <span>{isHi ? 'कुल राशि' : 'Total Amount'}</span>
                      <span className="font-mono-num">₹{totalAmount.toLocaleString('en-IN')}</span>
                    </div>
                    {(order.walletUsedAmount ?? 0) > 0 && (
                      <div className="flex justify-between text-[11px] font-semibold text-emerald-700 dark:text-emerald-300">
                        <span>
                          {isHi ? 'वॉलेट से भुगतान' : 'Wallet Paid'}
                          {order.walletTxnId ? ` (${order.walletTxnId})` : ''}
                        </span>
                        <span className="font-mono-num">
                          −₹{(order.walletUsedAmount ?? 0).toLocaleString('en-IN')}
                        </span>
                      </div>
                    )}
                    {(order.walletUsedAmount ?? 0) > 0 && order.paymentMethod !== 'WALLET' && (
                      <div className="flex justify-between text-[11px] font-semibold">
                        <span className="zk-muted">{isHi ? 'बाकी देय राशि' : 'Remaining Payable'}</span>
                        <span className="font-mono-num">₹{remPayable.toLocaleString('en-IN')}</span>
                      </div>
                    )}
                    {order.walletRefundTxnId && (
                      <div className="flex justify-between text-[11px] font-bold text-purple-700 dark:text-purple-300">
                        <span>{isHi ? 'वॉलेट रिफंड ID' : 'Wallet Refund Ledger'}</span>
                        <span className="font-mono">{order.walletRefundTxnId}</span>
                      </div>
                    )}
                    {(() => {
                      const sync = resolveOrderReturnSyncState({ ...order, totalAmount });
                      if (!order.returnRequest && sync.refundedAmount === 0) return null;
                      return (
                        <div className="pt-1.5 mt-1 border-t border-dashed zk-border space-y-0.5 text-[11px]">
                          <div className="flex justify-between">
                            <span className="zk-muted">{isHi ? 'नेट भुगतान' : 'Net Paid'}</span>
                            <span className="font-mono-num font-semibold">₹{sync.netPaidAmount.toLocaleString('en-IN')}</span>
                          </div>
                          <div className="flex justify-between">
                            <span className="zk-muted">{isHi ? 'रिफंड राशि' : 'Refunded'}</span>
                            <span className="font-mono-num font-bold text-purple-700 dark:text-purple-300">
                              ₹{sync.refundedAmount.toLocaleString('en-IN')}
                            </span>
                          </div>
                          {sync.heldRefundAmount > 0 && (
                            <div className="flex justify-between">
                              <span className="zk-muted">
                                {sync.isQcHold
                                  ? isHi ? 'QC होल्ड राशि' : 'QC Hold Amount'
                                  : isHi ? 'प्रोसेसिंग रिफंड' : 'Initiated Refund'}
                              </span>
                              <span className="font-mono-num font-bold text-amber-700 dark:text-amber-300">
                                ₹{sync.heldRefundAmount.toLocaleString('en-IN')}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between">
                            <span className="zk-muted">{isHi ? 'स्थिति / बैलेंस' : 'Status / Balance'}</span>
                            <span className="font-mono-num font-semibold">
                              {sync.isReplacement
                                ? `${isHi ? 'रिप्लेसमेंट' : 'Replacement'}${sync.replacementOrderRef ? ` (${sync.replacementOrderRef})` : ''}`
                                : sync.isQcHold
                                ? isHi ? 'QC होल्ड' : 'QC HOLD'
                                : sync.isRejected
                                ? isHi ? 'अस्वीकृत' : 'Rejected'
                                : `₹${sync.balanceAmount.toLocaleString('en-IN')}`}
                            </span>
                          </div>
                        </div>
                      );
                    })()}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          playClickBeep();
                          setSelectedInvoiceOrder(order);
                        }}
                        className="min-h-[36px] px-3 rounded-lg border zk-border text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{isHi ? 'रसीद देखें' : 'View Receipt'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          playClickBeep();
                          downloadOrderReceiptPdf(order, computeOrderTotals(order));
                        }}
                        className="min-h-[36px] px-3 rounded-lg border zk-border text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>{isHi ? 'PDF डाउनलोड' : 'Download PDF'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => shareInvoice(order)}
                        className="min-h-[36px] px-3 rounded-lg border zk-border text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-black/5 dark:hover:bg-white/10"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>{isHi ? 'शेयर' : 'Share'}</span>
                      </button>
                      {order.status === 'delivered' && (() => {
                        const savedRating = ratingsMap[order.masterOrderId] ?? null;
                        const summary = getOrderRatingSummary(savedRating);
                        if (savedRating) {
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                playClickBeep();
                                setRatingTarget(order);
                              }}
                              className="min-h-[36px] px-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-xs font-semibold inline-flex items-center gap-1.5 hover:opacity-90"
                            >
                              <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                              <span>
                                {isHi ? 'रेट किया गया' : 'Rated'}
                                {summary.itemAvg ? ` · ${summary.itemAvg}★` : ''}
                                {summary.deliveryStars
                                  ? ` · ${isHi ? 'डिलीवरी' : 'Del'} ${summary.deliveryStars}★`
                                  : ''}
                              </span>
                            </button>
                          );
                        }
                        return (
                          <button
                            type="button"
                            onClick={() => {
                              playClickBeep();
                              setRatingTarget(order);
                            }}
                            className="min-h-[36px] px-3 rounded-lg border border-amber-400/60 bg-amber-400/15 text-amber-900 dark:text-amber-200 text-xs font-bold inline-flex items-center gap-1.5 hover:bg-amber-400/25"
                          >
                            <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-500" />
                            <span>{isHi ? 'ऑर्डर और डिलीवरी रेट करें' : 'Rate Order & Delivery'}</span>
                          </button>
                        );
                      })()}
                    </div>

                    {order.returnRequest ? (() => {
                      const rr = order.returnRequest;
                      const ledger = rr.refund_ledger ?? rr.refund_account;
                      const sync = resolveOrderReturnSyncState({ ...order, totalAmount });
                      const allProofs = Array.from(
                        new Set([
                          ...(Array.isArray(rr.proofUrls) ? rr.proofUrls : []),
                          ...(rr.proofUrl ? [rr.proofUrl] : []),
                        ].filter((u) => isSafeReturnImageUrl(u)))
                      );
                      const isRefunded = sync.isRefundCompleted;
                      const isReplacement = sync.isReplacement;
                      const isQcHold = sync.isQcHold;
                      const isRejected = sync.isRejected;
                      const isPickedUp =
                        isRefunded ||
                        isReplacement ||
                        order.status === 'return_picked_up' ||
                        rr.status === 'picked_up';
                      const isClosedReturn =
                        !isPickedUp && !isQcHold && !isRejected && Boolean(rr.pickupAutoClosed);
                      const isPickupFailed =
                        !isPickedUp &&
                        !isClosedReturn &&
                        !isRejected &&
                        rr.status === 'pickup_failed';
                      const stageLabel = sync.decisionLabel;
                      const selectedList = Array.isArray(rr.selectedItems) && rr.selectedItems.length > 0
                        ? rr.selectedItems
                        : null;
                      return (
                        <div
                          className={`w-full rounded-xl p-3 text-xs space-y-2 border ${
                            isQcHold
                              ? 'bg-amber-500/15 border-amber-500/40'
                              : isReplacement
                              ? 'bg-emerald-500/10 border-emerald-500/30'
                              : isRejected
                              ? 'bg-rose-500/10 border-rose-500/30'
                              : isPickedUp
                              ? 'bg-purple-500/10 border-purple-500/30'
                              : isClosedReturn
                              ? 'bg-slate-500/10 border-slate-400/40'
                              : isPickupFailed
                              ? 'bg-rose-500/10 border-rose-500/30'
                              : 'bg-amber-500/10 border-amber-500/30'
                          }`}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span
                              className={`font-bold ${
                                isPickedUp
                                  ? 'text-purple-800 dark:text-purple-300'
                                  : isClosedReturn
                                  ? 'text-slate-700 dark:text-slate-200'
                                  : isPickupFailed
                                  ? 'text-rose-800 dark:text-rose-300'
                                  : 'text-amber-800 dark:text-amber-300'
                              }`}
                            >
                              {(rr.return_type || rr.type).replace(/_/g, ' ').toUpperCase()} #{rr.returnId}
                            </span>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${
                                  isReplacement
                                    ? 'bg-emerald-600 text-white'
                                    : isRefunded
                                    ? 'bg-purple-700 text-white'
                                    : isQcHold
                                    ? 'bg-amber-300 text-amber-950'
                                    : isRejected
                                    ? 'bg-rose-600 text-white'
                                    : isPickedUp
                                    ? 'bg-purple-500/20 text-purple-900 dark:text-purple-200'
                                    : isClosedReturn
                                    ? 'bg-slate-500/20 text-slate-800 dark:text-slate-200'
                                    : isPickupFailed
                                    ? 'bg-rose-500/20 text-rose-900 dark:text-rose-200'
                                    : 'bg-amber-500/20 text-amber-900 dark:text-amber-200'
                                }`}
                              >
                                {isReplacement && sync.replacementOrderRef
                                  ? `${stageLabel} (${sync.replacementOrderRef})`
                                  : stageLabel}
                              </span>
                              {!isReplacement && !isRefunded && !isRejected && rr.verificationStatus === 'verified' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-emerald-500/15 text-emerald-900 dark:text-emerald-200">
                                  Pickup Verified
                                </span>
                              )}
                              {!isReplacement && !isRefunded && !isRejected && rr.verificationStatus === 'item_mismatch' && (
                                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold uppercase bg-rose-500/15 text-rose-900 dark:text-rose-200">
                                  Item Mismatch
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-[11px] zk-muted">
                            {isHi ? 'कारण: ' : 'Reason: '}{rr.reason}
                            {rr.proofNote ? ` · ${rr.proofNote}` : ''}
                          </div>

                          {/* Return Items Snapshot (Partial or Full) + All Proof Photos */}
                          <div className="flex flex-wrap items-center gap-2 pt-0.5">
                            {selectedList
                              ? selectedList.map((si) => (
                                  <div
                                    key={`custret-si-${order.masterOrderId}-${si.sku}-${si.size}`}
                                    className="flex items-center gap-1.5 rounded-lg border zk-border zk-surface pr-2 py-0.5 pl-0.5"
                                  >
                                    <OrderItemThumbnail
                                      item={si}
                                      alt={si.title}
                                      sizeClass="w-10 h-10"
                                      roundedClass="rounded-md"
                                      clickable
                                    />
                                    <div className="text-[10px] leading-tight max-w-[140px]">
                                      <div className="font-semibold truncate">{si.title}</div>
                                      <div className="zk-muted">
                                        {si.size} · Return {si.returnQty}/{si.orderedQty}
                                      </div>
                                    </div>
                                  </div>
                                ))
                              : items.map((it) => (
                                  <div
                                    key={`custret-${order.masterOrderId}-${it.sku}-${it.size}`}
                                    className="flex items-center gap-1.5 rounded-lg border zk-border zk-surface pr-2 py-0.5 pl-0.5"
                                  >
                                    <OrderItemThumbnail
                                      item={it}
                                      alt={it.title}
                                      sizeClass="w-10 h-10"
                                      roundedClass="rounded-md"
                                      clickable
                                    />
                                    <div className="text-[10px] leading-tight max-w-[130px]">
                                      <div className="font-semibold truncate">{it.title}</div>
                                      <div className="zk-muted">
                                        {it.colorName} · {it.size} × {it.quantity}
                                      </div>
                                    </div>
                                  </div>
                                ))}
                            {allProofs.map((url, idx) => (
                              <div
                                key={`custproof-${order.masterOrderId}-${idx}`}
                                className="flex items-center gap-1.5 rounded-lg border zk-border zk-surface pr-2 py-0.5 pl-0.5"
                              >
                                <SafeProofThumbnail
                                  src={url}
                                  alt={`Return proof ${idx + 1}`}
                                  sizeClass="w-10 h-10"
                                  label={isHi ? `रिटर्न प्रूफ ${idx + 1} खोलें` : `Open return proof ${idx + 1}`}
                                />
                                <span className="text-[10px] font-semibold">
                                  {isHi ? `प्रूफ ${idx + 1}` : `Proof ${idx + 1}`}
                                </span>
                              </div>
                            ))}
                          </div>

                          {/* Refund Ledger / Replacement Status — strictly synced via resolveOrderReturnSyncState */}
                          {(ledger || sync.isRefundCompleted || sync.isReplacement || sync.isQcHold) && (
                            <div className="rounded-lg zk-surface border zk-border px-2.5 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                              <div className="space-y-0.5">
                                <div className="font-bold">
                                  {sync.isReplacement
                                    ? `${isHi ? 'रिप्लेसमेंट' : 'Replacement'} (₹0)`
                                    : sync.isQcHold
                                    ? `${isHi ? 'QC होल्ड राशि' : 'Held Amount'}: ₹${sync.heldRefundAmount.toLocaleString('en-IN')}`
                                    : sync.isRejected
                                    ? isHi ? 'रिफंड अस्वीकृत (₹0)' : 'Refund Rejected (₹0)'
                                    : `${isHi ? 'रिफंड' : 'Refund'}: ₹${(sync.isRefundCompleted ? sync.refundedAmount : sync.expectedRefundAmount).toLocaleString('en-IN')}`}
                                  {!sync.isReplacement && sync.effectiveMethod !== 'unset'
                                    ? ` · ${sync.effectiveMethod.replace(/_/g, ' ').toUpperCase()}`
                                    : ''}
                                </div>
                                {sync.upiId && (
                                  <div className="text-[10px] zk-muted font-mono-num">UPI: {sync.upiId}</div>
                                )}
                                {sync.referenceId && !sync.isReplacement && (
                                  <div className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 font-mono-num">
                                    UTR / Ref: {sync.referenceId}
                                  </div>
                                )}
                                {ledger?.walletTxnId && !sync.isReplacement && (
                                  <div className="text-[10px] font-bold text-purple-700 dark:text-purple-300 font-mono-num">
                                    {isHi ? 'वॉलेट लेज़र ID' : 'Wallet Txn'}: {ledger.walletTxnId}
                                  </div>
                                )}
                                {sync.isReplacement && sync.replacementOrderRef && (
                                  <div className="text-[10px] font-bold text-sky-700 dark:text-sky-300 font-mono-num">
                                    Replacement Ref: {sync.replacementOrderRef}
                                  </div>
                                )}
                              </div>
                              <span className="px-2 py-0.5 rounded-full zk-surface-alt border zk-border text-[10px] font-bold uppercase">
                                {sync.decisionLabel}
                              </span>
                            </div>
                          )}

                          {rr.pickupCondition && (
                            <div className="text-[11px] font-semibold">
                              {isHi ? 'सामान की स्थिति: ' : 'Condition: '}
                              {rr.pickupCondition}
                            </div>
                          )}
                          {rr.adminDecisionNote && (
                            <div className="text-[11px] zk-muted">
                              {isHi ? 'निर्णय नोट: ' : 'Admin Note: '}
                              {rr.adminDecisionNote}
                            </div>
                          )}
                          {isPickupFailed && rr.pickupFailureReason && (
                            <div className="text-[11px] font-semibold text-rose-800 dark:text-rose-300">
                              {isHi ? 'पिकअप असफल कारण: ' : 'Attempt Reason: '}
                              {rr.pickupFailureReason}
                              {rr.pickupFailureNote ? ` — ${rr.pickupFailureNote}` : ''}
                            </div>
                          )}
                          {rr.pickupRiderName && (
                            <div className="text-[11px] font-semibold">
                              {isHi ? 'पिकअप राइडर: ' : 'Pickup Rider: '}
                              {rr.pickupRiderName}
                            </div>
                          )}
                          {rr.pickupCompletedAt && (
                            <div className="text-[11px] zk-muted">
                              {isHi ? 'पिकअप समय: ' : 'Picked up at: '}
                              {new Date(rr.pickupCompletedAt).toLocaleString('en-IN')}
                            </div>
                          )}
                        </div>
                      );
                    })() : order.status === 'delivered' ? (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="text-[11px] font-mono-num zk-muted">
                          {returnEligibility.eligible
                            ? isHi
                              ? `वापसी अवधि: ${returnEligibility.hoursRemaining} घंटे शेष`
                              : `Return window: ${returnEligibility.hoursRemaining}h left`
                            : isHi
                            ? 'वापसी अवधि समाप्त'
                            : 'Return window closed'}
                        </span>
                        {returnEligibility.eligible && (
                          <button
                            type="button"
                            onClick={() => {
                              playClickBeep();
                              const initialQty: Record<string, number> = {};
                              flattenOrderItems(order).forEach((it) => {
                                initialQty[`${it.sku}::${it.size}`] = it.quantity;
                              });
                              setReturnSelectedQty(initialQty);
                              setReturnKind('refund');
                              setReturnType('return');
                              setReturnRefundMethod(
                                order.paymentMethod === 'COD' ? 'upi_manual' : 'original_payment'
                              );
                              setReturnRefundUpiId(accountState.savedUpiId || '');
                              setReturnRefundAccountHolder(userProfile?.name || '');
                              setReturnProofUrl('');
                              setReturnProofUrls([]);
                              setReturnProofNote('');
                              setReturnPickupLoc(
                                order.delivery_location ?? {
                                  lat: null,
                                  lng: null,
                                  source: 'manual',
                                  pincode: order.pincode,
                                  city: order.city,
                                  addressText: order.addressLine,
                                }
                              );
                              setShowReturnMapPicker(false);
                              {order.status !== 'delivered' && order.status !== 'cancelled' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCancelReason('Changed my mind');
                                    setCancelNote('');
                                    setCancelTarget(order);
                                  }}
                                  className="px-3 py-1.5 rounded-lg text-xs font-semibold border border-rose-500/40 text-rose-200 hover:bg-rose-500/15"
                                >
                                  Cancel Order
                                </button>
                              )}
                              setReturnError(null);
                              setReturnTarget(order);
                            }}
                            className="min-h-[36px] px-3 rounded-lg zk-primary-bg text-xs font-semibold inline-flex items-center gap-1.5"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>{isHi ? 'वापसी / एक्सचेंज' : 'Return / Exchange'}</span>
                          </button>
                        )}
                      </div>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {selectedInvoiceOrder && invoiceTotals && (
          <OrderReceiptModal
            order={selectedInvoiceOrder}
            totals={invoiceTotals}
            locale={locale}
            onClose={() => setSelectedInvoiceOrder(null)}
            onShare={shareInvoice}
          />
        )}

        {ratingTarget && (
          <OrderRatingModal
            order={ratingTarget}
            locale={locale}
            existingRating={ratingsMap[ratingTarget.masterOrderId] ?? null}
            onClose={() => setRatingTarget(null)}
            onSubmitted={(record) => {
              setRatingsMap((prev) => ({ ...prev, [record.orderId]: record }));
              notify(
                isHi
                  ? 'धन्यवाद! आपकी ऑर्डर और डिलीवरी रेटिंग सेव हो गई।'
                  : 'Thank you! Your order and delivery rating has been saved.'
              );
            }}
          />
        )}

        {returnTarget && (
          <div
            className="fixed inset-0 z-50 bg-black/60 p-4 flex items-center justify-center"
            onClick={closeReturnModal}
          >
            <div
              className="zk-surface zk-text rounded-2xl border zk-border max-w-md w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-bold text-base">
                  {isHi
                    ? `3-दिन वापसी / एक्सचेंज (${returnTarget.masterOrderId})`
                    : `3-Day Return / Exchange (${returnTarget.masterOrderId})`}
                </h3>
                <button
                  type="button"
                  onClick={closeReturnModal}
                  aria-label="Close"
                  className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              {/* Return Type Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                {(
                  [
                    { key: 'refund', label: isHi ? 'रिफंड' : 'Refund' },
                    { key: 'partial_return', label: isHi ? 'आंशिक' : 'Partial' },
                    { key: 'replacement', label: isHi ? 'रिप्लेसमेंट' : 'Replacement' },
                    { key: 'exchange', label: isHi ? 'एक्सचेंज' : 'Exchange' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      playClickBeep();
                      setReturnKind(opt.key);
                      setReturnType(opt.key === 'exchange' || opt.key === 'replacement' ? 'exchange' : 'return');
                      if (opt.key === 'replacement' || opt.key === 'exchange') {
                        setReturnRefundMethod('replacement');
                      } else if (returnTarget.paymentMethod === 'COD') {
                        setReturnRefundMethod('upi_manual');
                      } else {
                        setReturnRefundMethod('original_payment');
                      }
                    }}
                    className={`min-h-[36px] px-2 rounded-lg border text-[11px] font-semibold ${
                      returnKind === opt.key ? 'zk-primary-bg border-transparent' : 'zk-border zk-surface-alt'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Order items with partial return selection & live refundable amount */}
              {(() => {
                const modalItems = flattenOrderItems(returnTarget);
                const estRefund = modalItems.reduce((sum, it) => {
                  const key = `${it.sku}::${it.size}`;
                  const qty = Math.max(0, Math.min(it.quantity, returnSelectedQty[key] ?? it.quantity));
                  return sum + (it.lineTotal / Math.max(1, it.quantity)) * qty;
                }, 0);
                return (
                  <div className="space-y-2 rounded-xl border zk-border zk-surface-alt/70 p-2.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold">
                      <span>{isHi ? 'आइटम और मात्रा चुनें' : 'Select Items & Qty'}</span>
                      {returnKind !== 'replacement' && returnKind !== 'exchange' && (
                        <span className="font-mono-num text-emerald-700 dark:text-emerald-300 font-bold">
                          {isHi ? 'अनुमानित रिफंड' : 'Est. Refund'}: ₹{Math.round(estRefund).toLocaleString('en-IN')}
                        </span>
                      )}
                    </div>
                    {modalItems.map((it) => {
                      const key = `${it.sku}::${it.size}`;
                      const curQty = Math.max(0, Math.min(it.quantity, returnSelectedQty[key] ?? it.quantity));
                      const checked = curQty > 0;
                      return (
                        <div key={`retmodal-${key}`} className="flex items-center justify-between gap-2 text-xs">
                          <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setReturnSelectedQty((prev) => ({
                                  ...prev,
                                  [key]: e.target.checked ? it.quantity : 0,
                                }));
                              }}
                              className="rounded border-slate-300"
                            />
                            <OrderItemThumbnail
                              item={it}
                              alt={it.title}
                              sizeClass="w-10 h-10"
                              roundedClass="rounded-lg"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold truncate">{it.title}</div>
                              <div className="text-[10px] zk-muted">
                                {it.colorName} · {it.size} · ₹{it.unitPrice.toLocaleString('en-IN')}
                              </div>
                            </div>
                          </label>
                          {it.quantity > 1 && checked ? (
                            <select
                              value={curQty}
                              onChange={(e) =>
                                setReturnSelectedQty((prev) => ({
                                  ...prev,
                                  [key]: Number(e.target.value),
                                }))
                              }
                              className="min-h-[30px] px-1.5 rounded-lg border zk-border zk-surface text-[11px] font-mono-num"
                            >
                              {Array.from({ length: it.quantity }, (_, i) => i + 1).map((n) => (
                                <option key={n} value={n}>
                                  Qty {n}/{it.quantity}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="text-[10px] font-mono-num zk-muted shrink-0">
                              × {checked ? curQty : 0}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })()}

              {/* COD Refund Account / Method */}
              {returnKind !== 'replacement' && returnKind !== 'exchange' && (
                <div className="space-y-2 rounded-xl border zk-border zk-surface-alt/70 p-2.5">
                  <div className="text-[11px] font-semibold">
                    {returnTarget.paymentMethod === 'COD'
                      ? isHi ? 'COD रिफंड माध्यम' : 'COD Refund Destination'
                      : isHi ? 'रिफंड माध्यम' : 'Refund Destination'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(returnTarget.paymentMethod === 'COD'
                      ? ([
                          { key: 'upi_manual', label: isHi ? 'UPI / बैंक' : 'UPI Payout' },
                          { key: 'wallet', label: isHi ? 'ज़िवकोशॉप वॉलेट' : 'ZivkoShop Wallet' },
                        ] as const)
                      : ([
                          { key: 'original_payment', label: isHi ? 'ओरिजिनल भुगतान' : 'Original Source' },
                          { key: 'wallet', label: isHi ? 'ज़िवकोशॉप वॉलेट' : 'ZivkoShop Wallet' },
                        ] as const)
                    ).map((m) => (
                      <button
                        key={m.key}
                        type="button"
                        onClick={() => setReturnRefundMethod(m.key)}
                        className={`min-h-[32px] rounded-lg border text-[11px] font-semibold ${
                          returnRefundMethod === m.key ? 'zk-primary-bg border-transparent' : 'zk-border zk-surface'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  {returnRefundMethod === 'wallet' && (
                    <div className="text-[10px] text-emerald-800 dark:text-emerald-300 font-medium">
                      {isHi
                        ? 'मंजूरी के बाद रिफंड तुरंत आपके इन-ऐप ज़िवकोशॉप वॉलेट (WLT-REF-...) में जुड़ जाएगा।'
                        : 'Once approved, the refund credits straight into your in-app ZivkoShop Wallet passbook (WLT-REF-...).'}
                    </div>
                  )}
                  {returnRefundMethod === 'upi_manual' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      <input
                        type="text"
                        value={returnRefundUpiId}
                        onChange={(e) => setReturnRefundUpiId(e.target.value)}
                        placeholder={isHi ? 'UPI ID (name@upi)' : 'UPI ID (e.g. name@upi)'}
                        className="min-h-[34px] px-2.5 rounded-lg border zk-border zk-surface text-[11px]"
                      />
                      <input
                        type="text"
                        value={returnRefundAccountHolder}
                        onChange={(e) => setReturnRefundAccountHolder(e.target.value)}
                        placeholder={isHi ? 'खाताधारक का नाम' : 'Account Holder Name'}
                        className="min-h-[34px] px-2.5 rounded-lg border zk-border zk-surface text-[11px]"
                      />
                    </div>
                  )}
                </div>
              )}

              <select
                value={returnReason}
                onChange={(e) => setReturnReason(e.target.value)}
                className="w-full min-h-[40px] px-3 rounded-lg border zk-border zk-surface-alt text-xs"
              >
                <option>Size fit mismatch</option>
                <option>Color different from photos</option>
                <option>Item arrived damaged</option>
                <option>Missing accessory or part</option>
                <option>Wrong item delivered</option>
              </select>

              <div className="space-y-2">
                <label className="block text-[11px] font-semibold zk-muted">
                  {isHi
                    ? 'रिटर्न साक्ष्य फ़ोटो (अधिकतम 4 · JPG/PNG/WebP)'
                    : 'Return Evidence Photos (up to 4 · JPG/PNG/WebP, max 2.5MB each)'}
                </label>
                <label className="min-h-[40px] px-3 rounded-lg border border-dashed zk-border zk-surface-alt text-xs font-semibold flex items-center justify-center gap-2 cursor-pointer hover:bg-black/5 dark:hover:bg-white/10">
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {returnProofUrls.length > 0
                      ? isHi
                        ? `और फ़ोटो जोड़ें (${returnProofUrls.length}/4)`
                        : `Add More Evidence Photos (${returnProofUrls.length}/4)`
                      : isHi
                      ? 'रिटर्न साक्ष्य फ़ोटो जोड़ें'
                      : 'Upload Return Evidence Photo(s)'}
                  </span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    multiple
                    disabled={returnProofUrls.length >= 4}
                    className="hidden"
                    onChange={(e) => {
                      handleReturnProofFiles(e.target.files);
                      e.target.value = '';
                    }}
                  />
                </label>
                {returnProofUrls.length > 0 && (
                  <div className="flex flex-wrap gap-2 p-2 rounded-lg zk-surface-alt border zk-border">
                    {returnProofUrls.map((url, idx) => (
                      <div key={`retprev-${idx}`} className="relative">
                        <img
                          src={url}
                          alt={`Evidence ${idx + 1}`}
                          className="w-14 h-14 rounded object-cover border zk-border"
                        />
                        <button
                          type="button"
                          onClick={() => removeReturnProofAt(idx)}
                          aria-label="Remove photo"
                          className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-rose-600 text-white flex items-center justify-center text-[10px] font-bold"
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <textarea
                  value={returnProofNote}
                  onChange={(e) => setReturnProofNote(e.target.value)}
                  rows={2}
                  maxLength={300}
                  placeholder={isHi ? 'वैकल्पिक विवरण लिखें...' : 'Optional note describing the issue...'}
                  className="w-full px-3 py-2 rounded-lg border zk-border zk-surface-alt text-xs"
                />
              </div>

              {/* Optional Return Pickup Location (GPS / Map Pin / Manual) */}
              <div className="space-y-2 rounded-xl border zk-border zk-surface-alt/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold zk-muted">
                    {isHi ? 'पिकअप लोकेशन (वैकल्पिक)' : 'Pickup Location (Optional)'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowReturnMapPicker((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border zk-border zk-surface px-2 py-0.5 text-[10px] font-semibold"
                  >
                    <MapPin className="w-3 h-3 zk-primary-text" />
                    <span>{showReturnMapPicker ? (isHi ? 'मैप छुपाएँ' : 'Hide Map Pin') : (isHi ? 'मैप पर पिन चुनें' : 'Pick Map Pin')}</span>
                  </button>
                </div>
                <input
                  type="text"
                  value={returnPickupLoc?.addressText ?? returnTarget.addressLine}
                  onChange={(e) =>
                    setReturnPickupLoc((prev) => ({
                      lat: prev?.lat ?? returnTarget.delivery_location?.lat ?? null,
                      lng: prev?.lng ?? returnTarget.delivery_location?.lng ?? null,
                      source: prev?.lat != null ? prev.source : 'manual',
                      pincode: prev?.pincode ?? returnTarget.pincode,
                      city: prev?.city ?? returnTarget.city,
                      addressText: e.target.value,
                    }))
                  }
                  placeholder={isHi ? 'मकान नं., गली, लैंडमार्क' : 'House no., street, landmark'}
                  className="w-full min-h-[34px] px-2.5 rounded-lg border zk-border zk-surface text-[11px]"
                />
                <GpsAddressSuggestions
                  accent="store"
                  locale={locale}
                  onSelect={(s) =>
                    setReturnPickupLoc({
                      lat: s.lat,
                      lng: s.lng,
                      source: 'gps',
                      pincode: s.pincode || returnPickupLoc?.pincode || returnTarget.pincode,
                      city: s.city || returnPickupLoc?.city || returnTarget.city,
                      addressText: s.addressLine || returnPickupLoc?.addressText || returnTarget.addressLine,
                    })
                  }
                  onLocationResolved={(s) =>
                    setReturnPickupLoc((prev) => ({
                      lat: s.lat,
                      lng: s.lng,
                      source: 'gps',
                      pincode: s.pincode || prev?.pincode || returnTarget.pincode,
                      city: s.city || prev?.city || returnTarget.city,
                      addressText: prev?.addressText?.trim() ? prev.addressText : s.addressLine || returnTarget.addressLine,
                    }))
                  }
                  onPermissionDenied={({ manualClick }) => {
                    if (manualClick) setShowReturnMapPicker(true);
                  }}
                />
                {showReturnMapPicker && (
                  <ServiceAreaMapPicker
                    areas={[]}
                    initialPincode={returnPickupLoc?.pincode || returnTarget.pincode}
                    initialCoords={
                      typeof returnPickupLoc?.lat === 'number' && typeof returnPickupLoc?.lng === 'number'
                        ? { lat: returnPickupLoc.lat, lng: returnPickupLoc.lng }
                        : null
                    }
                    onPinResolved={(sel) =>
                      setReturnPickupLoc((prev) => ({
                        lat: sel.lat,
                        lng: sel.lng,
                        source: 'map_pin',
                        pincode: sel.pincode || prev?.pincode || returnTarget.pincode,
                        city: sel.city || prev?.city || returnTarget.city,
                        addressText: prev?.addressText?.trim()
                          ? prev.addressText
                          : sel.suggestedAddress || returnTarget.addressLine,
                      }))
                    }
                    onConfirm={(sel) => {
                      setReturnPickupLoc((prev) => ({
                        lat: sel.lat,
                        lng: sel.lng,
                        source: 'map_pin',
                        pincode: sel.pincode || prev?.pincode || returnTarget.pincode,
                        city: sel.city || prev?.city || returnTarget.city,
                        addressText: sel.suggestedAddress || prev?.addressText || returnTarget.addressLine,
                      }));
                      setShowReturnMapPicker(false);
                    }}
                    onClose={() => setShowReturnMapPicker(false)}
                  />
                )}
                {typeof returnPickupLoc?.lat === 'number' && typeof returnPickupLoc?.lng === 'number' && (
                  <div className="text-[10px] font-mono-num text-emerald-700 dark:text-emerald-300 font-semibold">
                    {returnPickupLoc.source === 'gps' ? 'GPS' : 'Map Pin'}: {returnPickupLoc.lat.toFixed(5)},{' '}
                    {returnPickupLoc.lng.toFixed(5)}
                  </div>
                )}
              </div>

              {returnError && (
                <div role="alert" className="p-2.5 rounded-lg bg-rose-500/15 border border-rose-500/30 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {returnError}
                </div>
              )}

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  disabled={returnSubmitting}
                  onClick={closeReturnModal}
                  className="px-4 py-2 rounded-lg border zk-border text-xs font-semibold disabled:opacity-50"
                >
                  {isHi ? 'रद्द करें' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={returnSubmitting}
                  onClick={submitReturn}
                  className="px-4 py-2 rounded-lg zk-primary-bg text-xs font-semibold disabled:opacity-50"
                >
                  {returnSubmitting ? (isHi ? 'भेजा जा रहा है...' : 'Submitting...') : (isHi ? 'पुष्टि करें' : 'Confirm')}
                </button>
              </div>
            </div>
          </div>
        )}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl bg-slate-900 border border-slate-700 p-5 text-white space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Cancel Order · ऑर्डर रद्द करें</h3>
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="text-slate-400 hover:text-white text-sm"
              >
                ✕
              </button>
            </div>
            <p className="text-xs text-slate-300">
              Order #{cancelTarget.id} — रद्द करने का कारण चुनें:
            </p>
            <div className="space-y-2 text-sm">
              {[
                'Changed my mind',
                'Wrong item / size selected',
                'Delivery taking too long',
                'Found better price',
                'Other',
              ].map((reason) => (
                <label key={reason} className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    name="cancelReason"
                    value={reason}
                    checked={cancelReason === reason}
                    onChange={() => setCancelReason(reason)}
                  />
                  <span>{reason}</span>
                </label>
              ))}
            </div>
            {cancelReason === 'Other' && (
              <input
                type="text"
                value={cancelNote}
                onChange={(e) => setCancelNote(e.target.value)}
                placeholder="कारण लिखें..."
                className="w-full rounded-xl bg-slate-800 border border-slate-600 px-3 py-2 text-sm text-white"
              />
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-slate-800 text-slate-200"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={cancellingOrderId === cancelTarget.id}
                onClick={() => void handleConfirmCancelOrder()}
                className="px-4 py-2 rounded-xl text-xs font-semibold bg-rose-600 hover:bg-rose-500 text-white disabled:opacity-50"
              >
                {cancellingOrderId === cancelTarget.id ? 'Cancelling...' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    );
  }

  /* ------------------------------------------------------------------------ */
  /*  Main Sequential Profile / Account Screen (Exact 7-Block Vertical Flow)  */
  /* ------------------------------------------------------------------------ */
  return (
    <div className="max-w-2xl mx-auto px-4 pb-28 sm:pb-14 pt-3 space-y-5">
      {/* 1. Header & Avatar & Account ID & Birthday Strip */}
      <header className="space-y-4">
        <div className="flex items-center gap-3 py-1">
          <button
            type="button"
            onClick={() => {
              playClickBeep();
              onBack();
            }}
            aria-label={isHi ? 'वापस जाएँ' : 'Back'}
            className="w-9 h-9 rounded-full zk-surface border zk-border flex items-center justify-center hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <h1 className="font-display font-bold text-lg">{isHi ? 'प्रोफ़ाइल' : 'Profile'}</h1>
        </div>

        {actionNotice && (
          <div
            role={actionNoticeIsError ? 'alert' : 'status'}
            className={`fixed bottom-20 md:bottom-5 right-4 z-50 max-w-sm px-4 py-3 rounded-xl text-xs font-bold shadow-xl border ${
              actionNoticeIsError
                ? 'bg-rose-600 text-white border-rose-500'
                : 'bg-emerald-600 text-white border-emerald-500'
            }`}
          >
            {actionNotice}
          </div>
        )}

        <div className="flex flex-col items-center text-center space-y-2 pt-1">
          <div
            className="w-20 h-20 rounded-full flex items-center justify-center shadow-sm border-2 zk-surface"
            style={{ borderColor: 'var(--zk-primary)' }}
          >
            {userProfile ? (
              <span
                className="font-display font-extrabold text-2xl uppercase"
                style={{ color: 'var(--zk-primary)' }}
              >
                {userProfile.name.slice(0, 2)}
              </span>
            ) : (
              <User className="w-9 h-9 zk-muted" />
            )}
          </div>
          <div>
            <div className="font-display font-extrabold text-xl leading-tight">
              {userProfile
                ? userProfile.name
                : isHi
                ? 'आपका अकाउंट'
                : 'Your account'}
            </div>
            <div className="text-xs zk-muted mt-0.5">
              {userProfile
                ? userProfile.email
                : localVerifiedProfile
                ? isHi
                  ? 'खाता सिंक के लिए साइन इन'
                  : 'Signed in for account sync'
                : isHi
                ? 'अकाउंट सिंक करने के लिए साइन इन करें'
                : 'Sign in to sync your account'}
            </div>
          </div>
        </div>

        {/* Soft Birthday Strip */}
        <button
          type="button"
          onClick={() => openSheet('birthday')}
          className="w-full rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-left border border-amber-200/80 dark:border-amber-800/40 bg-gradient-to-r from-amber-50 via-rose-50/70 to-amber-50/80 dark:from-amber-950/35 dark:via-rose-950/25 dark:to-amber-950/35 transition-transform active:scale-[0.995]"
        >
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-full bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-800/50 flex items-center justify-center shrink-0">
              <Cake className="w-4 h-4 text-rose-500" />
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-bold text-slate-900 dark:text-amber-100 truncate">
                {meta.birthday
                  ? isHi
                    ? `जन्मदिन: ${meta.birthday}`
                    : `Birthday: ${meta.birthday}`
                  : isHi
                  ? 'अपना जन्मदिन जोड़ें'
                  : 'Add your birthday'}
              </div>
              <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300">
                {meta.birthday
                  ? isHi
                    ? 'बदलने के लिए टैप करें'
                    : 'Tap to edit details'
                  : isHi
                  ? 'विवरण दर्ज करें →'
                  : 'Enter details →'}
              </div>
            </div>
          </div>
          <ChevronRight className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
        </button>

        {/* Primary Google Sign-In & Cloud Sync Card */}
        {!userProfile ? (
          <EmailOtpBox
            locale={locale}
            syncState={googleSyncState}
            syncDetail={googleSyncDetail}
            onRetrySync={() => void runGoogleSessionSync()}
            onVerified={() => {
              const prof = loadVerifiedEmailFromStorage();
              setLocalVerifiedProfile(prof);
              void runGoogleSessionSync();
            }}
            onChangeAccount={() => {
              clearGoogleIdToken();
              setLocalVerifiedProfile(null);
              setGoogleOrders([]);
              setGoogleSyncState('idle');
              setGoogleSyncDetail('');
            }}
            onSignOut={() => {
              clearGoogleIdToken();
              setLocalVerifiedProfile(null);
              setGoogleOrders([]);
              setGoogleSyncState('idle');
              setGoogleSyncDetail('');
              onLogout();
            }}
            onNotify={notify}
          />
        ) : (
          <div className="px-3.5 py-2.5 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/50 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center justify-between gap-2 text-xs">
            <div className="min-w-0">
              <div className="font-bold text-emerald-900 dark:text-emerald-100 truncate">
                {isHi ? 'Google खाता जुड़ा है' : 'Google Account Connected'}
              </div>
              <div className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90 truncate">
                {googleSyncDetail || userProfile.email}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void runGoogleSessionSync()}
              className="px-2.5 py-1 rounded-lg bg-white/80 dark:bg-black/25 border border-emerald-300/70 dark:border-emerald-700/60 text-[11px] font-bold text-emerald-900 dark:text-emerald-200 shrink-0 hover:opacity-80"
            >
              {isHi ? 'सिंक' : 'Sync'}
            </button>
          </div>
        )}
      </header>

      {/* 2. Top 2 Quick Cards */}
      <section className="grid grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => {
            playClickBeep();
            setSubView('orders');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          className="p-3.5 rounded-2xl zk-surface border zk-border flex flex-col items-center text-center gap-1.5 hover:border-[var(--zk-primary)] transition-colors"
        >
          <span className="w-10 h-10 rounded-full zk-surface-alt flex items-center justify-center">
            <Package className="w-5 h-5 zk-primary-text" />
          </span>
          <span className="text-xs font-bold leading-tight">
            {isHi ? 'आपके ऑर्डर' : 'Your orders'}
          </span>
          <span className="text-[11px] font-mono-num zk-muted font-semibold">
            {validOrders.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => openSheet('zivko_money')}
          className="p-3.5 rounded-2xl zk-surface border zk-border flex flex-col items-center text-center gap-1.5 hover:border-[var(--zk-primary)] transition-colors"
        >
          <span className="w-10 h-10 rounded-full zk-surface-alt flex items-center justify-center">
            <Wallet className="w-5 h-5 zk-primary-text" />
          </span>
          <span className="text-xs font-bold leading-tight">
            {isHi ? 'ज़िवको मनी' : 'Zivko Money'}
          </span>
          <span className="text-[11px] zk-muted font-medium">
            {isHi
              ? `₹${(liveWallet ? liveWallet.balance : accountState.zivkoMoneyBalance).toLocaleString('en-IN')} बैलेंस`
              : `₹${(liveWallet ? liveWallet.balance : accountState.zivkoMoneyBalance).toLocaleString('en-IN')} balance`}
          </span>
        </button>
      </section>

      {/* Live In-App ZivkoShop Wallet Card (Balance, Add Money & Passbook) */}
      <ZivkoWalletCard
        locale={locale}
        authToken={authToken}
        userProfile={userProfile}
        onWalletUpdated={setLiveWallet}
        onRequireSignIn={() => {
          const otpEl = document.querySelector<HTMLElement>('[data-google-signin-card]');
          otpEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
      />

      {/* 3. Status & Appearance Stack */}
      <section className="rounded-2xl zk-surface border zk-border divide-y zk-border overflow-hidden">
        {renderSectionRow(
          Smartphone,
          isHi ? 'ऐप अपडेट उपलब्ध' : 'App update available',
          isHi ? 'नए रसीद व तेज़ चेकआउट फ़ीचर्स' : 'Faster checkout & refreshed receipts',
          () => openSheet('update'),
          <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono-num font-bold">
            v2.5.0
          </span>
        )}

        {/* Appearance row with inline LIGHT / DARK selector */}
        <div className="px-4 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-8 h-8 rounded-full zk-surface-alt border zk-border flex items-center justify-center shrink-0">
              {resolvedDark ? (
                <Moon className="w-4 h-4 zk-muted" />
              ) : (
                <Sun className="w-4 h-4 zk-muted" />
              )}
            </span>
            <div className="min-w-0">
              <div className="text-[13px] font-semibold leading-snug">
                {isHi ? 'दिखावट (थीम)' : 'Appearance'}
              </div>
              <div className="text-[11px] zk-muted">
                {resolvedDark ? (isHi ? 'डार्क मोड' : 'Dark mode') : isHi ? 'लाइट मोड' : 'Light mode'}
              </div>
            </div>
          </div>
          <div className="flex items-center p-0.5 rounded-xl zk-surface-alt border zk-border shrink-0">
            <button
              type="button"
              onClick={() => {
                playClickBeep();
                onChangeBrightness('light');
              }}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold tracking-wide transition-colors ${
                !resolvedDark ? 'zk-primary-bg' : 'zk-muted'
              }`}
            >
              LIGHT
            </button>
            <button
              type="button"
              onClick={() => {
                playClickBeep();
                onChangeBrightness('dark');
              }}
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold tracking-wide transition-colors ${
                resolvedDark ? 'zk-primary-bg' : 'zk-muted'
              }`}
            >
              DARK
            </button>
          </div>
        </div>

        {renderSectionRow(
          SlidersHorizontal,
          isHi ? 'सामग्री पसंद' : 'Content preferences',
          isHi ? 'भाषा, क्लिक ध्वनि व रुचियाँ' : 'Language, sound & interests',
          () => openSheet('content_prefs'),
          <span className="px-2 py-0.5 rounded-md bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
            NEW
          </span>
        )}

        {renderSectionRow(
          CreditCard,
          isHi ? 'भुगतान व COD जानकारी' : 'Payment & card info',
          accountState.defaultPaymentMethod === 'UPI' && accountState.savedUpiId
            ? isHi
              ? `UPI डिफ़ॉल्ट · ${accountState.savedUpiId}`
              : `UPI default · ${accountState.savedUpiId}`
            : accountState.defaultPaymentMethod === 'CARD' && accountState.cardNickname
            ? isHi
              ? `Card डिफ़ॉल्ट · ${accountState.cardNickname}`
              : `Card default · ${accountState.cardNickname}`
            : isHi
            ? `${accountState.defaultPaymentMethod} डिफ़ॉल्ट सक्रिय`
            : `${accountState.defaultPaymentMethod} set as default`,
          () => openSheet('payment_info')
        )}
      </section>

      {/* 4. "Your information" Section */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-bold uppercase tracking-wider zk-muted">
          {isHi ? 'आपकी जानकारी' : 'Your information'}
        </h2>
        <div className="rounded-2xl zk-surface border zk-border divide-y zk-border overflow-hidden">
          {renderSectionRow(
            MapPin,
            isHi ? 'एड्रेस बुक' : 'Address book',
            effectiveAddressCount > 0
              ? isHi
                ? `${effectiveAddressCount} सहेजे गए पते · ${activeZoneLabel}`
                : `${effectiveAddressCount} saved · ${activeZoneLabel}`
              : isHi
              ? `डिलीवरी क्षेत्र: ${activeZoneLabel}`
              : `Service area: ${activeZoneLabel}`,
            () => openSheet('addresses')
          )}
          {renderSectionRow(
            Bookmark,
            isHi ? 'सेव किए गए आइटम' : 'Saved & bookmarked items',
            `${recentlyViewedIds.length} ${isHi ? 'आइटम' : 'item(s)'}`,
            () => openSheet('saved_items')
          )}
          {renderSectionRow(
            Heart,
            isHi ? 'आपकी विशलिस्ट' : 'Your wishlist',
            `${wishlistIds.length} ${isHi ? 'पसंदीदा आइटम' : 'item(s)'}`,
            () => openSheet('wishlist')
          )}
          {renderSectionRow(
            FileText,
            isHi ? 'GST विवरण' : 'GST details',
            meta.gstNumber ||
              meta.businessName ||
              (latestOrder
                ? isHi
                  ? `रसीद तैयार: ${latestOrder.masterOrderId}`
                  : `Invoice ready: ${latestOrder.masterOrderId}`
                : isHi
                ? 'ऑर्डर के लिए GST इनवॉइस डाउनलोड करें'
                : 'Download GST invoices for orders'),
            () => openSheet('gst')
          )}
          {renderSectionRow(
            Gift,
            isHi ? 'ई-गिफ्ट कार्ड' : 'E-gift cards',
            accountState.claimedGiftCards.length > 0
              ? isHi
                ? `${accountState.claimedGiftCards.length} कार्ड रिडीम`
                : `${accountState.claimedGiftCards.length} redeemed`
              : isHi
              ? 'गिफ्ट कार्ड रिडीम करें'
              : 'Redeem gift card',
            () => openSheet('egift')
          )}
          {renderSectionRow(
            FileText,
            isHi ? 'दस्तावेज़ व प्रिस्क्रिप्शन' : 'Docs & prescriptions',
            accountState.docsAttachments.length > 0
              ? isHi
                ? `${accountState.docsAttachments.length} फ़ाइलें जुड़ीं`
                : `${accountState.docsAttachments.length} attachment(s)`
              : meta.docsNote.trim()
              ? meta.docsNote.trim().slice(0, 32)
              : isHi
              ? 'ऑर्डर व 72 घंटे वापसी नीति'
              : 'Order & 72h return policy',
            () => openSheet('docs')
          )}
        </div>
      </section>

      {/* 5. "Payment and coupons" Section */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-bold uppercase tracking-wider zk-muted">
          {isHi ? 'पेमेंट और कूपन' : 'Payment and coupons'}
        </h2>
        <div className="rounded-2xl zk-surface border zk-border divide-y zk-border overflow-hidden">
          {renderSectionRow(
            CreditCard,
            isHi ? 'पेमेंट सेटिंग्स' : 'Payment settings',
            isHi
              ? `${accountState.defaultPaymentMethod} डिफ़ॉल्ट · UPI, Card उपलब्ध`
              : `${accountState.defaultPaymentMethod} default · UPI, Card ready`,
            () => openSheet('payment_info')
          )}
          {renderSectionRow(
            Wallet,
            isHi ? 'ज़िवको मनी' : 'Zivko Money',
            `₹${accountState.zivkoMoneyBalance.toLocaleString('en-IN')}`,
            () => openSheet('zivko_money')
          )}
          {renderSectionRow(
            Gift,
            isHi ? 'गिफ्ट कार्ड क्लेम करें' : 'Claim gift card',
            accountState.claimedGiftCards.length > 0
              ? isHi
                ? `${accountState.claimedGiftCards.length} क्लेम किए गए`
                : `${accountState.claimedGiftCards.length} claimed · Add more`
              : isHi
              ? 'कोड तैयार (ZIVKO100+)'
              : 'Codes ready (ZIVKO100+)',
            () => openSheet('claim_gift')
          )}
          {renderSectionRow(
            BadgePercent,
            isHi ? 'आपके रिवॉर्ड्स' : 'Your collected rewards',
            isHi
              ? `${accountState.rewardHistory.length} अर्जित · 3 कूपन`
              : `${accountState.rewardHistory.length} earned · 3 coupons`,
            () => openSheet('rewards')
          )}
        </div>
      </section>

      {/* 6. Optional Community / Impact Block (Zero External Brand Names) */}
      <button
        type="button"
        onClick={() => openSheet('impact')}
        className="w-full p-4 rounded-2xl border border-emerald-200/80 dark:border-emerald-800/45 bg-gradient-to-r from-emerald-50/90 via-teal-50/60 to-emerald-50/70 dark:from-emerald-950/35 dark:via-teal-950/25 dark:to-emerald-950/35 flex items-center justify-between gap-3 text-left transition-transform active:scale-[0.995]"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-10 h-10 rounded-full bg-white dark:bg-slate-900 border border-emerald-200/80 dark:border-emerald-800/50 flex items-center justify-center shrink-0">
            <Leaf className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
          </span>
          <div className="min-w-0">
            <div className="text-[13px] font-bold text-slate-900 dark:text-emerald-100">
              {isHi ? 'कम्युनिटी केयर व इको पैकेजिंग' : 'Community Care & Eco Packaging'}
            </div>
            <div className="text-[11px] text-emerald-800 dark:text-emerald-300 truncate">
              {isHi
                ? 'रीसाइक्लेबल पार्सल और सुरक्षित परिवार शॉपिंग'
                : 'Plastic-light parcels built for everyday families'}
            </div>
          </div>
        </div>
        <ChevronRight className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0" />
      </button>

      {/* 7. "Other Information" Section & Footer */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-bold uppercase tracking-wider zk-muted">
          {isHi ? 'अन्य जानकारी' : 'Other Information'}
        </h2>
        <div className="rounded-2xl zk-surface border zk-border divide-y zk-border overflow-hidden">
          {onOpenSellerPortal &&
            renderSectionRow(
              Store,
              isHi ? 'सेलर पोर्टल खोलें' : 'Open Seller Portal',
              hasSavedSellerPortal
                ? isHi
                  ? 'अपना सेलर डैशबोर्ड जारी रखें'
                  : 'Resume your seller dashboard'
                : isHi
                ? 'उत्पाद, MRP और ऑर्डर प्रबंधित करें'
                : 'Manage products, MRP, uploads & seller orders',
              () => {
                playClickBeep();
                onOpenSellerPortal();
              }
            )}
          {renderSectionRow(
            Share2,
            isHi ? 'ऐप शेयर करें' : 'Share the app',
            undefined,
            handleShareApp
          )}
          {renderSectionRow(
            Info,
            isHi ? 'हमारे बारे में' : 'About us',
            undefined,
            () => openSheet('about')
          )}
          {renderSectionRow(
            Shield,
            isHi ? 'अकाउंट प्राइवेसी' : 'Account privacy',
            isHi ? 'डेटा और अकाउंट हटाने का अनुरोध' : 'Data & account deletion',
            () => openSheet('privacy')
          )}
          {renderSectionRow(
            Bell,
            isHi ? 'नोटिफिकेशन सेटिंग्स' : 'Notification preferences',
            isHi ? `${activeNotifCount}/3 अलर्ट चालू` : `${activeNotifCount}/3 alerts on`,
            () => openSheet('notifications')
          )}
          {renderSectionRow(
            FlaskConical,
            isHi ? 'बीटा प्रोग्राम' : 'Manage beta program',
            meta.betaEnrolled ? (isHi ? 'शामिल' : 'Enrolled') : isHi ? 'बीटा से जुड़ें' : 'Join beta',
            () => openSheet('beta')
          )}
        </div>
      </section>

      {/* Compact Profile-Only ZivkoShop AI Help Entry (lazy-loaded on click) */}
      <section className="rounded-2xl zk-surface border zk-border p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#0F4C81]/10 text-[#0F4C81] flex items-center justify-center shrink-0">
              <Headphones className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-extrabold truncate">ZivkoShop Help</div>
              <div className="text-[11px] zk-muted truncate">
                {latestOrder
                  ? `${latestOrder.masterOrderId} · ${ORDER_STATUS_LABELS[latestOrder.status]?.[locale] ?? latestOrder.status}`
                  : isHi
                  ? `सक्रिय क्षेत्र: ${activeZoneLabel} · चैट और कॉल सहायता`
                  : `Active zone: ${activeZoneLabel} · Orders, returns & COD help`}
              </div>
            </div>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              playClickBeep();
              setAiHelpMode('chat');
            }}
            className="min-h-[42px] rounded-xl bg-[#0F4C81] hover:bg-[#0B3A63] text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5"
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'चैट' : 'Chat'}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              playClickBeep();
              setAiHelpMode('call');
            }}
            className="min-h-[42px] rounded-xl border border-[#0F4C81]/30 bg-sky-50 hover:bg-sky-100 text-[#0F4C81] text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-1.5"
          >
            <Phone className="w-4 h-4 shrink-0" />
            <span>{isHi ? 'कॉल' : 'Call'}</span>
          </button>
        </div>
      </section>

      {userProfile && (
        <button
          type="button"
          onClick={() => {
            playClickBeep();
            clearVerifiedEmailStorage();
            disableGoogleAutoSelect();
            setLocalVerifiedProfile(null);
            onLogout();
          }}
          className="w-full min-h-[46px] rounded-2xl zk-surface border zk-border text-rose-600 dark:text-rose-400 text-sm font-bold flex items-center justify-center gap-2 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          <span>{isHi ? 'लॉग आउट' : 'Log out'}</span>
        </button>
      )}

      <footer className="text-center text-[11px] font-mono-num zk-muted pt-1 pb-2">
        ZivkoShop v2.5.0
      </footer>

      <ProfileSubSheets
        activeSheet={activeSheet}
        locale={locale}
        userProfile={userProfile}
        authToken={authToken}
        savedAddresses={savedAddresses}
        products={products}
        orders={validOrders}
        wishlistIds={wishlistIds}
        recentlyViewedIds={recentlyViewedIds}
        activePincode={resolvedActivePin}
        serviceablePincodes={liveServiceablePincodes}
        accountState={accountState}
        helpContext={helpContext}
        meta={meta}
        onClose={() => setActiveSheet(null)}
        onSwitchSheet={(sheet) => setActiveSheet(sheet)}
        onUpdateMeta={updateMeta}
        onUpdateAccountState={updateAccountState}
        onToggleLocale={onToggleLocale}
        onToggleWishlist={onToggleWishlist}
        onRemoveRecentItem={onRemoveRecentItem}
        onAddToCart={onAddToCart}
        onSelectProduct={onSelectProduct}
        onAddressesUpdated={onAddressesUpdated}
        onNotify={notify}
      />

      {aiHelpMode && (
        <Suspense fallback={null}>
          <LazyZivkoAiHelpModal
            initialMode={aiHelpMode}
            audience="shopper"
            userContact={userProfile?.email || userProfile?.name}
            contextSummary={helpContext}
            onClose={() => setAiHelpMode(null)}
          />
        </Suspense>
      )}
    </div>
  );
}
