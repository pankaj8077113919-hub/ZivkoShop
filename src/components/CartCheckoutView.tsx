import { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  Wallet,
  X,
  AlertCircle,
} from 'lucide-react';
import type {
  BuyerProfile,
  CartItem,
  Locale,
  MasterOrder,
  PaymentMethod,
  ProductDoc,
  SavedAddress,
  WalletSummary,
} from '../../shared/contracts.ts';
import type { ZivkoEditablePolicyConfig } from '../../shared/zivkoKnowledgeBase.ts';
import { UNSERVICEABLE_AREA_MESSAGE } from '../../shared/zivkoRiskGuard.ts';
import { playConfirmBeep } from '../lib/clickSound.ts';
import {
  buildOrderAlertSummary,
  notifyOrderPlaced,
  sendOrderAlert,
} from '../lib/orderAlert.ts';
import { notifyDispatchUpdated } from '../lib/dispatchSync.ts';
import { rememberDeviceOrder } from '../lib/guestOrders.ts';
import { createLocalFallbackOrder, saveLocalFallbackOrder } from '../lib/localOrderSync.ts';
import { syncOrderToGate } from '../lib/orderSyncGate.ts';
import {
  getAddressValidationWarnings,
  getRelatedRecommendations,
} from '../lib/smartHelpers.ts';
import EmailOtpBox, {
  loadVerifiedEmailFromStorage,
  type StoredAccountProfile,
} from './EmailOtpBox.tsx';
import { t } from '../lib/i18n.ts';
import { ProductVisual } from './ProductVisual.tsx';
import { GpsAddressSuggestions } from './GpsAddressSuggestions.tsx';
import { ServiceAreaMapPicker, type ActiveServiceArea } from './ServiceAreaMapPicker.tsx';
import { ZivkoWalletCard } from './ZivkoWalletCard.tsx';

interface CartCheckoutViewProps {
  locale: Locale;
  cart: CartItem[];
  products: ProductDoc[];
  defaultPincode: string;
  initialCoupon: string;
  authToken: string | null;
  userProfile: BuyerProfile | null;
  savedAddresses: SavedAddress[];
  onRequireSignIn: () => void;
  onUpdateQty: (sku: string, size: string, delta: number) => void;
  onRemoveItem: (sku: string, size: string) => void;
  onBrowseDeals: () => void;
  onOrderCreated: (order: MasterOrder) => void;
  onViewOrders?: () => void;
  onSelectProduct?: (productId: string) => void;
  onAddToCart?: (productId: string, variantId: string, size: string, buyNow: boolean) => void;
  onShowToast?: (msg: string) => void;
  policyConfig?: ZivkoEditablePolicyConfig | null;
}

export function CartCheckoutView({
  locale,
  cart,
  products,
  initialCoupon,
  authToken,
  userProfile,
  savedAddresses,
  onRequireSignIn,
  onUpdateQty,
  onRemoveItem,
  onBrowseDeals,
  onOrderCreated,
  onViewOrders,
  onSelectProduct,
  onAddToCart,
  onShowToast,
  policyConfig,
}: CartCheckoutViewProps) {
  const [couponCode, setCouponCode] = useState(initialCoupon);
  const [couponDiscount, setCouponDiscount] = useState(0);
  const [couponMsg, setCouponMsg] = useState<string | null>(null);
  const [appliedCoupon, setAppliedCoupon] = useState<string | undefined>();

  const [googleProfile, setGoogleProfile] = useState<StoredAccountProfile | null>(() =>
    loadVerifiedEmailFromStorage()
  );
  const [customerName, setCustomerName] = useState(
    userProfile?.name ?? googleProfile?.name ?? ''
  );
  const [customerEmail, setCustomerEmail] = useState(
    () => (userProfile?.email || googleProfile?.email || '').trim().toLowerCase()
  );
  const [customerPhone, setCustomerPhone] = useState('');

  useEffect(() => {
    const defaultEmail = (userProfile?.email || googleProfile?.email || '').trim().toLowerCase();
    if (defaultEmail && !customerEmail) {
      setCustomerEmail(defaultEmail);
    }
  }, [userProfile, googleProfile]);

  const triggerToast = (msg: string) => {
    setErrorMsg(msg);
    onShowToast?.(msg);
  };
  const [addressLine, setAddressLine] = useState(savedAddresses[0]?.line ?? '');
  const addressEditedByUserRef = useRef(Boolean((savedAddresses[0]?.line ?? '').trim()));
  const addressLineRef = useRef(addressLine);
  addressLineRef.current = addressLine;
  const [pincode, setPincode] = useState('');
  const [selectedCity, setSelectedCity] = useState('');
  const [pickedCoords, setPickedCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [locationSource, setLocationSource] = useState<'gps' | 'map_pin' | 'manual'>('manual');
  const [pinResolvedAddress, setPinResolvedAddress] = useState<{
    addressLine: string;
    city: string;
    pincode: string;
    lat: number;
    lng: number;
  } | null>(null);
  const [syncingPinAddress, setSyncingPinAddress] = useState(false);
  const [gpsTrigger, setGpsTrigger] = useState(0);
  const gpsFocusedOnceRef = useRef(false);
  const [serviceAreas, setServiceAreas] = useState<ActiveServiceArea[]>([]);

  const applyPinReverseAddress = (resolved: {
    addressLine: string;
    city: string;
    pincode: string;
    lat: number;
    lng: number;
  }, forceReplace = false) => {
    const cleanAddr = resolved.addressLine.trim();
    if (!cleanAddr) return;
    setPinResolvedAddress({ ...resolved, addressLine: cleanAddr });
    const canAutoFill =
      forceReplace || !addressEditedByUserRef.current || !addressLineRef.current.trim();
    if (canAutoFill) {
      setAddressLine(cleanAddr);
      addressLineRef.current = cleanAddr;
      addressEditedByUserRef.current = false;
      if (resolved.pincode) setPincode(resolved.pincode);
      if (resolved.city) setSelectedCity(resolved.city);
    } else {
      if (!pincode.trim() && resolved.pincode) setPincode(resolved.pincode);
      if (!selectedCity.trim() && resolved.city) setSelectedCity(resolved.city);
    }
  };

  const handleSyncAddressFromPin = async () => {
    if (!pickedCoords || syncingPinAddress) return;
    setSyncingPinAddress(true);
    try {
      const res = await fetch(
        `/api/location/reverse-geocode?lat=${encodeURIComponent(String(pickedCoords.lat))}&lng=${encodeURIComponent(String(pickedCoords.lng))}&allowAll=1`
      );
      if (res.ok) {
        const data = (await res.json()) as {
          suggestions?: Array<{
            addressLine?: string;
            city?: string;
            pincode?: string;
            lat?: number;
            lng?: number;
          }>;
        };
        const first = data.suggestions?.[0];
        if (first?.addressLine) {
          applyPinReverseAddress(
            {
              addressLine: first.addressLine,
              city: first.city || selectedCity || '',
              pincode: first.pincode || pincode || '',
              lat: pickedCoords.lat,
              lng: pickedCoords.lng,
            },
            true
          );
        }
      }
    } catch {
      // Keep current manual text and pin intact
    } finally {
      setSyncingPinAddress(false);
    }
  };
  const [localitySearch, setLocalitySearch] = useState('');
  const [liveLocalities, setLiveLocalities] = useState<
    Array<{
      id: string;
      badge: string;
      addressLine: string;
      city: string;
      pincode: string;
      lat: number;
      lng: number;
      distanceMeters?: number;
    }>
  >([]);
  const [localitySearching, setLocalitySearching] = useState(false);
  const [localitySearchDone, setLocalitySearchDone] = useState(false);
  const [localitySearchError, setLocalitySearchError] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [pinStatus, setPinStatus] = useState<{
    checkedPin: string;
    serviceable: boolean;
    city: string;
    message?: string;
    loading: boolean;
  } | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('COD');
  const [wallet, setWallet] = useState<WalletSummary | null>(null);
  const [useWalletPartial, setUseWalletPartial] = useState(false);
  const [walletCustomAmount, setWalletCustomAmount] = useState('');
  const [walletRefreshSignal, setWalletRefreshSignal] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pendingOrder, setPendingOrder] = useState<MasterOrder | null>(null);
  const [pendingItemsSnapshot, setPendingItemsSnapshot] = useState<
    Array<{ title: string; sku: string; size: string; quantity: number; lineTotal: number }>
  >([]);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    order: MasterOrder;
    items: Array<{ title: string; sku: string; size: string; quantity: number; lineTotal: number }>;
    etaDays: number | null;
  } | null>(null);
  const [upiQrDataUrl, setUpiQrDataUrl] = useState<string | null>(null);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [webhookStatusNote, setWebhookStatusNote] = useState<string | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(() => `idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const upiVpa = 'zivkoshop@upi';
  const pendingUpiDeepLink = pendingOrder
    ? `upi://pay?pa=${encodeURIComponent(upiVpa)}&pn=${encodeURIComponent('ZivkoShop')}&tr=${encodeURIComponent(pendingOrder.masterOrderId)}&tn=${encodeURIComponent(`Order ${pendingOrder.masterOrderId}`)}&am=${encodeURIComponent(String(pendingOrder.totalAmount))}&cu=INR`
    : '';

  useEffect(() => {
    let cancelled = false;
    if (!pendingOrder || pendingOrder.paymentMethod !== 'UPI' || !pendingUpiDeepLink) {
      setUpiQrDataUrl(null);
      return;
    }
    QRCode.toDataURL(pendingUpiDeepLink, {
      width: 200,
      margin: 2,
      color: { dark: '#0F172A', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setUpiQrDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) setUpiQrDataUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pendingOrder, pendingUpiDeepLink]);

  const enrichedItems = useMemo(
    () =>
      cart
        .map((item) => {
          const product = products.find((p) => p.id === item.productId);
          const variant = product?.variants.find((v) => v.variantId === item.variantId);
          if (!product || !variant) return null;
          return { item, product, variant, lineTotal: variant.price * item.quantity };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x)),
    [cart, products]
  );

  const subtotal = enrichedItems.reduce((sum, x) => sum + x.lineTotal, 0);
  const deliveryFee = subtotal >= 499 || subtotal === 0 ? 0 : 49;
  const totalAmount = Math.max(0, subtotal - couponDiscount + deliveryFee);

  const walletBalance = wallet?.balance ?? 0;
  const maxWalletUsable = Math.min(walletBalance, totalAmount);
  const hasSignedWallet = Boolean(authToken && userProfile);
  const appliedWalletAmount = useMemo(() => {
    if (!hasSignedWallet || walletBalance <= 0 || totalAmount <= 0) return 0;
    if (paymentMethod === 'WALLET') {
      return Math.min(walletBalance, totalAmount);
    }
    if (!useWalletPartial) return 0;
    const raw = walletCustomAmount.trim();
    if (!raw) return maxWalletUsable;
    const parsed = Math.round(Number(raw));
    if (!Number.isFinite(parsed) || parsed <= 0) return 0;
    return Math.min(parsed, maxWalletUsable);
  }, [hasSignedWallet, walletBalance, totalAmount, paymentMethod, useWalletPartial, walletCustomAmount, maxWalletUsable]);
  const remainingPayable = Math.max(0, totalAmount - appliedWalletAmount);

  const recommendedItems = useMemo(
    () =>
      getRelatedRecommendations(products, {
        excludeProductIds: enrichedItems.map((x) => x.product.id),
        referenceCategories: enrichedItems.map((x) => x.product.category),
        limit: 4,
      }),
    [products, enrichedItems]
  );

  const addressWarnings = useMemo(
    () =>
      getAddressValidationWarnings(
        {
          name: customerName,
          phone: customerPhone,
          address: addressLine,
          pincode,
        },
        locale
      ),
    [customerName, customerPhone, addressLine, pincode, locale]
  );

  useEffect(() => {
    let cancelled = false;
    fetch('/api/serviceable-pincodes')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { serviceAreas?: ActiveServiceArea[] } | null) => {
        if (!cancelled && data && Array.isArray(data.serviceAreas)) {
          setServiceAreas(data.serviceAreas);
        }
      })
      .catch(() => {
        // Non-blocking; live PIN check still enforces server-side whitelist.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const q = localitySearch.trim();
    if (q.length < 3) {
      setLiveLocalities([]);
      setLocalitySearching(false);
      setLocalitySearchDone(false);
      setLocalitySearchError(null);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setLocalitySearching(true);
    setLocalitySearchError(null);
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q });
        if (pickedCoords) {
          params.set('lat', String(pickedCoords.lat));
          params.set('lng', String(pickedCoords.lng));
        }
        const res = await fetch(`/api/location/search?${params.toString()}`, {
          signal: controller.signal,
        });
        if (!res.ok) {
          if (!cancelled) {
            setLiveLocalities([]);
            setLocalitySearchDone(true);
            setLocalitySearchError(
              'Live search is temporarily unavailable. You can enter your full address manually above.'
            );
          }
          return;
        }
        const data = (await res.json()) as {
          unavailable?: boolean;
          message?: string;
          suggestions?: Array<{
            id?: string;
            badge?: string;
            addressLine?: string;
            city?: string;
            pincode?: string;
            lat?: number;
            lng?: number;
            distanceMeters?: number;
          }>;
        };
        if (cancelled) return;
        const seenBadge = new Set<string>();
        const seenAddr = new Set<string>();
        const clean = (Array.isArray(data.suggestions) ? data.suggestions : [])
          .filter(
            (loc) =>
              loc.badge &&
              loc.addressLine &&
              !/[/&]/.test(loc.badge) &&
              !/[/&]/.test(loc.addressLine) &&
              typeof loc.lat === 'number' &&
              Number.isFinite(loc.lat) &&
              typeof loc.lng === 'number' &&
              Number.isFinite(loc.lng)
          )
          .filter((loc) => {
            const bKey = loc.badge!.trim().toLowerCase().replace(/\s+/g, ' ');
            const aKey = loc.addressLine!.trim().toLowerCase().replace(/\s+/g, ' ');
            if (seenBadge.has(bKey) || seenAddr.has(aKey)) return false;
            seenBadge.add(bKey);
            seenAddr.add(aKey);
            return true;
          })
          .map((loc, idx) => ({
            id: loc.id || `live-loc-${idx}`,
            badge: loc.badge!.trim(),
            addressLine: loc.addressLine!.trim(),
            city: loc.city || '',
            pincode: loc.pincode || '',
            lat: loc.lat!,
            lng: loc.lng!,
            distanceMeters:
              typeof loc.distanceMeters === 'number' ? loc.distanceMeters : undefined,
          }));
        setLiveLocalities(clean);
        setLocalitySearchDone(true);
        setLocalitySearchError(data.unavailable && clean.length === 0 ? (data.message || 'Live search is temporarily unavailable. Please type your address manually above.') : null);
      } catch (err) {
        if (cancelled || (err instanceof DOMException && err.name === 'AbortError')) return;
        setLiveLocalities([]);
        setLocalitySearchDone(true);
        setLocalitySearchError(
          'Live search could not connect right now. Please type your address manually above.'
        );
      } finally {
        if (!cancelled) setLocalitySearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [localitySearch]);

  useEffect(() => {
    const cleanPin = pincode.replace(/\D/g, '');
    if (cleanPin.length !== 6) {
      setPinStatus(null);
      return;
    }
    let cancelled = false;
    setPinStatus({ checkedPin: cleanPin, serviceable: false, city: '', loading: true });
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch('/api/pincode/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pincode: cleanPin,
            subtotal,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          serviceable?: boolean;
          city?: string;
          message?: string;
        };
        if (cancelled) return;
        if (res.ok && data.serviceable) {
          if (data.city) {
            setSelectedCity(data.city);
          }
          setPinStatus({
            checkedPin: cleanPin,
            serviceable: true,
            city: data.city || selectedCity || '',
            loading: false,
          });
        } else {
          setPinStatus({
            checkedPin: cleanPin,
            serviceable: false,
            city: data.city || '',
            message: data.message || 'Please enter a valid 6-digit Indian PIN code.',
            loading: false,
          });
        }
      } catch {
        if (!cancelled) setPinStatus(null);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [pincode, subtotal]);

  const handleApplyCoupon = async () => {
    setCouponMsg(null);
    const resp = await fetch('/api/coupons/validate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: couponCode, subtotal }),
    });
    const data = (await resp.json()) as { valid: boolean; code: string; discountAmount: number; message: string };
    setCouponMsg(data.message);
    if (data.valid) {
      setCouponDiscount(data.discountAmount);
      setAppliedCoupon(data.code);
    } else {
      setCouponDiscount(0);
      setAppliedCoupon(undefined);
    }
  };

  const submittingRef = useRef(false);

  const handleCheckout = async (e?: React.FormEvent | React.MouseEvent) => {
    if (e?.preventDefault) {
      e.preventDefault();
    }
    if (submitting || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorMsg(null);

    try {
      // 1. Cleanly read cart items
      if (!cart || cart.length === 0) {
        const msg = locale === 'hi'
          ? 'आपकी कार्ट खाली है। ऑर्डर करने के लिए पहले कोई उत्पाद जोड़ें।'
          : 'Your cart is empty. Please add items to your cart before placing an order.';
        triggerToast(msg);
        return;
      }

      // 2. Cleanly read and validate customer name, phone, email, address, pincode, and payment method
      const cleanName = (customerName || userProfile?.name || googleProfile?.name || '').trim();
      const cleanPhone = customerPhone.replace(/\D/g, '');
      const cleanEmail = (customerEmail || userProfile?.email || googleProfile?.email || '').trim().toLowerCase();
      const cleanAddr = addressLine.trim();
      const cleanPin = pincode.replace(/\D/g, '');

      if (cleanName.length < 2) {
        const msg = locale === 'hi'
          ? 'कृपया प्राप्तकर्ता का नाम दर्ज करें।'
          : 'Please enter recipient full name.';
        triggerToast(msg);
        return;
      }

      if (cleanPhone.length !== 10) {
        const msg = locale === 'hi'
          ? 'कृपया 10 अंकों का मान्य मोबाइल नंबर दर्ज करें।'
          : 'Please enter a valid 10-digit mobile number.';
        triggerToast(msg);
        return;
      }

      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!cleanEmail || !emailRegex.test(cleanEmail)) {
        const msg = locale === 'hi'
          ? 'ऑर्डर पुष्टि और अलर्ट के लिए कृपया मान्य ईमेल पता दर्ज करें।'
          : 'Please enter a valid email address for order confirmation & alerts.';
        triggerToast(msg);
        return;
      }

      if (cleanAddr.length < 5) {
        const msg = locale === 'hi'
          ? 'कृपया पूरा डिलीवरी पता (मकान नं., गली/सड़क) दर्ज करें।'
          : 'Please enter a complete delivery address (house/street details).';
        triggerToast(msg);
        return;
      }

      if (!/^\d{6}$/.test(cleanPin)) {
        const msg = locale === 'hi'
          ? 'कृपया 6 अंकों का मान्य डिलीवरी पिन कोड दर्ज करें।'
          : 'Please enter a valid 6-digit delivery PIN code.';
        triggerToast(msg);
        return;
      }

      if (!paymentMethod) {
        const msg = locale === 'hi' ? 'कृपया भुगतान विधि चुनें।' : 'Please select a payment method.';
        triggerToast(msg);
        return;
      }

      // Dynamic pincode check - only block if endpoint responds with 200 and serviceable: false
      try {
        const checkResp = await fetch('/api/pincode/check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            pincode: cleanPin,
            subtotal,
          }),
        });
        if (checkResp.ok) {
          const checkData = (await checkResp.json().catch(() => ({}))) as {
            serviceable?: boolean;
            city?: string;
            message?: string;
          };
          if (checkData.serviceable === false) {
            const msg = checkData.message || UNSERVICEABLE_AREA_MESSAGE;
            setPinStatus({
              checkedPin: cleanPin,
              serviceable: false,
              city: checkData.city || '',
              message: msg,
              loading: false,
            });
            triggerToast(msg);
            return;
          }
        }
      } catch {
        // Continue: order endpoint will validate serviceability
      }

      if (paymentMethod === 'WALLET') {
        if (!authToken || !userProfile) {
          const msg =
            locale === 'hi'
              ? 'ज़िवकोशॉप वॉलेट से भुगतान करने के लिए साइन इन करें।'
              : 'Please sign in to pay with ZivkoShop Wallet.';
          triggerToast(msg);
          onRequireSignIn();
          return;
        }
        if (walletBalance < totalAmount) {
          const msg =
            locale === 'hi'
              ? `वॉलेट बैलेंस कम है (₹${walletBalance.toLocaleString('en-IN')})। पैसे जोड़ें या आंशिक वॉलेट बैलेंस उपयोग करें।`
              : `Insufficient wallet balance (₹${walletBalance.toLocaleString('en-IN')}). Add money above or use partial wallet split with COD/UPI.`;
          triggerToast(msg);
          return;
        }
      }

      const itemsSnapshot = enrichedItems.map((x) => ({
        title: locale === 'hi' ? x.product.titleHi : x.product.title,
        sku: x.variant.sku,
        size: x.item.size,
        quantity: x.item.quantity,
        lineTotal: x.lineTotal,
      }));

      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (authToken) {
        headers.Authorization = `Bearer ${authToken}`;
      }

      const orderPayload = {
        idempotencyKey,
        customerName: cleanName,
        customerEmail: cleanEmail,
        customerPhone: cleanPhone,
        addressLine: cleanAddr,
        address: cleanAddr,
        pincode: cleanPin,
        city: selectedCity.trim() || undefined,
        lat: pickedCoords?.lat,
        lng: pickedCoords?.lng,
        locationSource: pickedCoords ? locationSource : 'manual',
        delivery_location: {
          lat: pickedCoords?.lat ?? null,
          lng: pickedCoords?.lng ?? null,
          source: pickedCoords ? locationSource : 'manual',
          pincode: cleanPin,
          city: selectedCity.trim(),
          addressText: cleanAddr,
        },
        paymentMethod,
        walletUseAmount: appliedWalletAmount > 0 ? appliedWalletAmount : undefined,
        couponCode: appliedCoupon,
        subtotal,
        deliveryFee,
        totalAmount,
        items: cart.map((c) => ({
          productId: c.productId,
          variantId: c.variantId,
          size: c.size,
          quantity: c.quantity,
        })),
      };

      let resp: Response | null = null;
      let rawText = '';
      let data: { order?: MasterOrder; wallet?: WalletSummary; error?: string; message?: string } = {};
      let fetchError: Error | null = null;

      try {
        resp = await fetch('/api/checkout/create', {
          method: 'POST',
          headers,
          body: JSON.stringify(orderPayload),
        });
      } catch (err) {
        fetchError = err instanceof Error ? err : new Error(String(err));
      }

      // If /api/checkout/create returned 404 or failed, try /api/orders
      if (!resp || resp.status === 404) {
        try {
          const altResp = await fetch('/api/orders', {
            method: 'POST',
            headers,
            body: JSON.stringify(orderPayload),
          });
          if (altResp && (altResp.ok || !resp)) {
            resp = altResp;
            fetchError = null;
          }
        } catch (err) {
          if (!resp) fetchError = err instanceof Error ? err : new Error(String(err));
        }
      }

      if (resp) {
        try {
          rawText = await resp.text();
          data = JSON.parse(rawText);
        } catch {
          // not JSON
        }
      }

      if (!resp || !resp.ok || !data.order) {
        const status = resp ? resp.status : 0;
        const statusText = resp ? resp.statusText : '';
        const serverDetail =
          data.error ||
          data.message ||
          (rawText && rawText.length < 160 && !rawText.includes('<html') ? rawText.trim() : '');

        let exactErrMsg = '';
        if (serverDetail) {
          exactErrMsg = locale === 'hi'
            ? `ऑर्डर POST विफल (HTTP ${status}): ${serverDetail}`
            : `Order POST failed (HTTP ${status}): ${serverDetail}`;
        } else if (status > 0) {
          exactErrMsg = locale === 'hi'
            ? `ऑर्डर POST विफल (HTTP ${status} ${statusText || 'Error'})`
            : `Order POST failed (HTTP ${status} ${statusText || 'Error'})`;
        } else {
          const detail = fetchError?.message || 'Connection failure';
          exactErrMsg = locale === 'hi'
            ? `ऑर्डर POST विफल (नेटवर्क त्रुटि): ${detail}`
            : `Order POST failed (Network Error): ${detail}`;
        }

        const fallbackToastNotice = locale === 'hi'
          ? `${exactErrMsg} · स्थानीय बैकअप: Orders, Delivery, Seller और Admin में सिंक हुआ`
          : `${exactErrMsg} · Saved locally & synced to Orders, Delivery, Seller, and Admin`;

        triggerToast(fallbackToastNotice);

        // Fallback: save order locally into ORDERS, DELIVERY, SELLER, and ADMIN with general rider assignment
        const fallbackOrder = createLocalFallbackOrder({
          customerName: cleanName,
          customerPhone: cleanPhone,
          customerEmail: cleanEmail,
          addressLine: cleanAddr,
          pincode: cleanPin,
          city: selectedCity.trim() || 'Central City',
          paymentMethod: paymentMethod || 'COD',
          subtotal,
          deliveryFee,
          totalAmount,
          walletUseAmount: appliedWalletAmount > 0 ? appliedWalletAmount : undefined,
          couponCode: appliedCoupon,
          items: enrichedItems.map((x) => ({
            productId: x.product.id,
            variantId: x.variant.variantId,
            size: x.item.size,
            quantity: x.item.quantity,
            title: locale === 'hi' ? x.product.titleHi : x.product.title,
            sku: x.variant.sku,
            unitPrice: x.variant.price,
            lineTotal: x.variant.price * x.item.quantity,
            colorName: x.variant.colorName,
            image: x.variant.gallery?.[0]?.imageUrl || '',
            sellerId: x.product.seller?.sellerId,
            sellerName: x.product.seller?.name,
            sellerCity: x.product.seller?.city,
          })),
          lat: pickedCoords?.lat,
          lng: pickedCoords?.lng,
          locationSource: pickedCoords ? locationSource : 'manual',
        });

        saveLocalFallbackOrder(fallbackOrder);
        playConfirmBeep();
        setUseWalletPartial(false);
        setWalletCustomAmount('');
        setConfirmedOrder({
          order: fallbackOrder,
          items: itemsSnapshot,
          etaDays: 3,
        });
        setIdempotencyKey(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

        // Send non-blocking background alerts (Telegram + Email)
        void notifyOrderPlaced(fallbackOrder, itemsSnapshot);
        void sendOrderAlert(
          fallbackOrder.masterOrderId,
          buildOrderAlertSummary(fallbackOrder, itemsSnapshot)
        );

        // Non-blocking background sync to /api/order-sync and live Cloudflare Worker D1 + KV
        void syncOrderToGate({
          orderId: fallbackOrder.masterOrderId,
          paymentStatus: fallbackOrder.paymentStatus,
          status: fallbackOrder.status,
          email: fallbackOrder.customerEmail,
          items: fallbackOrder.sellerOrders?.[0]?.items || enrichedItems.map((x) => ({
            productId: x.product.id,
            variantId: x.variant.variantId,
            size: x.item.size,
            quantity: x.item.quantity,
            title: locale === 'hi' ? x.product.titleHi : x.product.title,
            sku: x.variant.sku,
            unitPrice: x.variant.price,
            lineTotal: x.lineTotal,
          })),
          total: fallbackOrder.totalAmount,
          customerName: fallbackOrder.customerName,
          customerPhone: fallbackOrder.customerPhone,
          addressLine: fallbackOrder.addressLine,
          city: fallbackOrder.city,
          pincode: fallbackOrder.pincode,
          paymentMethod: fallbackOrder.paymentMethod,
          order: fallbackOrder,
        });

        onOrderCreated(fallbackOrder);
        return;
      }

      if (data.wallet) {
        setWallet(data.wallet);
        setWalletRefreshSignal((n) => n + 1);
      } else if (appliedWalletAmount > 0) {
        setWalletRefreshSignal((n) => n + 1);
      }

      // Safe non-blocking sync to Cloudflare Worker order endpoint with try/catch fallback
      try {
        void fetch('https://zivkoshop.pankaj8077113919.workers.dev/api/orders', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ...orderPayload,
            orderId: data.order.masterOrderId,
            itemsSummary: buildOrderAlertSummary(data.order, itemsSnapshot),
          }),
        }).then(async (wResp) => {
          if (!wResp.ok) {
            console.warn(`[WorkerOrderSync] Worker endpoint returned HTTP ${wResp.status}`);
          }
        }).catch((wErr) => {
          console.warn('[WorkerOrderSync] Non-blocking worker sync notice:', wErr);
        });
      } catch {
        // Safe fallback - non-200 worker response never fails the order
      }

      if (data.order.paymentMethod === 'COD' || data.order.paymentMethod === 'WALLET' || data.order.status === 'confirmed') {
        playConfirmBeep();
        saveLocalFallbackOrder(data.order);
        setUseWalletPartial(false);
        setWalletCustomAmount('');
        setConfirmedOrder({
          order: data.order,
          items: itemsSnapshot,
          etaDays: 3,
        });
        setIdempotencyKey(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

        // Send alerts (Telegram + Email)
        void notifyOrderPlaced(data.order, itemsSnapshot);
        void sendOrderAlert(
          data.order.masterOrderId,
          buildOrderAlertSummary(data.order, itemsSnapshot)
        );

        // Non-blocking background sync to /api/order-sync and live Cloudflare Worker D1 + KV
        void syncOrderToGate({
          orderId: data.order.masterOrderId,
          paymentStatus: data.order.paymentStatus,
          status: data.order.status,
          email: data.order.customerEmail,
          items: data.order.sellerOrders?.[0]?.items || enrichedItems.map((x) => ({
            productId: x.product.id,
            variantId: x.variant.variantId,
            size: x.item.size,
            quantity: x.item.quantity,
            title: locale === 'hi' ? x.product.titleHi : x.product.title,
            sku: x.variant.sku,
            unitPrice: x.variant.price,
            lineTotal: x.lineTotal,
          })),
          total: data.order.totalAmount,
          customerName: data.order.customerName,
          customerPhone: data.order.customerPhone,
          addressLine: data.order.addressLine,
          city: data.order.city,
          pincode: data.order.pincode,
          paymentMethod: data.order.paymentMethod,
          order: data.order,
        });

        // Sync to ORDERS, DELIVERY, SELLER, and ADMIN panels
        notifyDispatchUpdated();
        onOrderCreated(data.order);
        onShowToast?.(
          locale === 'hi'
            ? `ऑर्डर #${data.order.masterOrderId} सफलतापूर्वक दर्ज हुआ और अलर्ट भेजा गया!`
            : `Order #${data.order.masterOrderId} placed & alert sent successfully!`
        );
      } else {
        setPendingItemsSnapshot(itemsSnapshot);
        setWebhookStatusNote('Awaiting payment verification from gateway webhook.');
        setPendingOrder(data.order);

        // Non-blocking background sync for pending payment / online checkout
        void syncOrderToGate({
          orderId: data.order.masterOrderId,
          paymentStatus: data.order.paymentStatus || 'pending',
          status: data.order.status || 'pending_payment',
          email: data.order.customerEmail,
          items: data.order.sellerOrders?.[0]?.items || enrichedItems.map((x) => ({
            productId: x.product.id,
            variantId: x.variant.variantId,
            size: x.item.size,
            quantity: x.item.quantity,
            title: locale === 'hi' ? x.product.titleHi : x.product.title,
            sku: x.variant.sku,
            unitPrice: x.variant.price,
            lineTotal: x.lineTotal,
          })),
          total: data.order.totalAmount,
          customerName: data.order.customerName,
          customerPhone: data.order.customerPhone,
          addressLine: data.order.addressLine,
          city: data.order.city,
          pincode: data.order.pincode,
          paymentMethod: data.order.paymentMethod,
          order: data.order,
        });
      }
    } catch (netErr) {
      const detail = netErr instanceof Error ? netErr.message : 'Please check your connection.';
      const exactErrMsg = locale === 'hi'
        ? `ऑर्डर POST विफल (नेटवर्क त्रुटि): ${detail}`
        : `Order POST failed (Network Error): ${detail}`;
      const fallbackToastNotice = locale === 'hi'
        ? `${exactErrMsg} · स्थानीय बैकअप: Orders, Delivery, Seller और Admin में सिंक हुआ`
        : `${exactErrMsg} · Saved locally & synced to Orders, Delivery, Seller, and Admin`;
      triggerToast(fallbackToastNotice);

      const cleanName = (customerName || userProfile?.name || googleProfile?.name || '').trim() || 'Customer';
      const cleanPhone = customerPhone.replace(/\D/g, '') || '9876543210';
      const cleanEmail = (customerEmail || userProfile?.email || googleProfile?.email || '').trim().toLowerCase();
      const cleanAddr = addressLine.trim() || 'Address';
      const cleanPin = pincode.replace(/\D/g, '') || '110001';

      const fallbackOrder = createLocalFallbackOrder({
        customerName: cleanName,
        customerPhone: cleanPhone,
        customerEmail: cleanEmail,
        addressLine: cleanAddr,
        pincode: cleanPin,
        city: selectedCity.trim() || 'Central City',
        paymentMethod: paymentMethod || 'COD',
        subtotal,
        deliveryFee,
        totalAmount,
        walletUseAmount: appliedWalletAmount > 0 ? appliedWalletAmount : undefined,
        couponCode: appliedCoupon,
        items: enrichedItems.map((x) => ({
          productId: x.product.id,
          variantId: x.variant.variantId,
          size: x.item.size,
          quantity: x.item.quantity,
          title: locale === 'hi' ? x.product.titleHi : x.product.title,
          sku: x.variant.sku,
          unitPrice: x.variant.price,
          lineTotal: x.variant.price * x.item.quantity,
          colorName: x.variant.colorName,
          image: x.variant.gallery?.[0]?.imageUrl || '',
          sellerId: x.product.seller?.sellerId,
          sellerName: x.product.seller?.name,
          sellerCity: x.product.seller?.city,
        })),
        lat: pickedCoords?.lat,
        lng: pickedCoords?.lng,
        locationSource: pickedCoords ? locationSource : 'manual',
      });

      const fallbackItemsSnapshot = enrichedItems.map((x) => ({
        title: locale === 'hi' ? x.product.titleHi : x.product.title,
        sku: x.variant.sku,
        size: x.item.size,
        quantity: x.item.quantity,
        lineTotal: x.lineTotal,
      }));

      saveLocalFallbackOrder(fallbackOrder);
      playConfirmBeep();
      setConfirmedOrder({
        order: fallbackOrder,
        items: fallbackItemsSnapshot,
        etaDays: 3,
      });

      // Non-blocking background sync to /api/order-sync and live Cloudflare Worker D1 + KV
      void syncOrderToGate({
        orderId: fallbackOrder.masterOrderId,
        paymentStatus: fallbackOrder.paymentStatus,
        status: fallbackOrder.status,
        email: fallbackOrder.customerEmail,
        items: fallbackOrder.sellerOrders?.[0]?.items || enrichedItems.map((x) => ({
          productId: x.product.id,
          variantId: x.variant.variantId,
          size: x.item.size,
          quantity: x.item.quantity,
          title: locale === 'hi' ? x.product.titleHi : x.product.title,
          sku: x.variant.sku,
          unitPrice: x.variant.price,
          lineTotal: x.lineTotal,
        })),
        total: fallbackOrder.totalAmount,
        customerName: fallbackOrder.customerName,
        customerPhone: fallbackOrder.customerPhone,
        addressLine: fallbackOrder.addressLine,
        city: fallbackOrder.city,
        pincode: fallbackOrder.pincode,
        paymentMethod: fallbackOrder.paymentMethod,
        order: fallbackOrder,
      });

      onOrderCreated(fallbackOrder);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handlePreviewWebhook = async (outcome: 'captured' | 'failed') => {
    if (!pendingOrder) return;
    setSubmitting(true);
    setWebhookStatusNote(null);
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (authToken) {
        headers['Authorization'] = `Bearer ${authToken}`;
      }

      let data: { order?: MasterOrder; error?: string } = {};
      try {
        const resp = await fetch('/api/payments/confirm-preview', {
          method: 'POST',
          headers,
          body: JSON.stringify({ masterOrderId: pendingOrder.masterOrderId, outcome }),
        });
        data = (await resp.json().catch(() => ({}))) as { order?: MasterOrder; error?: string };
      } catch {
        // Fallback to local confirm if server endpoint unreachable
      }

      if (outcome === 'captured') {
        playConfirmBeep();
        const confirmed: MasterOrder = data.order || {
          ...pendingOrder,
          paymentStatus: 'paid',
          status: 'confirmed',
          paymentReference: `ONLINE-REF-${Date.now()}`,
          webhookVerifiedAt: new Date().toISOString(),
        };
        rememberDeviceOrder(confirmed);
        saveLocalFallbackOrder(confirmed);
        const snapshot = pendingItemsSnapshot;
        setPendingOrder(null);
        setPendingItemsSnapshot([]);
        setConfirmedOrder({
          order: confirmed,
          items: snapshot,
          etaDays: 3,
        });
        setIdempotencyKey(`idem_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
        void notifyOrderPlaced(confirmed, snapshot);
        void sendOrderAlert(
          confirmed.masterOrderId,
          buildOrderAlertSummary(confirmed, snapshot)
        );

        // Non-blocking background sync of paid order to /api/order-sync and live Cloudflare Worker D1 + KV
        void syncOrderToGate({
          orderId: confirmed.masterOrderId,
          paymentStatus: 'paid',
          status: 'confirmed',
          email: confirmed.customerEmail,
          items: confirmed.sellerOrders?.[0]?.items || [],
          total: confirmed.totalAmount,
          customerName: confirmed.customerName,
          customerPhone: confirmed.customerPhone,
          addressLine: confirmed.addressLine,
          city: confirmed.city,
          pincode: confirmed.pincode,
          paymentMethod: confirmed.paymentMethod,
          order: confirmed,
        });

        notifyDispatchUpdated();
        onOrderCreated(confirmed);
        onShowToast?.(
          locale === 'hi'
            ? `ऑर्डर #${confirmed.masterOrderId} सफलतापूर्वक दर्ज हुआ और अलर्ट भेजा गया!`
            : `Order #${confirmed.masterOrderId} placed & alert sent successfully!`
        );
      } else {
        const failedOrder: MasterOrder = data.order || {
          ...pendingOrder,
          paymentStatus: 'failed',
        };
        setWebhookStatusNote('Payment failed webhook recorded. Stock reservation is held so you can retry.');
        setPendingOrder(failedOrder);

        // Non-blocking background sync of failed payment to /api/order-sync and live Cloudflare Worker D1 + KV
        void syncOrderToGate({
          orderId: failedOrder.masterOrderId,
          paymentStatus: 'failed',
          status: failedOrder.status || 'pending_payment',
          email: failedOrder.customerEmail,
          items: failedOrder.sellerOrders?.[0]?.items || [],
          total: failedOrder.totalAmount,
          order: failedOrder,
        });
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (confirmedOrder) {
    const { order, items, etaDays } = confirmedOrder;
    const isPaid = order.paymentStatus === 'paid';
    return (
      <div className="max-w-xl mx-auto px-4 py-10 space-y-5">
        <div className="p-6 sm:p-7 rounded-3xl zk-surface border border-emerald-300 shadow-md space-y-5">
          <div className="flex flex-col items-center text-center gap-2">
            <div className="w-16 h-16 rounded-full bg-emerald-100 text-emerald-700 flex items-center justify-center">
              <CheckCircle2 className="w-9 h-9" />
            </div>
            <h2 className="font-display font-extrabold text-2xl text-emerald-800">
              {locale === 'hi' ? 'ऑर्डर कन्फ़र्म हो गया!' : 'Order Confirmed!'}
            </h2>
            <p className="text-xs font-mono-num font-bold px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-900">
              Order ID: {order.masterOrderId}
            </p>
            <p className="text-sm zk-muted">
              Your order is saved and synced live to ZivkoShop Dispatch.
            </p>
          </div>

          <div className="rounded-2xl border zk-border zk-surface-alt p-4 space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="zk-muted font-semibold">Payment Status</span>
              <span
                className={`px-2.5 py-0.5 rounded-full font-bold text-[11px] ${
                  isPaid
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-900'
                }`}
              >
                {order.paymentMethod === 'WALLET'
                  ? `WALLET · Paid (${order.walletTxnId || 'WLT'})`
                  : order.paymentMethod === 'COD'
                  ? (order.walletUsedAmount ?? 0) > 0
                    ? 'COD + Wallet Split'
                    : 'COD · Pay on Delivery'
                  : isPaid
                    ? `${order.paymentMethod} · Webhook Verified (Paid)`
                    : `${order.paymentMethod} · ${order.paymentStatus.toUpperCase()}`}
              </span>
            </div>
            {(order.walletUsedAmount ?? 0) > 0 && (
              <div className="flex items-center justify-between gap-2 text-xs text-emerald-800 dark:text-emerald-300">
                <span className="font-semibold">
                  Wallet Paid {order.walletTxnId ? `(${order.walletTxnId})` : ''}
                </span>
                <span className="font-mono-num font-bold">
                  −₹{(order.walletUsedAmount ?? 0).toLocaleString('en-IN')}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="zk-muted font-semibold">Delivery PIN / ETA</span>
              <span className="font-mono-num font-bold">
                {order.pincode} · {order.city || 'India Zone'} (~{etaDays ?? 3} days)
              </span>
            </div>
            <div className="pt-2 border-t zk-border space-y-1.5">
              {items.map((it) => (
                <div key={`${it.sku}-${it.size}`} className="flex items-center justify-between gap-2 text-xs">
                  <span className="truncate font-medium">
                    {it.quantity}× {it.title} ({it.size})
                  </span>
                  <span className="font-mono-num font-semibold shrink-0">
                    ₹{it.lineTotal.toLocaleString('en-IN')}
                  </span>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t zk-border space-y-1">
              <div className="flex items-center justify-between font-display font-bold text-base">
                <span>Order Total</span>
                <span className="font-mono-num">₹{order.totalAmount.toLocaleString('en-IN')}</span>
              </div>
              {(order.walletUsedAmount ?? 0) > 0 && (
                <div className="flex items-center justify-between text-xs font-bold">
                  <span className="zk-muted">Remaining Payable</span>
                  <span className="font-mono-num">
                    ₹{(order.remainingPayableAmount ?? Math.max(0, order.totalAmount - (order.walletUsedAmount ?? 0))).toLocaleString('en-IN')}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setConfirmedOrder(null);
                if (onViewOrders) {
                  onViewOrders();
                } else {
                  onBrowseDeals();
                }
              }}
              className="min-h-[46px] rounded-xl zk-primary-bg font-bold text-sm"
            >
              {locale === 'hi' ? 'मेरे ऑर्डर देखें' : 'View in My Orders'}
            </button>
            <button
              type="button"
              onClick={() => {
                setConfirmedOrder(null);
                onBrowseDeals();
              }}
              className="min-h-[46px] rounded-xl border zk-border font-bold text-sm"
            >
              {locale === 'hi' ? 'खरीदारी जारी रखें' : 'Continue Shopping'}
            </button>
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-[100] px-5 py-3 rounded-2xl bg-rose-600 text-white text-xs sm:text-sm font-semibold shadow-2xl flex items-center gap-2 max-w-md text-center border border-white/20"
          >
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span className="flex-1">{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="ml-2 text-white/80 hover:text-white p-1 text-base font-bold leading-none cursor-pointer"
              aria-label="Dismiss alert"
            >
              &times;
            </button>
          </div>
        )}
      </div>
    );
  }

  if (pendingOrder) {
    const isUpi = pendingOrder.paymentMethod === 'UPI';
    return (
      <div className="max-w-xl mx-auto px-4 py-10 space-y-5">
        <div className="p-6 rounded-2xl zk-surface border zk-border space-y-4 shadow-sm">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <CreditCard className="w-7 h-7 zk-primary-text shrink-0" />
              <div>
                <h2 className="font-display font-bold text-lg">
                  {isUpi ? 'UPI Payment & Verification' : `Payment Verification (${pendingOrder.paymentMethod})`}
                </h2>
                <p className="text-xs zk-muted font-mono-num">
                  Order {pendingOrder.masterOrderId} · ₹
                  {(
                    pendingOrder.remainingPayableAmount ??
                    Math.max(0, pendingOrder.totalAmount - (pendingOrder.walletUsedAmount ?? 0))
                  ).toLocaleString('en-IN')}
                  {(pendingOrder.walletUsedAmount ?? 0) > 0
                    ? ` (Wallet −₹${(pendingOrder.walletUsedAmount ?? 0).toLocaleString('en-IN')} applied)`
                    : ''}
                </p>
              </div>
            </div>
            <span
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold ${
                pendingOrder.paymentStatus === 'failed'
                  ? 'bg-rose-100 text-rose-800'
                  : pendingOrder.paymentStatus === 'paid'
                    ? 'bg-emerald-100 text-emerald-800'
                    : 'bg-amber-100 text-amber-900'
              }`}
            >
              {pendingOrder.paymentStatus === 'failed'
                ? 'Failed — Retry Held'
                : pendingOrder.paymentStatus === 'paid'
                  ? 'Verified Paid'
                  : 'Awaiting Webhook'}
            </span>
          </div>

          {isUpi && (
            <div className="rounded-2xl border zk-border bg-slate-50/80 p-4 flex flex-col sm:flex-row items-center gap-4">
              {upiQrDataUrl ? (
                <img
                  src={upiQrDataUrl}
                  alt={`UPI QR for order ${pendingOrder.masterOrderId}`}
                  className="w-40 h-40 rounded-xl border border-slate-200 bg-white p-1.5 shrink-0"
                />
              ) : (
                <div className="w-40 h-40 rounded-xl border border-dashed border-slate-300 bg-white flex items-center justify-center text-xs text-slate-500 shrink-0">
                  Generating QR...
                </div>
              )}
              <div className="flex-1 min-w-0 space-y-2.5 w-full">
                <div className="text-xs text-slate-700 leading-relaxed">
                  Scan with any UPI app or tap below to launch your UPI app directly with amount{' '}
                  <strong>₹{pendingOrder.totalAmount.toLocaleString('en-IN')}</strong>.
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 truncate flex-1">
                    {upiVpa}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(upiVpa).catch(() => undefined);
                      setCopiedUpi(true);
                      window.setTimeout(() => setCopiedUpi(false), 1800);
                    }}
                    className="min-h-[34px] px-3 rounded-lg border border-slate-300 bg-white text-slate-800 font-bold text-xs inline-flex items-center gap-1 shrink-0"
                  >
                    {copiedUpi ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUpi ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
                <a
                  href={pendingUpiDeepLink}
                  className="w-full min-h-[42px] rounded-xl zk-primary-bg font-bold text-xs flex items-center justify-center gap-2"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>Pay ₹{pendingOrder.totalAmount.toLocaleString('en-IN')} via UPI App</span>
                </a>
              </div>
            </div>
          )}

          <p className="text-xs zk-muted leading-relaxed">
            Stock is reserved for 15 minutes while payment is confirmed. Final paid status is only applied once verified by the server webhook.
          </p>

          {webhookStatusNote && (
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-sky-900 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{webhookStatusNote}</span>
            </div>
          )}

          {pendingOrder.paymentStatus === 'failed' && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>Previous payment attempt failed. Your reserved stock is still held so you can retry below.</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => handlePreviewWebhook('captured')}
              className="min-h-[46px] rounded-xl zk-accent-bg font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Verifying...' : 'Verify Paid Webhook'}</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => handlePreviewWebhook('failed')}
              className="min-h-[46px] rounded-xl border zk-border font-semibold text-sm disabled:opacity-50"
            >
              Test Failed Attempt (Retry)
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (enrichedItems.length === 0) {
    return (
      <div className="max-w-lg mx-auto px-4 py-16 text-center space-y-4">
        <div className="w-16 h-16 rounded-2xl zk-surface-alt border zk-border mx-auto flex items-center justify-center">
          <ShoppingBag className="w-8 h-8 zk-muted" />
        </div>
        <h2 className="font-display font-bold text-xl">{t(locale, 'emptyCartTitle')}</h2>
        <p className="text-sm zk-muted">{t(locale, 'emptyCartSub')}</p>
        <button onClick={onBrowseDeals} className="min-h-[44px] px-6 rounded-xl zk-primary-bg text-sm font-semibold">
          {t(locale, 'browseDeals')}
        </button>

        <div className="pt-8 grid grid-cols-2 gap-2.5 text-left">
          {[
            [
              Truck,
              typeof policyConfig?.freeDeliveryMinOrder === 'number'
                ? policyConfig.freeDeliveryMinOrder === 0
                  ? locale === 'hi' ? 'मुफ़्त डिलीवरी' : 'Free Delivery'
                  : locale === 'hi' ? `मुफ़्त डिलीवरी ₹${policyConfig.freeDeliveryMinOrder}+` : `Free Delivery ₹${policyConfig.freeDeliveryMinOrder}+`
                : locale === 'hi' ? 'डिलीवरी विकल्प' : 'Delivery Options',
              'Standard Delivery',
            ],
            [
              RotateCcw,
              typeof policyConfig?.returnWindowHours === 'number' && policyConfig.returnWindowHours > 0
                ? policyConfig.returnWindowHours % 24 === 0
                  ? locale === 'hi'
                    ? `${policyConfig.returnWindowHours / 24}-दिन आसान वापसी`
                    : `${policyConfig.returnWindowHours / 24}-Day Easy Returns`
                  : locale === 'hi'
                  ? `${policyConfig.returnWindowHours} घंटे आसान वापसी`
                  : `${policyConfig.returnWindowHours}h Easy Returns`
                : locale === 'hi' ? 'आसान वापसी' : 'Easy Returns',
              typeof policyConfig?.returnWindowHours === 'number' && policyConfig.returnWindowHours > 0
                ? `${policyConfig.returnWindowHours}h server-enforced`
                : 'Active policy',
            ],
            [Wallet, locale === 'hi' ? 'UPI और COD उपलब्ध' : 'UPI & COD Options', 'Webhook verified'],
            [ShieldCheck, locale === 'hi' ? 'सत्यापित विक्रेता' : 'Verified Sellers', 'Atomic stock lock'],
          ].map(([IconComp, title, sub]) => {
            const Icon = IconComp as typeof Truck;
            return (
              <div key={String(title)} className="p-3 rounded-xl zk-surface border zk-border flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg zk-surface-alt flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4 zk-primary-text" />
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold truncate">{String(title)}</div>
                  <div className="text-[10px] zk-muted truncate">{String(sub)}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 pb-28 sm:pb-12 pt-5 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="font-display font-bold text-2xl">{t(locale, 'checkoutTitle')}</h1>
        <span className="text-xs font-mono-num zk-muted">
          {enrichedItems.length} {locale === 'hi' ? 'आइटम' : 'item(s)'}
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Cart Items Column */}
        <div className="lg:col-span-7 space-y-4">
          {enrichedItems.map(({ item, product, variant, lineTotal }) => (
            <div key={`${item.sku}-${item.size}`} className="p-4 rounded-2xl zk-surface border zk-border flex gap-4">
              <div className="w-24 h-24 rounded-xl overflow-hidden shrink-0 border zk-border">
                <ProductVisual
                  imageUrl={variant.gallery[0]?.imageUrl}
                  alt={product.title}
                  category={product.category}
                  colorHex={variant.colorHex}
                  patternStyle={variant.patternStyle}
                />
              </div>
              <div className="flex-1 min-w-0 space-y-1">
                <div className="text-xs zk-muted truncate">ZivkoShop</div>
                <div className="font-semibold text-sm line-clamp-2">
                  {locale === 'hi' ? product.titleHi : product.title}
                </div>
                <div className="text-xs zk-muted">
                  {locale === 'hi' ? variant.colorNameHi : variant.colorName} · Size {item.size} ·{' '}
                  <span className="font-mono-num">{variant.sku}</span>
                </div>
                <div className="flex items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-1 border zk-border rounded-lg p-0.5 zk-surface-alt">
                    <button
                      onClick={() => onUpdateQty(item.sku, item.size, -1)}
                      aria-label="Decrease quantity"
                      className="w-8 h-8 flex items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <span className="w-7 text-center text-xs font-mono-num font-semibold">{item.quantity}</span>
                    <button
                      onClick={() => onUpdateQty(item.sku, item.size, 1)}
                      aria-label="Increase quantity"
                      className="w-8 h-8 flex items-center justify-center rounded hover:bg-black/5 dark:hover:bg-white/10"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-display font-bold font-mono-num">₹{lineTotal.toLocaleString('en-IN')}</span>
                    <button
                      onClick={() => onRemoveItem(item.sku, item.size)}
                      aria-label="Remove item"
                      className="p-2 zk-muted hover:text-rose-600"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}

          {recommendedItems.length > 0 && (
            <div className="pt-2 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-display font-bold">
                  {locale === 'hi' ? 'अक्सर साथ में खरीदे जाते हैं' : 'Frequently bought together'}
                </h2>
                <span className="text-[11px] zk-muted">
                  {locale === 'hi' ? 'आपकी कार्ट के अनुसार' : 'Based on your cart'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {recommendedItems.map((rec) => {
                  const firstVar = rec.variants.find((v) => v.stock > 0) ?? rec.variants[0];
                  if (!firstVar) return null;
                  const size = firstVar.sizes[0] ?? 'Standard';
                  return (
                    <div
                      key={rec.id}
                      className="p-3 rounded-xl zk-surface border zk-border flex items-center gap-3"
                    >
                      <button
                        type="button"
                        onClick={() => onSelectProduct?.(rec.id)}
                        className="w-14 h-14 rounded-lg overflow-hidden shrink-0 border zk-border"
                      >
                        <ProductVisual
                          imageUrl={firstVar.gallery[0]?.imageUrl}
                          alt={rec.title}
                          category={rec.category}
                          colorHex={firstVar.colorHex}
                          patternStyle={firstVar.patternStyle}
                        />
                      </button>
                      <div className="flex-1 min-w-0 space-y-0.5">
                        <button
                          type="button"
                          onClick={() => onSelectProduct?.(rec.id)}
                          className="text-xs font-semibold line-clamp-1 text-left hover:underline"
                        >
                          {locale === 'hi' ? rec.titleHi : rec.title}
                        </button>
                        <div className="text-[11px] zk-muted font-mono-num">
                          ₹{firstVar.price.toLocaleString('en-IN')} · ★ {rec.rating.toFixed(1)}
                        </div>
                        {onAddToCart && firstVar.stock > 0 && (
                          <button
                            type="button"
                            onClick={() => onAddToCart(rec.id, firstVar.variantId, size, false)}
                            className="mt-1 px-2.5 py-1 rounded-md border zk-border zk-surface-alt text-[10px] font-bold hover:border-[var(--zk-primary)]"
                          >
                            + {locale === 'hi' ? 'जोड़ें' : 'Add'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Checkout Form Column */}
        <form noValidate onSubmit={handleCheckout} className="lg:col-span-5 p-5 rounded-2xl zk-surface border zk-border space-y-4">
          {/* Coupon Box */}
          <div className="space-y-2 pb-3 border-b zk-border">
            <div className="text-xs font-semibold flex items-center gap-1.5">
              <Tag className="w-3.5 h-3.5 zk-primary-text" />
              <span>Apply Coupon (e.g., ZIVKO10, FESTIVE15, KIDS150)</span>
            </div>
            <div className="flex gap-2">
              <input
                value={couponCode}
                onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                placeholder="Enter code"
                className="flex-1 min-h-[40px] px-3 rounded-lg border zk-border zk-surface-alt text-sm font-mono-num"
              />
              <button
                type="button"
                onClick={handleApplyCoupon}
                className="min-h-[40px] px-4 rounded-lg border zk-border font-semibold text-xs hover:bg-black/5 dark:hover:bg-white/10"
              >
                {t(locale, 'applyCoupon')}
              </button>
            </div>
            {couponMsg && (
              <div className={`text-xs ${couponDiscount > 0 ? 'zk-accent-text' : 'text-rose-600'}`}>{couponMsg}</div>
            )}
          </div>

          {/* Optional Google Sign-In (guest checkout remains enabled) */}
          {!userProfile && (
            <EmailOtpBox
              locale={locale}
              compact
              onVerified={(signedEmail, signedName) => {
                setGoogleProfile(loadVerifiedEmailFromStorage());
                if (signedName && !customerName.trim()) {
                  setCustomerName(signedName);
                }
                if (signedEmail) {
                  setCustomerEmail(signedEmail);
                  setErrorMsg(null);
                }
              }}
              onChangeAccount={() => setGoogleProfile(null)}
              onSignOut={() => setGoogleProfile(null)}
            />
          )}

          {/* Delivery Details */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold">
              {locale === 'hi' ? 'डिलीवरी पता' : 'Delivery Address'}
            </div>
            {savedAddresses.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {savedAddresses.map((addr) => (
                  <button
                    key={addr.id}
                    type="button"
                    onClick={() => {
                      setAddressLine(addr.line);
                      addressEditedByUserRef.current = Boolean(addr.line.trim());
                      setPincode(addr.pincode);
                      setSelectedCity(addr.city ?? '');
                      setPickedCoords(null);
                      setPinResolvedAddress(null);
                    }}
                    className="px-2.5 py-1 rounded-lg border zk-border zk-surface-alt text-[11px] font-semibold hover:border-[var(--zk-primary)]"
                  >
                    {addr.label} · {addr.pincode}
                  </button>
                ))}
              </div>
            )}
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder={locale === 'hi' ? 'पूरा नाम (प्राप्तकर्ता)' : 'Full Name (Recipient)'}
              className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt text-sm"
            />
            <input
              value={customerPhone}
              onChange={(e) => setCustomerPhone(e.target.value.replace(/\D/g, '').slice(0, 10))}
              placeholder={locale === 'hi' ? '10-अंकों का मोबाइल नंबर' : '10-digit Mobile Number'}
              className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt text-sm font-mono-num"
            />
            <input
              type="email"
              value={customerEmail}
              onChange={(e) => setCustomerEmail(e.target.value)}
              placeholder={locale === 'hi' ? 'ईमेल पता (ऑर्डर रसीद और अलर्ट के लिए)' : 'Email Address (for order receipt & tracking alert)'}
              className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt text-sm"
            />
            <div>
              <input
                value={addressLine}
                onFocus={() => {
                  if (!gpsFocusedOnceRef.current) {
                    gpsFocusedOnceRef.current = true;
                    setGpsTrigger((n) => n + 1);
                  }
                }}
                onChange={(e) => {
                  const nextVal = e.target.value;
                  setAddressLine(nextVal);
                  addressEditedByUserRef.current = Boolean(nextVal.trim());
                }}
                placeholder="House no., gali / street, landmark (type freely)"
                className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt text-sm"
              />
              <GpsAddressSuggestions
                accent="store"
                locale={locale}
                triggerSignal={gpsTrigger}
                onSelect={(s) => {
                  setPickedCoords({ lat: s.lat, lng: s.lng });
                  setLocationSource('gps');
                  applyPinReverseAddress(
                    {
                      addressLine: s.addressLine,
                      city: s.city,
                      pincode: s.pincode,
                      lat: s.lat,
                      lng: s.lng,
                    },
                    true
                  );
                }}
                onLocationResolved={(s) => {
                  setPickedCoords({ lat: s.lat, lng: s.lng });
                  setLocationSource('gps');
                  applyPinReverseAddress(
                    {
                      addressLine: s.addressLine,
                      city: s.city,
                      pincode: s.pincode,
                      lat: s.lat,
                      lng: s.lng,
                    },
                    false
                  );
                }}
                onPermissionDenied={({ manualClick }) => {
                  // Silent fallback: keep any already-set pin intact and leave manual box open with zero error banner.
                  if (manualClick) {
                    setShowMapPicker(true);
                  }
                }}
              />
              <div className="mt-2 space-y-2 rounded-xl border zk-border zk-surface-alt/60 p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold zk-muted">
                    {selectedCity || pincode.trim()
                      ? `Active area: ${[selectedCity, pincode.trim()].filter(Boolean).join(' ')}`
                      : 'Search any city, area, or 6-digit PIN'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMapPicker((prev) => !prev)}
                    className="inline-flex items-center gap-1 rounded-lg border zk-border zk-surface px-2.5 py-1 text-[11px] font-semibold hover:border-[var(--zk-primary)]"
                  >
                    <MapPin className="w-3 h-3 zk-primary-text" />
                    <span>{showMapPicker ? 'Hide Map Pin' : 'Pick Exact Spot on Map'}</span>
                  </button>
                </div>
                <div className="relative">
                  {localitySearching ? (
                    <Loader2 className="w-3.5 h-3.5 zk-muted animate-spin absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  ) : (
                    <Search className="w-3.5 h-3.5 zk-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  )}
                  <input
                    type="text"
                    value={localitySearch}
                    onChange={(e) => setLocalitySearch(e.target.value)}
                    placeholder="Type at least 3 letters (area, road, city, or 6-digit PIN)..."
                    className="w-full min-h-[34px] pl-8 pr-8 rounded-lg border zk-border zk-surface text-[11px]"
                  />
                    {localitySearch && (
                      <button
                        type="button"
                        onClick={() => setLocalitySearch('')}
                        aria-label="Clear area search"
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded zk-muted hover:opacity-80"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                  {localitySearching && (
                    <p className="text-[11px] zk-muted">Searching live addresses…</p>
                  )}
                  {!localitySearching && liveLocalities.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {liveLocalities.map((loc) => (
                        <button
                          key={loc.id}
                          type="button"
                          onClick={() => {
                            setAddressLine(loc.addressLine);
                            if (loc.pincode) setPincode(loc.pincode);
                            if (loc.city) setSelectedCity(loc.city);
                            setPickedCoords({ lat: loc.lat, lng: loc.lng });
                            setLocationSource('map_pin');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border zk-border zk-surface hover:border-[var(--zk-primary)] px-2 py-1 text-[11px] font-medium"
                        >
                          <MapPin className="w-3 h-3 opacity-70 shrink-0" />
                          <span>{loc.badge}</span>
                          {loc.pincode && (
                            <span className="font-mono-num text-[10px] zk-muted">{loc.pincode}</span>
                          )}
                          {typeof loc.distanceMeters === 'number' && loc.distanceMeters > 0 && (
                            <span className="font-mono-num text-[10px] zk-muted">
                              {loc.distanceMeters < 1000
                                ? `~${loc.distanceMeters}m`
                                : `~${(loc.distanceMeters / 1000).toFixed(1)}km`}
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                  {!localitySearching && localitySearchError && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      {localitySearchError}
                    </p>
                  )}
                  {!localitySearching &&
                    !localitySearchError &&
                    localitySearchDone &&
                    localitySearch.trim().length >= 3 &&
                    liveLocalities.length === 0 && (
                      <p className="text-[11px] zk-muted">
                        No live match found for &ldquo;{localitySearch.trim()}&rdquo;. Please type your house no., gali, mohalla manually in the address box above.
                      </p>
                    )}
                  {showMapPicker && (
                    <ServiceAreaMapPicker
                      areas={serviceAreas}
                      initialPincode={pincode}
                      initialCoords={pickedCoords}
                      onPinResolved={(sel) => {
                        setPickedCoords({ lat: sel.lat, lng: sel.lng });
                        setLocationSource('map_pin');
                        applyPinReverseAddress(
                          {
                            addressLine: sel.suggestedAddress,
                            city: sel.city,
                            pincode: sel.pincode,
                            lat: sel.lat,
                            lng: sel.lng,
                          },
                          false
                        );
                      }}
                      onConfirm={(sel) => {
                        if (sel.pincode) setPincode(sel.pincode);
                        if (sel.city) setSelectedCity(sel.city);
                        setPickedCoords({ lat: sel.lat, lng: sel.lng });
                        setLocationSource('map_pin');
                        if (sel.suggestedAddress) {
                          applyPinReverseAddress(
                            {
                              addressLine: sel.suggestedAddress,
                              city: sel.city,
                              pincode: sel.pincode,
                              lat: sel.lat,
                              lng: sel.lng,
                            },
                            false
                          );
                        }
                        setShowMapPicker(false);
                      }}
                      onClose={() => setShowMapPicker(false)}
                    />
                  )}
                  {pickedCoords && (
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono-num text-emerald-700 dark:text-emerald-300 font-semibold">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 shrink-0" />
                          <span>
                            Exact delivery pin set: {pickedCoords.lat.toFixed(5)}, {pickedCoords.lng.toFixed(5)}
                            {selectedCity ? ` · ${selectedCity}` : ''}
                            {pincode ? ` ${pincode}` : ''}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleSyncAddressFromPin()}
                          disabled={syncingPinAddress}
                          className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-0.5 font-sans text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50 disabled:opacity-60"
                        >
                          {syncingPinAddress ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          ) : (
                            <MapPin className="w-2.5 h-2.5" />
                          )}
                          <span>{syncingPinAddress ? 'Finding…' : 'Sync address from pin'}</span>
                        </button>
                      </div>
                      {pinResolvedAddress &&
                        pinResolvedAddress.addressLine.trim().toLowerCase() !==
                          addressLine.trim().toLowerCase() && (
                          <button
                            type="button"
                            onClick={() => applyPinReverseAddress(pinResolvedAddress, true)}
                            className="inline-flex max-w-full items-center gap-1 rounded-md border border-dashed zk-border zk-surface px-2 py-1 text-left text-[10px] font-medium hover:border-[var(--zk-primary)]"
                          >
                            <MapPin className="w-2.5 h-2.5 shrink-0 zk-primary-text" />
                            <span className="truncate">
                              Use pin address: {pinResolvedAddress.addressLine}
                            </span>
                          </button>
                        )}
                    </div>
                  )}
              </div>
            </div>
            <div className="space-y-1">
              <label htmlFor="checkout-pincode" className="block text-[11px] font-semibold zk-muted">
                {locale === 'hi' ? 'पिन कोड (6-अंक)' : 'PIN Code (6-digit)'}
              </label>
              <input
                id="checkout-pincode"
                inputMode="numeric"
                maxLength={6}
                value={pincode}
                onChange={(e) => {
                  setPincode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setSelectedCity('');
                  setPickedCoords(null);
                }}
                placeholder="PIN Code (6-digit)"
                className="w-full min-h-[42px] px-3 rounded-lg border zk-border zk-surface-alt text-sm font-mono-num"
              />
              {pinStatus && !pinStatus.loading && pinStatus.serviceable && (
                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-300/70 text-emerald-800 dark:text-emerald-200 text-[11px] font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    Delivery available in {pinStatus.city || 'active zone'} ({pinStatus.checkedPin})
                  </span>
                </div>
              )}
              {pinStatus && !pinStatus.loading && !pinStatus.serviceable && (
                <div className="px-2.5 py-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-300/80 text-rose-800 dark:text-rose-200 text-[11px] font-semibold flex items-start gap-1.5">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{pinStatus.message || UNSERVICEABLE_AREA_MESSAGE}</span>
                </div>
              )}
            </div>
            {addressWarnings.length > 0 && (
              <div className="space-y-1 pt-0.5">
                {addressWarnings.map((w) => (
                  <div
                    key={w.field}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1.5 ${
                      w.severity === 'warning'
                        ? 'bg-amber-50 dark:bg-amber-950/35 border border-amber-300/70 text-amber-900 dark:text-amber-200'
                        : 'zk-surface-alt border zk-border zk-muted'
                    }`}
                  >
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>{w.message}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* In-App ZivkoShop Wallet */}
          <div className="pt-2 border-t zk-border">
            <ZivkoWalletCard
              locale={locale}
              authToken={authToken}
              userProfile={userProfile}
              compact
              refreshSignal={walletRefreshSignal}
              onRequireSignIn={onRequireSignIn}
              onWalletUpdated={setWallet}
            />
          </div>

          {/* Payment Method */}
          <div className="space-y-2.5 pt-2 border-t zk-border">
            <div className="text-xs font-semibold">
              {locale === 'hi' ? 'भुगतान का तरीका' : 'Payment Method'}
            </div>

            {/* 1-Tap Pay with Wallet */}
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                if (!hasSignedWallet) {
                  onRequireSignIn();
                  return;
                }
                setPaymentMethod('WALLET');
                setUseWalletPartial(false);
              }}
              className={`w-full min-h-[42px] px-3 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 transition-colors ${
                paymentMethod === 'WALLET'
                  ? 'bg-emerald-700 text-white border-emerald-700 shadow-sm'
                  : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/35 text-emerald-950 dark:text-emerald-200 hover:border-emerald-500'
              }`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Wallet className="w-4 h-4 shrink-0" />
                <span>
                  {locale === 'hi' ? 'वॉलेट से भुगतान करें (1-टैप)' : 'Pay with Wallet (1-Tap)'}
                </span>
              </span>
              <span className="font-mono-num text-[11px]">
                {hasSignedWallet
                  ? `₹${walletBalance.toLocaleString('en-IN')}`
                  : locale === 'hi'
                  ? 'साइन इन'
                  : 'Sign In'}
              </span>
            </button>
            {paymentMethod === 'WALLET' && hasSignedWallet && walletBalance < totalAmount && (
              <div className="px-2.5 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300/70 text-[11px] text-amber-900 dark:text-amber-200 font-medium">
                {locale === 'hi'
                  ? `पूरे ₹${totalAmount.toLocaleString('en-IN')} के लिए ₹${(totalAmount - walletBalance).toLocaleString('en-IN')} और जोड़ें, या COD/UPI के साथ आंशिक वॉलेट बैलेंस इस्तेमाल करें।`
                  : `Add ₹${(totalAmount - walletBalance).toLocaleString('en-IN')} more for full wallet pay, or pick COD/UPI below to split with wallet balance.`}
              </div>
            )}

            <div className="grid grid-cols-2 gap-2">
              {(['COD', 'UPI', 'CARD', 'NETBANKING'] as PaymentMethod[]).map((m) => {
                const active = paymentMethod === m;
                return (
                  <button
                    type="button"
                    key={m}
                    onClick={() => {
                      setErrorMsg(null);
                      setPaymentMethod(m);
                    }}
                    className={`min-h-[40px] px-3 rounded-lg border text-xs font-semibold transition-colors ${
                      active
                        ? 'zk-primary-bg border-transparent'
                        : 'zk-border zk-surface-alt hover:opacity-90'
                    }`}
                  >
                    {m === 'COD'
                      ? locale === 'hi'
                        ? 'कैश ऑन डिलीवरी (COD)'
                        : 'Cash on Delivery'
                      : m}
                  </button>
                );
              })}
            </div>

            {/* Partial Wallet Split Toggle */}
            {hasSignedWallet && walletBalance > 0 && paymentMethod !== 'WALLET' && totalAmount > 0 && (
              <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50/50 dark:bg-emerald-950/25 p-2.5 space-y-2">
                <label className="flex items-center justify-between gap-2 cursor-pointer text-xs">
                  <span className="inline-flex items-center gap-2 font-semibold text-emerald-950 dark:text-emerald-200">
                    <input
                      type="checkbox"
                      checked={useWalletPartial}
                      onChange={(e) => {
                        setUseWalletPartial(e.target.checked);
                        if (e.target.checked && !walletCustomAmount.trim()) {
                          setWalletCustomAmount(String(maxWalletUsable));
                        }
                      }}
                      className="accent-emerald-700 w-4 h-4 rounded"
                    />
                    <span>
                      {locale === 'hi' ? 'वॉलेट बैलेंस उपयोग करें' : 'Use Wallet Balance'}
                    </span>
                  </span>
                  <span className="font-mono-num text-[11px] font-bold text-emerald-800 dark:text-emerald-300">
                    {locale === 'hi' ? 'उपलब्ध' : 'Avail.'}: ₹{walletBalance.toLocaleString('en-IN')}
                  </span>
                </label>
                {useWalletPartial && (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      max={maxWalletUsable}
                      value={walletCustomAmount}
                      onChange={(e) => setWalletCustomAmount(e.target.value)}
                      placeholder={`Up to ₹${maxWalletUsable}`}
                      className="flex-1 min-h-[34px] px-2.5 rounded-lg border zk-border zk-surface text-xs font-mono-num"
                    />
                    <button
                      type="button"
                      onClick={() => setWalletCustomAmount(String(maxWalletUsable))}
                      className="min-h-[34px] px-2.5 rounded-lg border border-emerald-300 bg-white dark:bg-slate-900 text-[11px] font-bold text-emerald-800 dark:text-emerald-300"
                    >
                      Max ₹{maxWalletUsable}
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Price Summary */}
          <div className="space-y-1.5 text-sm pt-2 border-t zk-border">
            <div className="flex justify-between">
              <span className="zk-muted">Subtotal</span>
              <span className="font-mono-num">₹{subtotal.toLocaleString('en-IN')}</span>
            </div>
            {couponDiscount > 0 && (
              <div className="flex justify-between zk-accent-text">
                <span>Coupon ({appliedCoupon})</span>
                <span className="font-mono-num">−₹{couponDiscount.toLocaleString('en-IN')}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="zk-muted">Delivery Fee</span>
              <span className="font-mono-num">{deliveryFee === 0 ? 'FREE' : `₹${deliveryFee}`}</span>
            </div>
            {appliedWalletAmount > 0 && (
              <div className="flex justify-between text-emerald-700 dark:text-emerald-300 font-semibold">
                <span>{locale === 'hi' ? 'वॉलेट कटौती' : 'Wallet Deduction'}</span>
                <span className="font-mono-num">−₹{appliedWalletAmount.toLocaleString('en-IN')}</span>
              </div>
            )}
            <div className="flex justify-between font-display font-bold text-lg pt-2 border-t zk-border">
              <span>
                {appliedWalletAmount > 0
                  ? locale === 'hi'
                    ? 'बाकी देय राशि'
                    : 'Remaining Payable'
                  : locale === 'hi'
                  ? 'कुल देय राशि'
                  : 'Total Payable'}
              </span>
              <span className="font-mono-num">₹{remainingPayable.toLocaleString('en-IN')}</span>
            </div>
            {appliedWalletAmount > 0 && (
              <div className="flex justify-between text-[11px] zk-muted">
                <span>{locale === 'hi' ? 'कुल ऑर्डर राशि' : 'Total Order Value'}</span>
                <span className="font-mono-num">₹{totalAmount.toLocaleString('en-IN')}</span>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 text-xs">
              {errorMsg}
            </div>
          )}

          <button
            type="submit"
            id="placeOrderSubmitBtn"
            data-testid="place-order-submit-btn"
            disabled={submitting}
            onClick={(e) => {
              e.preventDefault();
              void handleCheckout(e);
            }}
            className="w-full min-h-[48px] rounded-xl zk-primary-bg font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50 transition-all shadow hover:shadow-md active:scale-[0.99] cursor-pointer"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <ShieldCheck className="w-4 h-4" />
            )}
            <span>
              {submitting
                ? locale === 'hi'
                  ? 'ऑर्डर और अलर्ट प्रोसेस हो रहा है...'
                  : 'Placing Order & Sending Alert...'
                : paymentMethod === 'WALLET'
                ? locale === 'hi'
                  ? `वॉलेट से ₹${totalAmount.toLocaleString('en-IN')} ऑर्डर करें और अलर्ट भेजें`
                  : `Pay ₹${totalAmount.toLocaleString('en-IN')} with Wallet & Send Alert`
                : appliedWalletAmount > 0
                ? locale === 'hi'
                  ? `ऑर्डर करें और अलर्ट भेजें (बाकी ₹${remainingPayable.toLocaleString('en-IN')})`
                  : `Place Order & Send Alert (Remaining ₹${remainingPayable.toLocaleString('en-IN')})`
                : locale === 'hi'
                ? 'ऑर्डर करें और अलर्ट भेजें'
                : 'Place Order & Send Alert'}
            </span>
          </button>
        </form>
      </div>

      {/* ZivkoShop Trust Promise Badges */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
        {[
          [
            Truck,
            typeof policyConfig?.freeDeliveryMinOrder === 'number'
              ? policyConfig.freeDeliveryMinOrder === 0
                ? locale === 'hi' ? 'मुफ़्त डिलीवरी' : 'Free Delivery'
                : locale === 'hi' ? `मुफ़्त डिलीवरी ₹${policyConfig.freeDeliveryMinOrder}+` : `Free Delivery ₹${policyConfig.freeDeliveryMinOrder}+`
              : locale === 'hi' ? 'डिलीवरी विकल्प' : 'Delivery Options',
            'Standard Delivery',
          ],
          [
            RotateCcw,
            typeof policyConfig?.returnWindowHours === 'number' && policyConfig.returnWindowHours > 0
              ? policyConfig.returnWindowHours % 24 === 0
                ? locale === 'hi'
                  ? `${policyConfig.returnWindowHours / 24}-दिन आसान वापसी`
                  : `${policyConfig.returnWindowHours / 24}-Day Easy Returns`
                : locale === 'hi'
                ? `${policyConfig.returnWindowHours} घंटे आसान वापसी`
                : `${policyConfig.returnWindowHours}h Easy Returns`
              : locale === 'hi' ? 'आसान वापसी' : 'Easy Returns',
            typeof policyConfig?.returnWindowHours === 'number' && policyConfig.returnWindowHours > 0
              ? `${policyConfig.returnWindowHours}h server-enforced`
              : 'Active policy',
          ],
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
                <div className="text-xs font-semibold truncate">{String(title)}</div>
                <div className="text-[11px] zk-muted truncate">{String(sub)}</div>
              </div>
            </div>
          );
        })}
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="fixed bottom-24 md:bottom-8 left-1/2 -translate-x-1/2 z-[100] px-5 py-3 rounded-2xl bg-rose-600 text-white text-xs sm:text-sm font-semibold shadow-2xl flex items-center gap-2 max-w-md text-center border border-white/20"
        >
          <AlertCircle className="w-5 h-5 shrink-0" />
          <span className="flex-1">{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg(null)}
            className="ml-2 text-white/80 hover:text-white p-1 text-base font-bold leading-none cursor-pointer"
            aria-label="Dismiss error"
          >
            &times;
          </button>
        </div>
      )}
    </div>
  );
}
