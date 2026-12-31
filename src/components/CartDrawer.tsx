import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Banknote,
  BookmarkCheck,
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  FileText,
  ImagePlus,
  Landmark,
  Loader2,
  MapPin,
  MessageCircle,
  Minus,
  Navigation,
  PackageSearch,
  PhoneCall,
  Plus,
  QrCode,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Tag,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import {
  formatINR,
  getEffectiveProductReplacement,
} from '../data/products';
import {
  AbandonedCartItem,
  AbandonedCartRecord,
  CartItem,
  CustomerWallet,
  OrderItem,
  PaymentMethod,
  Product,
  resolveVariantPricing,
  SavedAddress,
  StoreOrder,
  StoreSettings,
} from '../types';
import { compressFileUnder150KB, formatKB } from '../utils/imageCompressor';
import {
  calculateStoreDeliveryCharge,
  evaluateCheckoutPincode,
  generateDeliveryOtp,
  getWhatsappOrderNumber91,
  isLocalDeliveryMode,
  isStoreAllDeliveryFree,
  validateCartStockBeforeCheckout,
} from '../utils/inventory';
import { unlockOrderAudio } from '../utils/orderSuccessSound';
import {
  dispatchAiSecurityAlert,
  isFakeOrInvalidIndianMobile,
  normalizeTenDigitMobile,
} from '../utils/aiSecurityMonitor';
import { ProductVisual } from './ProductVisual';
import { LegalPageTab } from './LegalPolicyPage';
import { TrustAssuranceStrip } from './TrustAssuranceStrip';

export type DrawerStep = 'cart' | 'checkout' | 'confirmed';

const ADDRESS_BOOK_KEY = 'pmm_v2_saved_addresses';
const INDIAN_MOBILE_REGEX = /^[6-9]\d{9}$/;

interface RazorpayHandlerResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    contact?: string;
    email?: string;
  };
  notes?: Record<string, string>;
  theme?: { color?: string };
  handler: (response: RazorpayHandlerResponse) => void;
  modal?: {
    ondismiss?: () => void;
  };
}

interface RazorpayInstance {
  open: () => void;
  on: (
    event: string,
    handler: (resp: { error?: { description?: string } }) => void
  ) => void;
}

type RazorpayConstructor = new (options: RazorpayCheckoutOptions) => RazorpayInstance;

function loadRazorpayCheckoutScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined') {
      resolve(false);
      return;
    }
    const existing = (window as unknown as { Razorpay?: RazorpayConstructor }).Razorpay;
    if (existing) {
      resolve(true);
      return;
    }
    const existingTag = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existingTag) {
      existingTag.addEventListener('load', () => resolve(true), { once: true });
      existingTag.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface CartDrawerProps {
  isOpen: boolean;
  step: DrawerStep;
  items: CartItem[];
  products?: Product[];
  storeSettings: StoreSettings;
  nextOrderNumber: number;
  customerWallets?: Record<string, CustomerWallet>;
  savedCustomerMobiles?: string[];
  onClose: () => void;
  onChangeStep: (step: DrawerStep) => void;
  onUpdateQuantity: (key: string, delta: number) => void;
  onUpdateSize: (key: string, nextSize: string) => void;
  onRemoveItem: (key: string) => void;
  onClearCart: () => void;
  onOrderPlaced: (order: StoreOrder) => void;
  onOpenTrackOrder: (orderId?: string) => void;
  onViewInvoice: (order: StoreOrder) => void;
  onSaveAbandonedCart?: (record: AbandonedCartRecord) => void;
  onClearAbandonedCart?: (mobile: string) => void;
  onOpenLegalPage?: (tab: LegalPageTab) => void;
}

const DynamicUpiQr: React.FC<{ upiUri: string; amount: number }> = ({
  upiUri,
  amount,
}) => {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    let active = true;
    QRCode.toDataURL(upiUri, {
      width: 192,
      margin: 2,
      color: { dark: '#231713', light: '#FFFDF9' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [upiUri]);

  if (!qrDataUrl) return null;

  return (
    <div className="flex flex-col items-center bg-[#FFFDF9] p-3 rounded-xl border border-[#E7DFD6]">
      <img
        src={qrDataUrl}
        alt={`UPI QR code for ${formatINR(amount)}`}
        className="w-40 h-40 object-contain"
        loading="lazy"
        decoding="async"
      />
      <p className="text-xs font-semibold text-[#5D4037] mt-1.5 tabular-nums">
        Scan &amp; Pay {formatINR(amount)}
      </p>
    </div>
  );
};

// Feature 38: Formatted WhatsApp Order Slip
function buildWhatsAppMessage(
  order: StoreOrder,
  upiId: string,
  shopName: string
): string {
  const storeTitle = shopName?.trim() || 'Pankaj Mega Mart';
  const lines: string[] = [
    `*NEW ORDER SLIP — ${storeTitle.toUpperCase()}*`,
    `Order ID: *${order.orderId}*`,
    `Date: ${order.createdAt}`,
    `Payment Mode: *${
      order.grandTotal === 0 && (order.walletUsedAmount || 0) > 0
        ? 'Paid via App Wallet (100% Wallet)'
        : order.paymentMethod === 'UPI'
          ? order.paymentStatus === 'Paid'
            ? 'Online Payment (Paid via Razorpay)'
            : 'Online Payment (UPI / Card / Netbanking)'
          : 'Cash on Delivery (COD)'
    }*`,
  ];

  if (order.paymentMethod === 'UPI' && order.grandTotal > 0) {
    if (order.razorpayPaymentId) {
      lines.push(`Payment Status: *PAID ✓*`);
      lines.push(`Razorpay Payment ID: *${order.razorpayPaymentId}*`);
    } else {
      lines.push(`UPI Paid To: ${upiId}`);
      if (order.utrNumber && order.utrNumber !== 'WALLET') {
        lines.push(`UTR / Ref No: *${order.utrNumber}*`);
      }
      if (order.paymentProofUrl) {
        lines.push(`Payment Screenshot: Attached in Store Order Panel`);
      }
    }
  }

  lines.push('', '*ORDERED ITEMS:*');
  order.items.forEach((item, idx) => {
    const colorPart =
      item.selectedColor && item.selectedColor !== 'Standard'
        ? `Color: ${item.selectedColor}`
        : '';
    const sizePart = item.selectedSize ? `Size: ${item.selectedSize}` : '';
    const details = [colorPart, sizePart].filter(Boolean).join(' | ');
    lines.push(
      `${idx + 1}. ${item.title}${details ? ` [${details}]` : ''} × ${
        item.quantity
      } = ${formatINR(item.lineTotal)}`
    );
  });

  lines.push('', '*PRICE BREAKDOWN:*');
  if (order.totalMrp && order.totalMrp > order.subtotal) {
    lines.push(`Total MRP: ${formatINR(order.totalMrp)}`);
  }
  lines.push(`Selling Price Subtotal: ${formatINR(order.subtotal)}`);
  if (order.couponDiscount > 0) {
    lines.push(
      `Coupon (${order.couponCode}): -${formatINR(order.couponDiscount)}`
    );
  }
  lines.push(
    `Delivery Charge: ${
      order.deliveryCharge === 0 ? 'FREE' : formatINR(order.deliveryCharge)
    }`
  );
  if (order.codFee && order.codFee > 0) {
    lines.push(`COD Handling Fee: +${formatINR(order.codFee)}`);
  }
  if (order.walletUsedAmount && order.walletUsedAmount > 0) {
    lines.push(`Wallet Used: -${formatINR(order.walletUsedAmount)}`);
  }
  if (order.totalSavings && order.totalSavings > 0) {
    lines.push(`Total Savings: ${formatINR(order.totalSavings)}`);
  }
  lines.push(`*FINAL PAYABLE: ${formatINR(order.grandTotal)}*`);

  lines.push(
    '',
    '*DELIVERY ADDRESS:*',
    `Name: ${order.customerName}`,
    `Mobile: +91 ${order.customerMobile}`,
    `Address: ${order.address}${
      order.landmark ? `, Landmark: ${order.landmark}` : ''
    }`,
    `City/State: ${order.cityState} - ${order.pincode}`
  );

  if (order.orderLocationLabel) {
    lines.push(`Ordered From: ${order.orderLocationLabel}`);
  }
  if (
    typeof order.customerLat === 'number' &&
    typeof order.customerLng === 'number'
  ) {
    lines.push(
      `Location Map: https://www.google.com/maps?q=${order.customerLat},${order.customerLng}`
    );
  }

  return lines.join('\n');
}

function loadSavedAddresses(): SavedAddress[] {
  try {
    const raw = window.localStorage.getItem(ADDRESS_BOOK_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const CartDrawer: React.FC<CartDrawerProps> = ({
  isOpen,
  step,
  items,
  products,
  storeSettings,
  nextOrderNumber,
  customerWallets = {},
  savedCustomerMobiles = [],
  onClose,
  onChangeStep,
  onUpdateQuantity,
  onUpdateSize,
  onRemoveItem,
  onClearCart,
  onOrderPlaced,
  onOpenTrackOrder,
  onViewInvoice,
  onSaveAbandonedCart,
  onClearAbandonedCart,
  onOpenLegalPage,
}) => {
  const lastAbandonedSigRef = useRef<string>('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [couponError, setCouponError] = useState('');

  // Feature 33: Cart Pincode Checker
  const [cartPinInput, setCartPinInput] = useState('');
  const [checkedPin, setCheckedPin] = useState('');

  // Feature 34: Saved Addresses (Address Book)
  const [savedAddresses, setSavedAddresses] = useState<SavedAddress[]>(() =>
    loadSavedAddresses()
  );
  const [addressLabel, setAddressLabel] = useState<'Home' | 'Shop' | 'Family'>(
    'Home'
  );
  const [addressSavedNotice, setAddressSavedNotice] = useState(false);

  // 1-Page Checkout Form State
  const [customerName, setCustomerName] = useState('');
  const [customerMobile, setCustomerMobile] = useState('');
  const [address, setAddress] = useState('');
  const [landmark, setLandmark] = useState('');
  const [pincode, setPincode] = useState('');
  const [cityState, setCityState] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    storeSettings.codEnabled ? 'COD' : 'UPI'
  );
  const [onlineSubMethod, setOnlineSubMethod] = useState<
    'UPI' | 'Card' | 'Net Banking'
  >('UPI');
  const [utrNumber, setUtrNumber] = useState('');
  const [paymentProofUrl, setPaymentProofUrl] = useState('');
  const [paymentProofKB, setPaymentProofKB] = useState<number | null>(null);
  const [uploadingProof, setUploadingProof] = useState(false);
  const [formError, setFormError] = useState('');
  const [useWalletBalance, setUseWalletBalance] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [copiedSlip, setCopiedSlip] = useState(false);
  const [confirmedOrder, setConfirmedOrder] = useState<StoreOrder | null>(null);

  // Auto-captured Customer Order GPS Location State
  const [customerLat, setCustomerLat] = useState<number | null>(null);
  const [customerLng, setCustomerLng] = useState<number | null>(null);
  const [detectedAreaLabel, setDetectedAreaLabel] = useState('');
  const [locationStatus, setLocationStatus] = useState<
    'idle' | 'detecting' | 'captured' | 'denied' | 'unsupported'
  >('idle');
  const [locationMessage, setLocationMessage] = useState('');
  const [isSubmittingOrder, setIsSubmittingOrder] = useState(false);
  const [submitStatusLabel, setSubmitStatusLabel] = useState('');
  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean | null>(
    null
  );

  useEffect(() => {
    if (!isOpen || step !== 'checkout') return;
    let cancelled = false;
    void fetch('/api/razorpay/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (!cancelled) {
          setRazorpayConfigured(Boolean(data?.configured));
        }
      })
      .catch(() => {
        if (!cancelled) setRazorpayConfigured(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, step]);

  const requestCustomerGps = (
    timeoutMs = 7000,
    isAuto = false
  ): Promise<{ lat: number; lng: number } | null> => {
    return new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        setLocationStatus('unsupported');
        if (!isAuto) {
          setLocationMessage(
            'GPS is not supported on this browser. Your City, Area & Pincode will still be saved.'
          );
        }
        resolve(null);
        return;
      }

      setLocationStatus('detecting');
      if (!isAuto) {
        setLocationMessage('Detecting your exact GPS location...');
      }

      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const lat = Number(pos.coords.latitude.toFixed(6));
          const lng = Number(pos.coords.longitude.toFixed(6));
          setCustomerLat(lat);
          setCustomerLng(lng);
          setLocationStatus('captured');
          setLocationMessage(`GPS Pinned: ${lat.toFixed(5)}, ${lng.toFixed(5)}`);

          // Optional best-effort reverse geocode to enrich area/city/pincode
          void fetch(
            `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}`,
            { headers: { Accept: 'application/json' } }
          )
            .then((r) => (r.ok ? r.json() : null))
            .then((geo) => {
              const a = geo?.address;
              if (!a) return;
              const area =
                a.suburb ||
                a.neighbourhood ||
                a.village ||
                a.town ||
                a.city_district ||
                '';
              const city =
                a.city || a.town || a.county || a.state_district || '';
              const state = a.state || '';
              const pin =
                typeof a.postcode === 'string'
                  ? a.postcode.replace(/\D/g, '').slice(0, 6)
                  : '';

              const areaParts = [area, city, state].filter(
                (v, i, arr) => Boolean(v) && arr.indexOf(v) === i
              );
              if (areaParts.length > 0) {
                setDetectedAreaLabel(areaParts.join(', '));
              }
              if (pin.length === 6) {
                setPincode((prev) => (prev.trim() ? prev : pin));
              }
              if (city || state) {
                const cs = [city, state].filter(Boolean).join(', ');
                setCityState((prev) => (prev.trim() ? prev : cs));
              }
              if (area) {
                setLandmark((prev) => (prev.trim() ? prev : area));
              }
            })
            .catch(() => {
              // Ignore reverse-geocode failure; coordinates remain captured
            });

          resolve({ lat, lng });
        },
        (err) => {
          setLocationStatus('denied');
          if (!isAuto) {
            setLocationMessage(
              err.code === 1
                ? 'Location permission denied. Allow location in browser or continue with your entered address.'
                : 'Could not lock GPS signal right now. Your entered City, Area & Pincode will still be saved.'
            );
          }
          resolve(null);
        },
        {
          enableHighAccuracy: true,
          timeout: timeoutMs,
          maximumAge: 60000,
        }
      );
    });
  };

  useEffect(() => {
    if (
      isOpen &&
      step === 'checkout' &&
      customerLat === null &&
      locationStatus === 'idle'
    ) {
      void requestCustomerGps(6000, true);
    }
  }, [isOpen, step, customerLat, locationStatus]);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        ADDRESS_BOOK_KEY,
        JSON.stringify(savedAddresses)
      );
    } catch {
      // Ignore storage quota errors
    }
  }, [savedAddresses]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const totalMrp = items.reduce((sum, item) => {
    const vp = resolveVariantPricing(
      item.product,
      item.selectedColor,
      item.selectedSize
    );
    return sum + Math.max(vp.mrp, vp.price) * item.quantity;
  }, 0);
  const subtotal = items.reduce((sum, item) => {
    const vp = resolveVariantPricing(
      item.product,
      item.selectedColor,
      item.selectedSize
    );
    return sum + vp.price * item.quantity;
  }, 0);
  const productDiscount = Math.max(0, totalMrp - subtotal);

  // Silent Abandoned Cart capture when customer enters Phone/Name in Checkout without completing order
  useEffect(() => {
    if (!onSaveAbandonedCart) return;
    if (step === 'confirmed' || confirmedOrder || items.length === 0) return;

    const cleanDigits = customerMobile.replace(/\D/g, '').slice(-10);
    const cleanName = customerName.trim();
    if (cleanDigits.length < 10) return;

    const cartItemsPayload: AbandonedCartItem[] = items.map((item) => {
      const vp = resolveVariantPricing(
        item.product,
        item.selectedColor,
        item.selectedSize
      );
      const colorObj = item.product.colors?.find(
        (c) =>
          c.name.trim().toLowerCase() ===
          (item.selectedColor || '').trim().toLowerCase()
      );
      const thumb =
        colorObj?.photos?.[0]?.url ||
        colorObj?.image ||
        item.product.colors?.[0]?.photos?.[0]?.url ||
        item.product.image ||
        item.product.images?.[0];
      return {
        productId: item.product.id,
        title: item.product.title,
        image: thumb,
        selectedColor: item.selectedColor,
        selectedSize: item.selectedSize,
        quantity: item.quantity,
        unitPrice: vp.price,
        lineTotal: vp.price * item.quantity,
      };
    });

    const sig = JSON.stringify({
      mobile: cleanDigits,
      name: cleanName,
      total: subtotal,
      items: cartItemsPayload.map((i) => `${i.productId}:${i.selectedSize}:${i.quantity}`),
    });
    if (sig === lastAbandonedSigRef.current) return;

    const timer = window.setTimeout(() => {
      lastAbandonedSigRef.current = sig;
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      onSaveAbandonedCart({
        id: `cart-${cleanDigits}`,
        customerName: cleanName || 'Customer',
        customerMobile: cleanDigits,
        items: cartItemsPayload,
        cartTotal: subtotal,
        updatedAt: nowLabel,
        updatedTimestamp: Date.now(),
        status: 'Pending',
      });
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [
    items,
    subtotal,
    customerName,
    customerMobile,
    step,
    confirmedOrder,
    onSaveAbandonedCart,
  ]);

  const enabledCoupons = storeSettings.featureFlags.couponsEnabled
    ? (storeSettings.coupons || []).filter((c) => c.enabled !== false)
    : [];

  const activeCoupon = enabledCoupons.find((c) => c.code === appliedCouponCode);
  let couponDiscount = 0;
  if (activeCoupon && subtotal >= activeCoupon.minOrder) {
    if (activeCoupon.type === 'percent') {
      const pct = Math.round((subtotal * activeCoupon.value) / 100);
      couponDiscount = activeCoupon.maxDiscount
        ? Math.min(pct, activeCoupon.maxDiscount)
        : pct;
    } else {
      couponDiscount = activeCoupon.value;
    }
  }

  const netAfterCoupon = Math.max(0, subtotal - couponDiscount);
  const storewideFreeDelivery = isStoreAllDeliveryFree(storeSettings);
  const freeThreshold = Math.max(0, storeSettings.freeDeliveryThreshold);
  const deliveryCharge =
    items.length === 0
      ? 0
      : calculateStoreDeliveryCharge(netAfterCoupon, storeSettings);

  // Scalable Delivery Area & Pincode Checker (Kasganj 207123 local default / All India toggle)
  const evaluatePincode = (rawPin: string) =>
    evaluateCheckoutPincode(rawPin, storeSettings);

  const cartPinStatus = evaluatePincode(checkedPin);
  const checkoutPinStatus = evaluatePincode(pincode);

  // Feature 37: COD Rules (min order, pincode COD flag, extra COD fee)
  const codMinOrder = Math.max(0, storeSettings.codMinOrder || 0);
  const meetsCodMinOrder = netAfterCoupon >= codMinOrder;
  const pinAllowsCod = checkoutPinStatus ? checkoutPinStatus.codAllowed : true;
  const codAllowedNow =
    storeSettings.codEnabled && meetsCodMinOrder && pinAllowsCod;

  useEffect(() => {
    if (paymentMethod === 'COD' && !codAllowedNow && storeSettings.upiEnabled) {
      setPaymentMethod('UPI');
    } else if (
      paymentMethod === 'UPI' &&
      !storeSettings.upiEnabled &&
      codAllowedNow
    ) {
      setPaymentMethod('COD');
    }
  }, [codAllowedNow, storeSettings.upiEnabled, paymentMethod]);

  const activeWalletMobile =
    normalizeTenDigitMobile(customerMobile) ||
    normalizeTenDigitMobile(savedCustomerMobiles[0] || '') ||
    normalizeTenDigitMobile(savedAddresses[0]?.customerMobile || '');
  const availableWalletBalance =
    activeWalletMobile.length === 10
      ? Math.max(0, customerWallets[activeWalletMobile]?.balance || 0)
      : 0;

  useEffect(() => {
    if (availableWalletBalance <= 0 && useWalletBalance) {
      setUseWalletBalance(false);
    }
  }, [availableWalletBalance, useWalletBalance]);

  if (!isOpen) return null;

  const basePayableWithoutCod = netAfterCoupon + deliveryCharge;
  const rawCodFee =
    items.length > 0 && paymentMethod === 'COD' && codAllowedNow
      ? Math.max(0, storeSettings.codFee || 0)
      : 0;
  const walletCoversFullWithoutCod =
    useWalletBalance &&
    availableWalletBalance > 0 &&
    availableWalletBalance >= basePayableWithoutCod;
  const codFee = walletCoversFullWithoutCod ? 0 : rawCodFee;
  const totalBeforeWallet = basePayableWithoutCod + codFee;
  const walletUsedAmount =
    useWalletBalance && availableWalletBalance > 0
      ? Math.min(availableWalletBalance, totalBeforeWallet)
      : 0;
  const grandTotal = Math.max(0, totalBeforeWallet - walletUsedAmount);
  const totalSavings = productDiscount + couponDiscount;
  const amountForFreeDelivery = storewideFreeDelivery
    ? 0
    : Math.max(0, freeThreshold - netAfterCoupon);
  const freeProgressPercent =
    storewideFreeDelivery || freeThreshold <= 0
      ? 100
      : Math.min(100, Math.round((netAfterCoupon / freeThreshold) * 100));

  const cleanUpiId = storeSettings.upiId || '8077113919@upi';
  const shopName = storeSettings.shopName?.trim() || 'Pankaj Mega Mart';
  const orderPrefix =
    (storeSettings.orderIdPrefix || 'PMM')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 8) || 'PMM';
  const previewOrderId = `#${orderPrefix}${nextOrderNumber}`;
  const upiQuery = `pa=${encodeURIComponent(cleanUpiId)}&pn=${encodeURIComponent(
    shopName
  )}&am=${grandTotal}&cu=INR&tn=${encodeURIComponent(
    `${shopName} Order ${previewOrderId}`
  )}`;
  const upiUri = `upi://pay?${upiQuery}`;

  // Feature 35: Direct UPI App Deep Links
  const upiAppLinks = [
    {
      name: 'PhonePe',
      href: `phonepe://pay?${upiQuery}`,
      colorClass: 'bg-[#5F259F] text-white hover:opacity-95',
    },
    {
      name: 'GPay',
      href: `tez://upi/pay?${upiQuery}`,
      colorClass: 'bg-[#1A73E8] text-white hover:opacity-95',
    },
    {
      name: 'Paytm',
      href: `paytmmp://pay?${upiQuery}`,
      colorClass: 'bg-[#00BAF2] text-[#002970] hover:opacity-95',
    },
    {
      name: 'BHIM / UPI',
      href: upiUri,
      colorClass: 'bg-[#3E2723] text-[#FACC15] hover:opacity-95',
    },
  ];

  const handleApplyCoupon = (codeToApply?: string) => {
    const clean = (codeToApply ?? couponInput).trim().toUpperCase();
    setCouponError('');
    if (!clean) return;
    const found = enabledCoupons.find((c) => c.code.toUpperCase() === clean);
    if (!found) {
      const sample = enabledCoupons
        .slice(0, 2)
        .map((c) => c.code)
        .join(' or ');
      setCouponError(
        sample
          ? `Invalid or inactive coupon. Try ${sample}.`
          : 'No active coupons available right now.'
      );
      return;
    }
    if (subtotal < found.minOrder) {
      setCouponError(
        `${found.code} requires minimum cart value of ${formatINR(found.minOrder)}.`
      );
      return;
    }
    setAppliedCouponCode(found.code);
    setCouponInput(found.code);
  };

  const handleCopyUpi = () => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(cleanUpiId).catch(() => {});
    }
    setCopiedUpi(true);
    window.setTimeout(() => setCopiedUpi(false), 1800);
  };

  // Feature 34: Save & Select Saved Addresses
  const handleSaveCurrentAddress = () => {
    const cleanName = customerName.trim();
    const cleanMobile = customerMobile.replace(/\D/g, '');
    const cleanMob10 = normalizeTenDigitMobile(cleanMobile);
    const cleanAddr = address.trim();
    const cleanPin = pincode.replace(/\D/g, '');
    const cleanCity = cityState.trim();
    if (cleanMobile.length > 0 && isFakeOrInvalidIndianMobile(cleanMobile)) {
      void dispatchAiSecurityAlert(
        {
          role: 'customer',
          name: cleanName || 'Customer',
          mobile: cleanMobile,
          reason: 'एड्रेस बुक में नकली / अमान्य मोबाइल नंबर दर्ज किया गया',
          details: `Entered mobile: ${cleanMobile} | Pincode: ${cleanPin || 'N/A'}`,
          severity: 'warning',
          cooldownKey: `cust_fake_addr_${cleanMobile}`,
        },
        storeSettings
      );
    }
    const blockedList = (storeSettings.blockedCustomerMobiles || []).map((m) =>
      normalizeTenDigitMobile(m)
    );
    if (cleanMob10.length === 10 && blockedList.includes(cleanMob10)) {
      setFormError(
        `🚫 एडमिन द्वारा आपका खाता बंद कर दिया गया है (+91 ${cleanMob10})।`
      );
      return;
    }
    if (!cleanName || cleanMobile.length !== 10 || !cleanAddr || cleanPin.length !== 6) {
      setFormError(
        'Fill Name, 10-digit Mobile, Address & 6-digit Pincode to save in Address Book.'
      );
      return;
    }
    setFormError('');
    const newAddr: SavedAddress = {
      id: `addr-${Date.now()}`,
      label: addressLabel,
      customerName: cleanName,
      customerMobile: cleanMobile,
      address: cleanAddr,
      landmark: landmark.trim(),
      pincode: cleanPin,
      cityState: cleanCity,
    };
    setSavedAddresses((prev) => [
      newAddr,
      ...prev.filter(
        (a) =>
          !(
            a.label === newAddr.label &&
            a.pincode === newAddr.pincode &&
            a.address === newAddr.address
          )
      ),
    ]);
    setAddressSavedNotice(true);
    window.setTimeout(() => setAddressSavedNotice(false), 2000);
  };

  const handleApplySavedAddress = (saved: SavedAddress) => {
    setCustomerName(saved.customerName);
    setCustomerMobile(saved.customerMobile);
    setAddress(saved.address);
    setLandmark(saved.landmark || '');
    setPincode(saved.pincode);
    setCityState(saved.cityState);
    if (
      saved.label === 'Home' ||
      saved.label === 'Shop' ||
      saved.label === 'Family'
    ) {
      setAddressLabel(saved.label);
    }
    setFormError('');
  };

  const handleDeleteSavedAddress = (id: string) => {
    setSavedAddresses((prev) => prev.filter((a) => a.id !== id));
  };

  // Feature 36: Compressed Payment Screenshot Upload (<150KB)
  const handleProofFileChange = async (file: File | undefined) => {
    if (!file) return;
    setUploadingProof(true);
    setFormError('');
    try {
      const result = await compressFileUnder150KB(file);
      setPaymentProofUrl(result.dataUrl);
      setPaymentProofKB(result.bytes);
    } catch {
      setFormError('Could not process payment screenshot. Please try another image.');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingOrder) return;
    unlockOrderAudio();
    setFormError('');

    const cleanName = customerName.trim();
    const cleanMobile = customerMobile.replace(/\D/g, '');
    const cleanMob10 = normalizeTenDigitMobile(cleanMobile);
    const cleanAddress = address.trim();
    const cleanLandmark = landmark.trim();
    const cleanPincode = pincode.replace(/\D/g, '');
    const cleanCityState = cityState.trim();
    const cleanUtr = utrNumber.trim();

    if (cleanName.length < 2) {
      setFormError('Please enter your full name.');
      return;
    }
    if (!INDIAN_MOBILE_REGEX.test(cleanMobile) || isFakeOrInvalidIndianMobile(cleanMobile)) {
      void dispatchAiSecurityAlert(
        {
          role: 'customer',
          name: cleanName || 'Guest Customer',
          mobile: cleanMobile || customerMobile || 'Invalid',
          reason: 'चेकआउट पर नकली / अमान्य मोबाइल नंबर दर्ज करने का प्रयास',
          details: `Order Cart Total: ₹${grandTotal} | Entered: ${cleanMobile || customerMobile} | Address: ${cleanAddress.slice(0, 60)}`,
          severity: 'high',
          cooldownKey: `cust_fake_checkout_${cleanMobile || customerMobile}`,
        },
        storeSettings
      );
      setFormError(
        'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.'
      );
      return;
    }
    const blockedCustomerMobiles = (
      storeSettings.blockedCustomerMobiles || []
    ).map((m) => normalizeTenDigitMobile(m));
    if (blockedCustomerMobiles.includes(cleanMob10)) {
      setFormError(
        `🚫 एडमिन द्वारा आपका खाता बंद कर दिया गया है (+91 ${cleanMob10})। सहायता के लिए स्टोर ओनर से संपर्क करें।`
      );
      return;
    }
    if (cleanAddress.length < 6) {
      setFormError('Please enter your complete delivery address.');
      return;
    }
    if (cleanPincode.length !== 6) {
      setFormError('Please enter a valid 6-digit Indian pincode.');
      return;
    }
    const pinEval = evaluatePincode(cleanPincode);
    if (!pinEval || !pinEval.serviceable) {
      setFormError(
        pinEval?.message ||
          'Sorry, we currently deliver only in Kasganj (207123) / क्षमा करें, अभी हम केवल कासगंज (207123) में ही डिलीवरी कर रहे हैं।'
      );
      return;
    }
    if (cleanCityState.length < 2) {
      setFormError('Please enter your City and State.');
      return;
    }

    // Live inventory protection before payment or order creation
    const liveCatalog =
      products && products.length > 0
        ? products
        : items.map((i) => i.product);
    const stockValidation = validateCartStockBeforeCheckout(items, liveCatalog);
    if (!stockValidation.ok) {
      setFormError(stockValidation.error);
      return;
    }

    if (grandTotal > 0 && paymentMethod === 'COD' && !codAllowedNow) {
      setFormError(
        !meetsCodMinOrder
          ? `COD requires a minimum order of ${formatINR(codMinOrder)}.`
          : 'COD is not available for this pincode. Please pay online.'
      );
      return;
    }

    const useAutomatedRazorpay =
      grandTotal > 0 &&
      paymentMethod === 'UPI' &&
      razorpayConfigured !== false;

    if (grandTotal > 0 && paymentMethod === 'UPI' && !useAutomatedRazorpay) {
      const hasProof =
        storeSettings.featureFlags.paymentProofUpload &&
        Boolean(paymentProofUrl);
      if (cleanUtr.length < 6 && !hasProof) {
        setFormError(
          storeSettings.featureFlags.paymentProofUpload
            ? 'Please enter your UPI UTR / Transaction ID or upload a payment screenshot.'
            : 'Please enter your UPI Transaction Reference / UTR number.'
        );
        return;
      }
    }

    setIsSubmittingOrder(true);
    setSubmitStatusLabel(
      useAutomatedRazorpay
        ? 'Connecting to Razorpay Secure Checkout...'
        : 'Capturing Location & Placing Order...'
    );

    let finalLat = customerLat;
    let finalLng = customerLng;
    if (
      (finalLat === null || finalLng === null) &&
      locationStatus !== 'denied' &&
      locationStatus !== 'unsupported'
    ) {
      const quickCoords = await requestCustomerGps(2500, true);
      if (quickCoords) {
        finalLat = quickCoords.lat;
        finalLng = quickCoords.lng;
      }
    }

    const areaSnippet =
      detectedAreaLabel ||
      cleanLandmark ||
      cleanAddress.split(',')[0]?.trim() ||
      '';
    const baseLocationParts = [
      areaSnippet,
      cleanCityState,
      cleanPincode ? `PIN ${cleanPincode}` : '',
    ].filter(
      (part, idx, arr) =>
        Boolean(part) &&
        arr.findIndex((x) => x.toLowerCase() === part.toLowerCase()) === idx
    );
    const orderLocationLabel = baseLocationParts.join(', ');
    const orderId = `#${orderPrefix}${nextOrderNumber}`;

    const finalizeAndSaveOrder = (paymentInfo?: {
      paymentStatus: 'Paid' | 'Pending' | 'COD';
      razorpayPaymentId?: string;
      razorpayOrderId?: string;
      utrNumber?: string;
    }) => {
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });

      const orderItems: OrderItem[] = items.map((item) => {
        const eff = getEffectiveProductReplacement(item.product, storeSettings);
        const vp = resolveVariantPricing(
          item.product,
          item.selectedColor,
          item.selectedSize
        );
        const colorObj = item.product.colors?.find(
          (c) =>
            c.name.trim().toLowerCase() ===
            (item.selectedColor || '').trim().toLowerCase()
        );
        const bestPhoto =
          colorObj?.photos?.[0]?.url ||
          colorObj?.image ||
          item.product.colors?.[0]?.photos?.[0]?.url ||
          item.product.colors?.[0]?.image ||
          item.product.image ||
          item.product.images?.[0];
        return {
          id: item.key,
          productId: item.product.id,
          title: item.product.title,
          brand: item.product.brand,
          image: bestPhoto,
          selectedSize: item.selectedSize,
          selectedColor: item.selectedColor,
          quantity: item.quantity,
          unitPrice: vp.price,
          lineTotal: vp.price * item.quantity,
          replacementPolicyLabel: eff.label,
          replacementEligible: eff.enabled,
          replacementDays: eff.days,
          ...(item.product.sellerId
            ? {
                sellerId: item.product.sellerId,
                sellerShopName: item.product.sellerShopName,
                sellerShopAddress: item.product.sellerShopAddress,
                sellerCommissionPercent: item.product.sellerCommissionPercent,
              }
            : {}),
        };
      });

      const anyEligible = orderItems.some((it) => it.replacementEligible);
      const allSameLabel =
        orderItems.length > 0 &&
        orderItems.every(
          (it) =>
            it.replacementPolicyLabel === orderItems[0].replacementPolicyLabel
        );
      const maxEligibleDays = orderItems.reduce(
        (max, it) =>
          it.replacementEligible ? Math.max(max, it.replacementDays || 0) : max,
        0
      );
      const policySnapshot = allSameLabel
        ? orderItems[0].replacementPolicyLabel
        : anyEligible
          ? `${maxEligibleDays}-Day Replacement (Selected Items)`
          : storeSettings.noReplacementLabel || 'No Replacement';

      const resolvedPaymentStatus =
        paymentInfo?.paymentStatus ||
        (grandTotal === 0 && walletUsedAmount > 0
          ? 'Paid'
          : paymentMethod === 'COD'
            ? 'COD'
            : 'Pending');

      const newOrder: StoreOrder = {
        orderId,
        createdAt: nowLabel,
        createdTimestamp: Date.now(),
        customerName: cleanName,
        customerMobile: cleanMobile,
        address: cleanAddress,
        landmark: cleanLandmark || undefined,
        cityState: cleanCityState,
        pincode: cleanPincode,
        paymentMethod,
        paymentSubMethod:
          grandTotal === 0 && walletUsedAmount > 0
            ? 'Wallet'
            : paymentMethod === 'COD'
              ? 'COD'
              : onlineSubMethod,
        paymentStatus: resolvedPaymentStatus,
        razorpayPaymentId: paymentInfo?.razorpayPaymentId,
        razorpayOrderId: paymentInfo?.razorpayOrderId,
        utrNumber:
          paymentInfo?.utrNumber ??
          (grandTotal === 0 && walletUsedAmount > 0
            ? 'WALLET'
            : paymentMethod === 'UPI'
              ? cleanUtr
              : ''),
        paymentProofUrl:
          paymentMethod === 'UPI' && paymentProofUrl && !paymentInfo?.razorpayPaymentId
            ? paymentProofUrl
            : undefined,
        items: orderItems,
        totalMrp,
        totalSavings,
        subtotal,
        couponCode: couponDiscount > 0 ? appliedCouponCode : '',
        couponDiscount,
        deliveryCharge,
        codFee,
        ...(walletUsedAmount > 0 ? { walletUsedAmount } : {}),
        grandTotal,
        status: 'Order Placed',
        updatedAt: nowLabel,
        whatsappMessage: '',
        policySnapshot,
        replacementEligible: anyEligible,
        replacementDays: anyEligible ? maxEligibleDays : 0,
        customerLat: finalLat ?? undefined,
        customerLng: finalLng ?? undefined,
        orderLocationLabel: orderLocationLabel || undefined,
        deliveryOtp: generateDeliveryOtp(),
      };

      newOrder.whatsappMessage = buildWhatsAppMessage(
        newOrder,
        cleanUpiId,
        shopName
      );

      setConfirmedOrder(newOrder);
      onOrderPlaced(newOrder);
      onClearAbandonedCart?.(cleanMobile);
      lastAbandonedSigRef.current = '';
      onClearCart();
      setAppliedCouponCode('');
      setCouponInput('');
      setUtrNumber('');
      setPaymentProofUrl('');
      setPaymentProofKB(null);
      setUseWalletBalance(false);
      setIsSubmittingOrder(false);
      setSubmitStatusLabel('');
      onChangeStep('confirmed');
    };

    if (useAutomatedRazorpay) {
      try {
        const createRes = await fetch('/api/razorpay/create-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amountInRupees: grandTotal,
            receipt: orderId.replace(/[^A-Za-z0-9_-]/g, ''),
            customerName: cleanName,
            customerPhone: cleanMobile,
          }),
        });
        const createJson = (await createRes.json().catch(() => null)) as {
          ok?: boolean;
          order_id?: string;
          amount?: number;
          currency?: string;
          key_id?: string;
          error?: string;
        } | null;

        if (!createRes.ok || !createJson?.ok || !createJson.order_id || !createJson.key_id) {
          if (createRes.status === 503) {
            setRazorpayConfigured(false);
          }
          setFormError(
            createJson?.error ||
              'Could not initialize Razorpay checkout. Please try again or choose Cash on Delivery.'
          );
          setIsSubmittingOrder(false);
          setSubmitStatusLabel('');
          return;
        }

        const scriptReady = await loadRazorpayCheckoutScript();
        const RazorpayCtor = (
          window as unknown as { Razorpay?: RazorpayConstructor }
        ).Razorpay;

        if (!scriptReady || !RazorpayCtor) {
          setFormError(
            'Could not load Razorpay Checkout script. Please check your internet connection or use Cash on Delivery.'
          );
          setIsSubmittingOrder(false);
          setSubmitStatusLabel('');
          return;
        }

        const rzp = new RazorpayCtor({
          key: createJson.key_id,
          amount: createJson.amount || Math.round(grandTotal * 100),
          currency: createJson.currency || 'INR',
          name: shopName || 'Pankaj Mega Mart',
          description: `Order ${orderId} — ${shopName}`,
          order_id: createJson.order_id,
          prefill: {
            name: cleanName,
            contact: cleanMobile,
          },
          notes: {
            orderId,
            pincode: cleanPincode,
          },
          theme: {
            color: '#D81B60',
          },
          handler: async (paymentResponse: RazorpayHandlerResponse) => {
            setSubmitStatusLabel('Verifying Payment Signature...');
            try {
              const verifyRes = await fetch('/api/razorpay/verify-payment', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  razorpay_order_id: paymentResponse.razorpay_order_id,
                  razorpay_payment_id: paymentResponse.razorpay_payment_id,
                  razorpay_signature: paymentResponse.razorpay_signature,
                }),
              });
              const verifyJson = (await verifyRes.json().catch(() => null)) as {
                ok?: boolean;
                verified?: boolean;
                error?: string;
              } | null;

              if (!verifyRes.ok || !verifyJson?.verified) {
                setFormError(
                  verifyJson?.error ||
                    'Payment signature verification failed. Order was not saved. Please contact customer support with your payment reference.'
                );
                setIsSubmittingOrder(false);
                setSubmitStatusLabel('');
                return;
              }

              finalizeAndSaveOrder({
                paymentStatus: 'Paid',
                razorpayPaymentId: paymentResponse.razorpay_payment_id,
                razorpayOrderId: paymentResponse.razorpay_order_id,
                utrNumber: paymentResponse.razorpay_payment_id,
              });
            } catch {
              setFormError(
                'Network error while verifying payment. Please contact store support before retrying.'
              );
              setIsSubmittingOrder(false);
              setSubmitStatusLabel('');
            }
          },
          modal: {
            ondismiss: () => {
              setFormError(
                'Payment window closed before completion. Order was not placed.'
              );
              setIsSubmittingOrder(false);
              setSubmitStatusLabel('');
            },
          },
        });

        rzp.on('payment.failed', (resp) => {
          setFormError(
            resp?.error?.description
              ? `Payment failed: ${resp.error.description}`
              : 'Online payment failed. Please retry or choose Cash on Delivery.'
          );
          setIsSubmittingOrder(false);
          setSubmitStatusLabel('');
        });

        rzp.open();
        return;
      } catch {
        setFormError(
          'Could not connect to payment server. Please try again or choose Cash on Delivery.'
        );
        setIsSubmittingOrder(false);
        setSubmitStatusLabel('');
        return;
      }
    }

    finalizeAndSaveOrder({
      paymentStatus:
        grandTotal === 0 && walletUsedAmount > 0
          ? 'Paid'
          : paymentMethod === 'COD'
            ? 'COD'
            : 'Pending',
      utrNumber:
        grandTotal === 0 && walletUsedAmount > 0
          ? 'WALLET'
          : paymentMethod === 'UPI'
            ? cleanUtr
            : '',
    });
  };

  const whatsappHref = confirmedOrder
    ? `https://wa.me/${getWhatsappOrderNumber91(storeSettings)}?text=${encodeURIComponent(confirmedOrder.whatsappMessage)}`
    : '#';

  // Reusable Coupon Box (Feature 31 — shown in both Cart & Checkout)
  const renderCouponBox = (inputId: string) => {
    if (!storeSettings.featureFlags.couponsEnabled) return null;
    return (
      <div className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6]">
        <label
          htmlFor={inputId}
          className="text-xs font-bold text-[#3E2723] flex items-center gap-1.5 mb-2"
        >
          <Tag className="w-3.5 h-3.5 text-[#5D4037]" />
          <span>Apply Coupon Code</span>
        </label>

        <div className="flex gap-2">
          <input
            id={inputId}
            type="text"
            value={couponInput}
            onChange={(e) => {
              setCouponInput(e.target.value.toUpperCase());
              setCouponError('');
            }}
            placeholder="Enter coupon code"
            className="flex-1 h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs sm:text-sm uppercase font-semibold text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
          />
          {appliedCouponCode ? (
            <button
              type="button"
              onClick={() => {
                setAppliedCouponCode('');
                setCouponInput('');
                setCouponError('');
              }}
              className="h-10 px-3.5 rounded-lg border border-[#3E2723] text-[#3E2723] text-xs font-bold whitespace-nowrap"
            >
              Remove
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleApplyCoupon()}
              className="h-10 px-4 rounded-lg bg-[#3E2723] hover:bg-[#5D4037] text-[#FFFDF9] text-xs font-bold whitespace-nowrap"
            >
              Apply
            </button>
          )}
        </div>

        {couponError && (
          <p className="text-xs text-red-700 mt-1.5">{couponError}</p>
        )}

        {appliedCouponCode && couponDiscount > 0 ? (
          <p className="text-xs text-[#15803D] font-semibold mt-1.5">
            Coupon {appliedCouponCode} applied — You save{' '}
            {formatINR(couponDiscount)}!
          </p>
        ) : (
          enabledCoupons.length > 0 && (
            <div className="flex flex-wrap gap-1.5 mt-2">
              {enabledCoupons.map((c) => (
                <button
                  key={c.id || c.code}
                  type="button"
                  onClick={() => handleApplyCoupon(c.code)}
                  className="px-2 py-1 rounded bg-[#FFFDF9] border border-[#D6C9BC] hover:border-[#3E2723] text-[11px] font-semibold text-[#5D4037]"
                >
                  {c.code} · {c.label}
                </button>
              ))}
            </div>
          )
        )}
      </div>
    );
  };

  // Reusable Full Price Breakdown (Feature 32)
  const renderPriceBreakdown = () => (
    <div className="p-4 rounded-xl bg-[#FFFDF9] border border-[#E7DFD6] space-y-2 text-xs sm:text-sm tabular-nums">
      <p className="font-display font-bold text-xs uppercase tracking-wide text-[#795548] mb-1">
        Price Breakdown
      </p>
      <div className="flex justify-between text-[#5D4037]">
        <span>Total MRP</span>
        <span className="font-semibold text-[#231713]">
          {formatINR(totalMrp)}
        </span>
      </div>
      {productDiscount > 0 && (
        <div className="flex justify-between text-[#15803D]">
          <span>Discount on MRP</span>
          <span className="font-semibold">-{formatINR(productDiscount)}</span>
        </div>
      )}
      {couponDiscount > 0 && (
        <div className="flex justify-between text-[#15803D]">
          <span>Coupon ({appliedCouponCode})</span>
          <span className="font-semibold">-{formatINR(couponDiscount)}</span>
        </div>
      )}
      <div className="flex justify-between text-[#5D4037]">
        <span>Delivery Charge</span>
        <span
          className={`font-semibold ${
            deliveryCharge === 0 ? 'text-[#15803D]' : 'text-[#231713]'
          }`}
        >
          {deliveryCharge === 0 ? 'FREE' : formatINR(deliveryCharge)}
        </span>
      </div>
      {codFee > 0 && (
        <div className="flex justify-between text-[#5D4037]">
          <span>COD Handling Fee</span>
          <span className="font-semibold text-[#231713]">
            +{formatINR(codFee)}
          </span>
        </div>
      )}
      {walletUsedAmount > 0 && (
        <div className="flex justify-between text-[#15803D]">
          <span>👛 वॉलेट बैलेंस उपयोग (Wallet Applied)</span>
          <span className="font-bold">-{formatINR(walletUsedAmount)}</span>
        </div>
      )}
      <div className="pt-2.5 border-t border-[#E7DFD6] flex justify-between font-display font-bold text-base text-[#231713]">
        <span>Final Payable</span>
        <span>{formatINR(grandTotal)}</span>
      </div>
      {totalSavings > 0 && (
        <p className="text-xs font-bold text-[#15803D] bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1.5 text-center">
          You save {formatINR(totalSavings)} on this order!
        </p>
      )}
    </div>
  );

  return (
    <div
      role="region"
      aria-label="Shopping cart and checkout"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {/* Full-Screen Native Sticky Top Header */}
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-2.5 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={() => {
            if (step === 'checkout') {
              onChangeStep('cart');
            } else {
              onClose();
            }
          }}
          aria-label={step === 'checkout' ? 'Back to cart' : 'वापस जाएं / Go Back'}
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>{step === 'checkout' ? 'कार्ट पर जाएं' : 'वापस जाएं'}</span>
        </button>

        <h2 className="font-display font-extrabold text-sm sm:text-base truncate min-w-0 flex-1 text-right sm:text-center">
          {step === 'cart'
            ? `Your Cart (${items.reduce((s, i) => s + i.quantity, 0)})`
            : step === 'checkout'
              ? '1-Page Checkout'
              : 'Order Confirmed'}
        </h2>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close cart"
          className="pointer-events-auto relative z-30 hidden sm:flex min-w-[44px] min-h-[44px] w-11 h-11 rounded-xl bg-white/15 active:bg-white/25 items-center justify-center shrink-0 cursor-pointer touch-manipulation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* STEP 1: SMART SHOPPING CART */}
      {step === 'cart' && (
        <>
          <div className="flex-1 w-full max-w-2xl mx-auto px-2.5 sm:px-5 pt-4 pb-28 space-y-4 box-border overflow-x-hidden">
              {items.length === 0 ? (
                <div className="py-14 px-6 text-center rounded-2xl bg-white border border-white/30 shadow-md">
                  <div className="w-14 h-14 rounded-2xl bg-pink-50 text-[#D81B60] flex items-center justify-center mx-auto mb-3">
                    <ShoppingBag className="w-7 h-7" />
                  </div>
                  <h3 className="font-display font-bold text-base text-[#231713]">
                    Your cart is empty
                  </h3>
                  <p className="text-sm text-[#795548] mt-1 mb-5">
                    Add fashion, winter wear, footwear, or groceries to begin.
                  </p>
                  <button
                    type="button"
                    onClick={onClose}
                    className="h-11 px-5 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white font-bold text-sm"
                  >
                    Continue Shopping
                  </button>
                </div>
              ) : (
                <>
                  {/* Feature 30: Free Delivery Dynamic Progress Bar */}
                  <div className="p-3.5 rounded-xl bg-white border border-white/30 shadow-sm space-y-2">
                    <div className="flex items-center gap-2 text-xs sm:text-sm text-[#3E2723]">
                      <Truck className="w-4 h-4 text-[#15803D] shrink-0" />
                      {storewideFreeDelivery ? (
                        <span className="font-bold text-[#15803D]">
                          FREE Delivery (₹0) active across entire store!
                        </span>
                      ) : amountForFreeDelivery === 0 ? (
                        <span className="font-bold text-[#15803D]">
                          You unlocked FREE Delivery!
                        </span>
                      ) : (
                        <span>
                          Add{' '}
                          <strong className="font-bold tabular-nums">
                            {formatINR(amountForFreeDelivery)}
                          </strong>{' '}
                          more for FREE Delivery
                        </span>
                      )}
                    </div>
                    <div className="w-full h-2 rounded-full bg-[#E7DFD6] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          amountForFreeDelivery === 0
                            ? 'bg-[#15803D]'
                            : 'bg-[#3E2723]'
                        }`}
                        style={{ width: `${freeProgressPercent}%` }}
                      />
                    </div>
                  </div>

                  {/* Feature 29: Smart Cart Items with Size Switcher, Qty +/- & Remove */}
                  <div className="divide-y divide-[#E7DFD6] border border-[#E7DFD6] rounded-xl bg-[#FFFDF9] overflow-hidden">
                    {items.map((item) => (
                      <div key={item.key} className="p-3 flex gap-3">
                        <div className="w-18 h-16 rounded-lg overflow-hidden bg-slate-50 shrink-0 border border-[#E7DFD6]">
                          <ProductVisual
                            product={item.product}
                            fit="cover"
                            className="w-16 h-16"
                          />
                        </div>

                        <div className="flex-1 min-w-0">
                          <h4 className="font-semibold text-xs sm:text-sm text-[#231713] line-clamp-2 leading-snug">
                            {item.product.title}
                          </h4>

                          {/* Color & Inline Size Switcher */}
                          <div className="flex flex-wrap items-center gap-2 mt-1">
                            {item.selectedColor && (
                              <span className="text-[11px] text-[#795548]">
                                {item.selectedColor}
                              </span>
                            )}
                            {(item.product.sizes || []).length > 1 ? (
                              <label className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5D4037]">
                                <span>Size:</span>
                                <select
                                  aria-label={`Change size for ${item.product.title}`}
                                  value={item.selectedSize}
                                  onChange={(e) =>
                                    onUpdateSize(item.key, e.target.value)
                                  }
                                  className="h-6 px-1.5 rounded border border-[#D6C9BC] bg-[#F7F3EE] text-[11px] font-bold text-[#231713]"
                                >
                                  {(item.product.sizes || []).map((sz) => (
                                    <option key={sz} value={sz}>
                                      {sz}
                                    </option>
                                  ))}
                                </select>
                              </label>
                            ) : (
                              <span className="text-[11px] text-[#795548]">
                                · {item.selectedSize}
                              </span>
                            )}
                          </div>
                          {(() => {
                            const eff = getEffectiveProductReplacement(
                              item.product,
                              storeSettings
                            );
                            return (
                              <span
                                className={`inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                  eff.enabled
                                    ? 'bg-emerald-50 text-[#15803D]'
                                    : 'bg-amber-50 text-amber-800'
                                }`}
                              >
                                {eff.enabled ? (
                                  <ShieldCheck className="w-3 h-3" />
                                ) : (
                                  <ShieldAlert className="w-3 h-3" />
                                )}
                                <span>{eff.label}</span>
                              </span>
                            );
                          })()}

                          <div className="mt-2 flex items-center justify-between gap-2">
                            {(() => {
                              const vp = resolveVariantPricing(
                                item.product,
                                item.selectedColor,
                                item.selectedSize
                              );
                              return (
                                <div className="flex items-baseline gap-1.5 tabular-nums">
                                  <span className="font-bold text-sm text-[#231713]">
                                    {formatINR(vp.price * item.quantity)}
                                  </span>
                                  {vp.mrp > vp.price && (
                                    <span className="text-[11px] text-[#8D6E63] line-through">
                                      {formatINR(vp.mrp * item.quantity)}
                                    </span>
                                  )}
                                </div>
                              );
                            })()}

                            <div className="flex items-center gap-1.5">
                              <div className="inline-flex items-center border border-[#D6C9BC] rounded-lg bg-[#FFFDF9] overflow-hidden">
                                <button
                                  type="button"
                                  aria-label="Decrease quantity"
                                  onClick={() => onUpdateQuantity(item.key, -1)}
                                  className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center text-[#3E2723] hover:bg-[#F7F3EE] active:bg-[#EFE7DF] cursor-pointer touch-manipulation"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="min-w-[28px] px-1 text-center text-xs sm:text-sm font-bold tabular-nums">
                                  {item.quantity}
                                </span>
                                <button
                                  type="button"
                                  data-sound="cart-add"
                                  aria-label="Increase quantity"
                                  onClick={() => onUpdateQuantity(item.key, 1)}
                                  className="min-w-[44px] min-h-[44px] w-11 h-11 flex items-center justify-center text-[#3E2723] hover:bg-[#F7F3EE] active:bg-[#EFE7DF] cursor-pointer touch-manipulation"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>

                              <button
                                type="button"
                                aria-label="Remove item"
                                onClick={() => onRemoveItem(item.key)}
                                className="p-1.5 text-[#8D6E63] hover:text-red-700"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  {/* Feature 33: Pincode Delivery Checker inside Cart */}
                  {storeSettings.featureFlags.pincodeChecker && (
                    <div className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2">
                      <p className="text-xs font-bold text-[#3E2723] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#5D4037]" />
                        <span>Check Pincode Delivery</span>
                      </p>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          inputMode="numeric"
                          maxLength={6}
                          value={cartPinInput}
                          onChange={(e) =>
                            setCartPinInput(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            )
                          }
                          placeholder="Enter 6-digit pincode"
                          className="flex-1 h-9 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-xs font-semibold tabular-nums"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            setCheckedPin(cartPinInput);
                            const res = evaluatePincode(cartPinInput);
                            if (res?.serviceable) {
                              setPincode(cartPinInput);
                              if (res.match?.city && !cityState) {
                                setCityState(res.match.city);
                              }
                            }
                          }}
                          className="h-9 px-3.5 rounded-lg bg-[#3E2723] text-[#FFFDF9] text-xs font-bold"
                        >
                          Check
                        </button>
                      </div>
                      {cartPinStatus && (
                        <p
                          className={`text-xs font-semibold ${
                            cartPinStatus.serviceable
                              ? 'text-[#15803D]'
                              : 'text-red-700'
                          }`}
                        >
                          {cartPinStatus.message}
                        </p>
                      )}
                    </div>
                  )}

                  {/* Feature 31: Coupon Code Box */}
                  {renderCouponBox('pmm-coupon-cart')}

                  {/* Feature 32: Full Price Breakdown */}
                  {renderPriceBreakdown()}

                  {/* Customer Trust Badges inside Cart */}
                  <TrustAssuranceStrip
                    variant="compact"
                    codEnabled={storeSettings.codEnabled}
                    upiEnabled={storeSettings.upiEnabled}
                  />
                </>
              )}
            </div>

          {items.length > 0 && (
            <div className="fixed bottom-0 inset-x-0 z-40 w-full max-w-full bg-[#C2185B] border-t border-white/20 px-2.5 sm:px-6 py-2.5 box-border shadow-lg">
              <div className="w-full max-w-2xl mx-auto">
                <button
                  type="button"
                  onClick={() => {
                    setFormError('');
                    window.scrollTo({ top: 0, behavior: 'auto' });
                    onChangeStep('checkout');
                  }}
                  className="pointer-events-auto relative z-30 w-full min-h-[48px] h-12 rounded-xl bg-[#FB641B] active:bg-[#EA580C] text-white font-extrabold text-sm flex items-center justify-between px-4 cursor-pointer touch-manipulation"
                >
                  <span>Proceed to Checkout</span>
                  <span className="text-[#FFE500] tabular-nums font-black">
                    {formatINR(grandTotal)}
                  </span>
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {/* STEP 2: 1-PAGE CHECKOUT */}
      {step === 'checkout' && (
        <form
          onSubmit={handleSubmitOrder}
          className="flex-1 flex flex-col w-full box-border"
        >
          <div className="flex-1 w-full max-w-2xl mx-auto px-2.5 sm:px-5 pt-4 pb-28 box-border overflow-x-hidden">
            <div className="bg-white rounded-2xl p-3.5 sm:p-5 shadow-md space-y-4">
              {formError && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 font-medium">
                  {formError}
                </div>
              )}

              {/* Feature 34: Saved Addresses (Address Book) */}
              {savedAddresses.length > 0 && (
                <div className="p-3 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2">
                  <p className="text-xs font-bold text-[#3E2723] flex items-center gap-1.5">
                    <BookmarkCheck className="w-3.5 h-3.5 text-[#5D4037]" />
                    <span>Saved Addresses (Tap to Fill)</span>
                  </p>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto">
                    {savedAddresses.map((saved) => (
                      <div
                        key={saved.id}
                        className="p-2.5 rounded-lg bg-[#FFFDF9] border border-[#E7DFD6] flex items-start justify-between gap-2"
                      >
                        <button
                          type="button"
                          onClick={() => handleApplySavedAddress(saved)}
                          className="text-left flex-1 min-w-0"
                        >
                          <div className="flex items-center gap-1.5">
                            <span className="px-1.5 py-0.5 rounded bg-[#3E2723] text-[#FACC15] text-[10px] font-bold">
                              {saved.label}
                            </span>
                            <span className="text-xs font-bold text-[#231713] truncate">
                              {saved.customerName}
                            </span>
                            <span className="text-[11px] text-[#795548] tabular-nums">
                              · {saved.customerMobile}
                            </span>
                          </div>
                          <p className="text-[11px] text-[#5D4037] truncate mt-0.5">
                            {saved.address}
                            {saved.landmark ? ` (${saved.landmark})` : ''},{' '}
                            {saved.cityState} - {saved.pincode}
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSavedAddress(saved.id)}
                          aria-label="Delete saved address"
                          className="p-1 text-[#8D6E63] hover:text-red-700 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Delivery Address Form */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm text-[#231713]">
                    Delivery Address
                  </h3>
                  <div className="flex items-center gap-1">
                    {(['Home', 'Shop', 'Family'] as const).map((lbl) => (
                      <button
                        key={lbl}
                        type="button"
                        onClick={() => setAddressLabel(lbl)}
                        className={`h-6 px-2 rounded text-[10px] font-bold border ${
                          addressLabel === lbl
                            ? 'bg-[#3E2723] text-[#FACC15] border-[#3E2723]'
                            : 'bg-[#FFFDF9] text-[#5D4037] border-[#D6C9BC]'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                {/* One-Tap GPS Delivery Location Detector */}
                <div className="p-3 rounded-xl bg-blue-50/90 border border-blue-200 space-y-2">
                  <button
                    type="button"
                    disabled={locationStatus === 'detecting'}
                    onClick={() => void requestCustomerGps(8000, false)}
                    className={`w-full h-10 px-3 rounded-lg text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 transition-colors shadow-2xs ${
                      locationStatus === 'captured'
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'bg-[#2874F0] hover:bg-[#1D5FD4] text-white'
                    }`}
                  >
                    {locationStatus === 'detecting' ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                        <span>Detecting Exact Delivery Location...</span>
                      </>
                    ) : locationStatus === 'captured' ? (
                      <>
                        <Navigation className="w-4 h-4 text-[#FFE500] shrink-0" />
                        <span>✓ Exact Delivery Location Pinned (Tap to Refresh)</span>
                      </>
                    ) : (
                      <>
                        <MapPin className="w-4 h-4 text-[#FFE500] shrink-0" />
                        <span>📍 Detect My Exact Delivery Location</span>
                      </>
                    )}
                  </button>

                  {locationStatus === 'captured' &&
                  customerLat !== null &&
                  customerLng !== null ? (
                    <p className="text-[11px] font-bold text-emerald-800 flex items-center justify-between gap-2 flex-wrap">
                      <span>
                        {detectedAreaLabel
                          ? `Area: ${detectedAreaLabel}`
                          : 'GPS Coordinates Captured'}
                      </span>
                      <span className="font-mono tabular-nums bg-white px-2 py-0.5 rounded border border-emerald-200 text-emerald-900">
                        {customerLat.toFixed(5)}, {customerLng.toFixed(5)}
                      </span>
                    </p>
                  ) : locationMessage ? (
                    <p className="text-[11px] font-semibold text-slate-700">
                      {locationMessage}
                    </p>
                  ) : (
                    <p className="text-[11px] text-slate-600">
                      Helps our delivery boy reach your doorstep faster with exact GPS coordinates.
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                    Customer Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Enter full name"
                    className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                    10-Digit Mobile Number *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    required
                    value={customerMobile}
                    onChange={(e) =>
                      setCustomerMobile(
                        e.target.value.replace(/\D/g, '').slice(0, 10)
                      )
                    }
                    placeholder="10-digit mobile number"
                    className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                    Full Delivery Address *
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="House No., Shop No., Street, Colony"
                    className="w-full p-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                    Nearby Landmark (Optional)
                  </label>
                  <input
                    type="text"
                    value={landmark}
                    onChange={(e) => setLandmark(e.target.value)}
                    placeholder="e.g. Near Bus Stand / Temple"
                    className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                      Pincode *
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      required
                      value={pincode}
                      onChange={(e) => {
                        const clean = e.target.value
                          .replace(/\D/g, '')
                          .slice(0, 6);
                        setPincode(clean);
                        const match = evaluatePincode(clean);
                        if (match?.match?.city && !cityState) {
                          setCityState(match.match.city);
                        }
                      }}
                      placeholder="6-digit PIN"
                      className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                      City / State *
                    </label>
                    <input
                      type="text"
                      required
                      value={cityState}
                      onChange={(e) => setCityState(e.target.value)}
                      placeholder="e.g. Kasganj, UP"
                      className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                    />
                  </div>
                </div>

                {checkoutPinStatus && (
                  <div
                    className={`p-2.5 rounded-xl border text-xs font-bold ${
                      checkoutPinStatus.serviceable
                        ? 'bg-emerald-50 border-emerald-200 text-[#15803D]'
                        : 'bg-red-50 border-red-300 text-red-700'
                    }`}
                  >
                    {checkoutPinStatus.message}
                  </div>
                )}

                {!checkoutPinStatus && isLocalDeliveryMode(storeSettings) && (
                  <p className="text-[11px] font-semibold text-[#795548]">
                    📍 Local Delivery Active: Enter PIN{' '}
                    <span className="font-bold text-[#231713]">
                      {storeSettings.allowedPincodesText || '207123'}
                    </span>{' '}
                    for fast Kasganj doorstep delivery.
                  </p>
                )}

                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={handleSaveCurrentAddress}
                    className="h-8 px-3 rounded-lg border border-[#3E2723] text-[#3E2723] hover:bg-[#F7F3EE] text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    <span>Save as {addressLabel} Address</span>
                  </button>
                  {addressSavedNotice && (
                    <span className="text-xs font-bold text-[#15803D]">
                      Saved ✓
                    </span>
                  )}
                </div>
              </div>

              {/* Feature 31: Coupon Code Box at Checkout */}
              {renderCouponBox('pmm-coupon-checkout')}

              {/* Customer In-App Wallet Balance Toggle at Checkout */}
              {availableWalletBalance > 0 && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <label className="flex items-start justify-between gap-3 cursor-pointer">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={useWalletBalance}
                        onChange={(e) => setUseWalletBalance(e.target.checked)}
                        className="mt-1 w-4 h-4 accent-emerald-700 rounded cursor-pointer shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs sm:text-sm font-extrabold text-emerald-950 flex items-center gap-1.5">
                          <Wallet className="w-4 h-4 text-emerald-700 shrink-0" />
                          <span>👛 वॉलेट बैलेंस इस्तेमाल करें</span>
                        </p>
                        <p className="text-[11px] font-semibold text-emerald-800 mt-0.5 tabular-nums">
                          उपलब्ध बैलेंस: <strong>{formatINR(availableWalletBalance)}</strong>
                          {useWalletBalance && walletUsedAmount > 0 && (
                            <span>
                              {' '}
                              · इस ऑर्डर में -{formatINR(walletUsedAmount)} उपयोग होगा
                            </span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded bg-white border border-emerald-300 text-emerald-800 text-[11px] font-extrabold tabular-nums shrink-0">
                      {formatINR(availableWalletBalance)}
                    </span>
                  </label>
                  {useWalletBalance && grandTotal === 0 && (
                    <p className="text-[11px] font-extrabold text-emerald-900 bg-white/85 px-2.5 py-1.5 rounded-lg border border-emerald-200">
                      ✅ पूरा ऑर्डर आपके वॉलेट बैलेंस से पे हो जाएगा (शेष देय: ₹0)!
                    </p>
                  )}
                </div>
              )}

              {/* Payment Method (Features 35, 36, 37) */}
              <div className="space-y-2.5 pt-2 border-t border-[#E7DFD6]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-bold text-sm text-[#231713]">
                    पेमेंट का तरीका चुनें (Payment Method)
                  </h3>
                  <span className="text-[11px] font-bold text-emerald-700">
                    100% सुरक्षित पेमेंट
                  </span>
                </div>

                {grandTotal === 0 && walletUsedAmount > 0 ? (
                  <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-300 text-xs sm:text-sm font-bold text-emerald-950 flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      👛 वॉलेट से पूरा भुगतान ({formatINR(walletUsedAmount)}) लागू है — किसी अतिरिक्त COD या UPI पेमेंट की आवश्यकता नहीं है।
                    </span>
                  </div>
                ) : (
                  <>
                <div className="grid grid-cols-1 gap-2.5">
                  {storeSettings.codEnabled && (
                    <button
                      type="button"
                      disabled={!codAllowedNow}
                      onClick={() => setPaymentMethod('COD')}
                      className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer disabled:opacity-55 ${
                        paymentMethod === 'COD' && codAllowedNow
                          ? 'border-[#3E2723] bg-[#F7F3EE]'
                          : 'border-[#E7DFD6] bg-[#FFFDF9]'
                      }`}
                    >
                      <Banknote className="w-5 h-5 text-[#3E2723] shrink-0" />
                      <div className="flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-bold text-[#231713]">
                            💵 सामान देखकर पैसा दें — Cash on Delivery (COD)
                          </p>
                          {(storeSettings.codFee || 0) > 0 && (
                            <span className="text-[11px] font-bold text-amber-700">
                              +{formatINR(storeSettings.codFee)} COD शुल्क
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#795548] mt-0.5">
                          {!meetsCodMinOrder
                            ? `COD केवल ${formatINR(codMinOrder)} से ऊपर के ऑर्डर पर उपलब्ध है`
                            : !pinAllowsCod
                              ? 'दर्ज पिनकोड पर COD उपलब्ध नहीं है'
                              : 'सामान घर आने पर जांचकर नकद या डिलीवरी बॉय के QR पर भुगतान करें'}
                        </p>
                      </div>
                      <span
                        className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                          paymentMethod === 'COD' && codAllowedNow
                            ? 'border-[#3E2723] bg-[#3E2723]'
                            : 'border-[#BCAAA4]'
                        }`}
                      >
                        {paymentMethod === 'COD' && codAllowedNow && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[#FACC15]" />
                        )}
                      </span>
                    </button>
                  )}

                  {storeSettings.upiEnabled && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('UPI');
                          setOnlineSubMethod('UPI');
                        }}
                        className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          paymentMethod === 'UPI' && onlineSubMethod === 'UPI'
                            ? 'border-[#3E2723] bg-[#F7F3EE]'
                            : 'border-[#E7DFD6] bg-[#FFFDF9]'
                        }`}
                      >
                        <QrCode className="w-5 h-5 text-[#3E2723] shrink-0" />
                        <div className="flex-1">
                          <p className="text-sm font-bold text-[#231713]">
                            📲 UPI / QR पेमेंट (PhonePe / GPay / Paytm)
                          </p>
                          <p className="text-xs text-[#795548] mt-0.5">
                            {razorpayConfigured !== false
                              ? 'Razorpay या किसी भी UPI ऐप से तुरंत सुरक्षित भुगतान करें'
                              : 'नीचे दिए UPI QR कोड को स्कैन करें या PhonePe / GPay से पेमेंट करके 12-अंकों का UTR डालें'}
                          </p>
                        </div>
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            paymentMethod === 'UPI' && onlineSubMethod === 'UPI'
                              ? 'border-[#3E2723] bg-[#3E2723]'
                              : 'border-[#BCAAA4]'
                          }`}
                        >
                          {paymentMethod === 'UPI' && onlineSubMethod === 'UPI' && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FACC15]" />
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('UPI');
                          setOnlineSubMethod('Card');
                        }}
                        className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          paymentMethod === 'UPI' && onlineSubMethod === 'Card'
                            ? 'border-[#3E2723] bg-[#F7F3EE]'
                            : 'border-[#E7DFD6] bg-[#FFFDF9]'
                        }`}
                      >
                        <CreditCard className="w-5 h-5 text-[#3E2723] shrink-0" />
                        <div className="flex-1">
                          <p className="text-sm font-bold text-[#231713]">
                            💳 Credit / Debit Card (कार्ड पेमेंट)
                          </p>
                          <p className="text-xs text-[#795548] mt-0.5">
                            Visa, Mastercard, RuPay Debit या Credit कार्ड से सुरक्षित भुगतान करें
                          </p>
                        </div>
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            paymentMethod === 'UPI' && onlineSubMethod === 'Card'
                              ? 'border-[#3E2723] bg-[#3E2723]'
                              : 'border-[#BCAAA4]'
                          }`}
                        >
                          {paymentMethod === 'UPI' && onlineSubMethod === 'Card' && (
                            <span className="w-1.5 h-1.5 rounded-full bg-[#FACC15]" />
                          )}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPaymentMethod('UPI');
                          setOnlineSubMethod('Net Banking');
                        }}
                        className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                          paymentMethod === 'UPI' &&
                          onlineSubMethod === 'Net Banking'
                            ? 'border-[#3E2723] bg-[#F7F3EE]'
                            : 'border-[#E7DFD6] bg-[#FFFDF9]'
                        }`}
                      >
                        <Landmark className="w-5 h-5 text-[#3E2723] shrink-0" />
                        <div className="flex-1">
                          <p className="text-sm font-bold text-[#231713]">
                            🏦 Net Banking (नेट बैंकिंग)
                          </p>
                          <p className="text-xs text-[#795548] mt-0.5">
                            SBI, HDFC, ICICI, Axis व सभी प्रमुख भारतीय बैंकों से ऑनलाइन भुगतान
                          </p>
                        </div>
                        <span
                          className={`w-4 h-4 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            paymentMethod === 'UPI' &&
                            onlineSubMethod === 'Net Banking'
                              ? 'border-[#3E2723] bg-[#3E2723]'
                              : 'border-[#BCAAA4]'
                          }`}
                        >
                          {paymentMethod === 'UPI' &&
                            onlineSubMethod === 'Net Banking' && (
                              <span className="w-1.5 h-1.5 rounded-full bg-[#FACC15]" />
                            )}
                        </span>
                      </button>
                    </>
                  )}
                </div>

                {/* COD Confirmation Call Notice */}
                {paymentMethod === 'COD' && codAllowedNow && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 space-y-1">
                    <p className="font-bold flex items-center gap-1.5 text-amber-900">
                      <PhoneCall className="w-3.5 h-3.5 shrink-0" />
                      <span>Cash on Delivery (COD) निर्देश</span>
                    </p>
                    <p className="leading-relaxed">
                      कृपया सही 10-अंकों का मोबाइल नंबर लिखें। डिस्पैच से पहले हमारी टीम ऑर्डर कन्फर्म करने के लिए कॉल कर सकती है। सामान मिलने पर ही नकद या डिलीवरी बॉय के QR कोड से भुगतान करें।
                    </p>
                  </div>
                )}

                {/* Automated Razorpay Online Payment Panel (or fallback UPI if keys not yet added) */}
                {grandTotal > 0 && paymentMethod === 'UPI' && storeSettings.upiEnabled && (
                  razorpayConfigured !== false ? (
                    <div className="p-3.5 rounded-xl bg-emerald-50/90 border border-emerald-200 space-y-2">
                      <div className="flex items-center gap-2 text-emerald-900">
                        <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                        <p className="text-xs sm:text-sm font-extrabold">
                          100% सुरक्षित Razorpay UPI / QR / कार्ड चेकआउट
                        </p>
                      </div>
                      <p className="text-xs text-emerald-900/90 leading-relaxed">
                        नीचे <strong>&ldquo;Pay Online &amp; Place Order&rdquo;</strong> दबाएं और{' '}
                        <strong>{formatINR(grandTotal)}</strong> का भुगतान GPay, PhonePe, Paytm, UPI QR या कार्ड से करें। पेमेंट होते ही ऑर्डर अपने-आप कन्फर्म हो जाएगा। ऑर्डर कैंसिल या रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पूरा पैसा वापस मिल जाता है।
                      </p>
                    </div>
                  ) : (
                    <div className="p-3.5 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-3">
                      <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-950 space-y-0.5">
                        <p className="font-extrabold">📌 UPI / QR पेमेंट करने के आसान चरण:</p>
                        <p>
                          1. नीचे दिया QR कोड स्कैन करें या PhonePe / GPay / Paytm बटन से{' '}
                          <strong>{formatINR(grandTotal)}</strong> भेजें। 2. पेमेंट के बाद मिला{' '}
                          <strong>12-अंकों का UTR / Ref नंबर</strong> डालें या स्क्रीनशॉट अपलोड करें।
                        </p>
                      </div>

                      {storeSettings.featureFlags.directUpiApps && (
                        <div className="space-y-1.5">
                          <p className="text-xs font-bold text-[#3E2723] flex items-center gap-1.5">
                            <Smartphone className="w-3.5 h-3.5 text-[#5D4037]" />
                            <span>1-टैप UPI ऐप से पेमेंट करें (One-Tap UPI)</span>
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            {upiAppLinks.map((app) => (
                              <a
                                key={app.name}
                                href={app.href}
                                className={`h-9 rounded-lg text-xs font-extrabold flex items-center justify-center transition-opacity ${app.colorClass}`}
                              >
                                Pay via {app.name}
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      <DynamicUpiQr upiUri={upiUri} amount={grandTotal} />

                      <div className="flex items-center justify-between gap-2 bg-[#FFFDF9] px-3 py-2 rounded-lg border border-[#E7DFD6]">
                        <div className="min-w-0">
                          <p className="text-[11px] text-[#795548]">
                            Store UPI ID
                          </p>
                          <p className="text-xs sm:text-sm font-bold text-[#231713] truncate">
                            {cleanUpiId}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={handleCopyUpi}
                          className="h-8 px-2.5 rounded-md bg-[#3E2723] text-[#FFFDF9] text-xs font-semibold inline-flex items-center gap-1 shrink-0"
                        >
                          {copiedUpi ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-[#FACC15]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#5D4037] mb-1">
                          UPI Transaction Reference / UTR Number{' '}
                          {storeSettings.featureFlags.paymentProofUpload
                            ? '(or upload screenshot below)'
                            : '*'}
                        </label>
                        <input
                          type="text"
                          required={
                            !(
                              storeSettings.featureFlags.paymentProofUpload &&
                              paymentProofUrl
                            )
                          }
                          value={utrNumber}
                          onChange={(e) => setUtrNumber(e.target.value)}
                          placeholder="Enter 12-digit UTR / Transaction ID"
                          className="w-full h-10 px-3 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] text-sm text-[#231713] tabular-nums focus:outline-none focus:ring-2 focus:ring-[#3E2723]"
                        />
                      </div>

                      {storeSettings.featureFlags.paymentProofUpload && (
                        <div className="space-y-2">
                          <label className="block text-xs font-semibold text-[#5D4037]">
                            Payment Screenshot Proof (Auto-compressed &lt;150KB)
                          </label>
                          {paymentProofUrl ? (
                            <div className="p-2 rounded-lg bg-[#FFFDF9] border border-[#D6C9BC] flex items-center gap-3">
                              <img
                                src={paymentProofUrl}
                                alt="Uploaded payment proof"
                                className="w-14 h-14 rounded object-cover border border-[#E7DFD6] shrink-0"
                                loading="lazy"
                                decoding="async"
                              />
                              <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-[#15803D]">
                                  Payment proof attached ✓
                                </p>
                                {paymentProofKB !== null && (
                                  <p className="text-[11px] text-[#795548] tabular-nums">
                                    Compressed: {formatKB(paymentProofKB)}
                                  </p>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setPaymentProofUrl('');
                                  setPaymentProofKB(null);
                                }}
                                className="p-1.5 text-red-700 hover:bg-red-50 rounded"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          ) : (
                            <label className="w-full h-10 px-3 rounded-lg border border-dashed border-[#8D6E63] bg-[#FFFDF9] hover:bg-[#FAF6F1] text-xs font-bold text-[#3E2723] flex items-center justify-center gap-2 cursor-pointer">
                              <ImagePlus className="w-4 h-4 text-[#5D4037]" />
                              <span>
                                {uploadingProof
                                  ? 'Compressing screenshot...'
                                  : 'Upload Payment Screenshot'}
                              </span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => {
                                  void handleProofFileChange(
                                    e.target.files?.[0]
                                  );
                                  e.target.value = '';
                                }}
                              />
                            </label>
                          )}
                        </div>
                      )}
                    </div>
                  )
                )}
                </>
                )}
              </div>

              {/* Feature 44: Replacement & 0-3 Days Refund Policy Summary at Checkout */}
              <div className="p-3 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-1.5 text-xs">
                <p className="font-bold text-[#3E2723]">
                  आसान रिटर्न और 0–3 दिन में रिफंड गारंटी (Return &amp; Refund Policy)
                </p>
                {items.map((it) => {
                  const eff = getEffectiveProductReplacement(
                    it.product,
                    storeSettings
                  );
                  return (
                    <div
                      key={it.key}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="truncate text-[#5D4037]">
                        {it.product.title}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold shrink-0 text-[10px] ${
                          eff.enabled
                            ? 'bg-emerald-100 text-[#15803D]'
                            : 'bg-amber-100 text-amber-900'
                        }`}
                      >
                        {eff.label}
                      </span>
                    </div>
                  );
                })}
                <p className="text-[11px] font-semibold text-emerald-800 pt-1">
                  🔄 रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा (सीधे बैंक/UPI या ऐप वॉलेट में)।
                </p>
              </div>

              {/* Feature 32: Full Price Breakdown at Checkout */}
              {renderPriceBreakdown()}

              {/* Customer Trust Badges at Checkout */}
              <TrustAssuranceStrip
                variant="compact"
                codEnabled={storeSettings.codEnabled}
                upiEnabled={storeSettings.upiEnabled}
              />

              {/* Google Play & Payment Gateway Checkout Legal Consent */}
              <p className="text-[11px] text-center text-[#5D4037] leading-relaxed pt-1">
                ऑर्डर करने पर आप{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegalPage?.('privacy')}
                  className="font-extrabold text-[#D81B60] underline cursor-pointer"
                >
                  Privacy Policy (गोपनीयता नीति)
                </button>
                ,{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegalPage?.('terms')}
                  className="font-extrabold text-[#D81B60] underline cursor-pointer"
                >
                  Terms &amp; Conditions
                </button>{' '}
                व{' '}
                <button
                  type="button"
                  onClick={() => onOpenLegalPage?.('refund')}
                  className="font-extrabold text-[#D81B60] underline cursor-pointer"
                >
                  Cancellation &amp; Refund Policy
                </button>{' '}
                से सहमत हैं।
              </p>
            </div>
          </div>

          <div className="fixed bottom-0 inset-x-0 z-40 w-full max-w-full bg-[#C2185B] border-t border-white/20 px-2.5 sm:px-6 py-2.5 box-border shadow-lg">
            <div className="w-full max-w-2xl mx-auto">
              <button
                type="submit"
                disabled={
                  isSubmittingOrder ||
                  Boolean(checkoutPinStatus && !checkoutPinStatus.serviceable)
                }
                className="pointer-events-auto relative z-30 w-full min-h-[48px] h-12 rounded-xl bg-white active:bg-pink-50 disabled:opacity-65 text-[#AD1457] font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation shadow-sm"
              >
                {isSubmittingOrder ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>
                      {submitStatusLabel ||
                        'Capturing Location & Placing Order...'}
                    </span>
                  </>
                ) : grandTotal === 0 && walletUsedAmount > 0 ? (
                  <span>👛 वॉलेट से ऑर्डर कन्फर्म करें · ₹0</span>
                ) : paymentMethod === 'UPI' && razorpayConfigured !== false ? (
                  <span>
                    Pay Online &amp; Place Order · {formatINR(grandTotal)}
                  </span>
                ) : (
                  <span>Place Order · {formatINR(grandTotal)}</span>
                )}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* STEP 3: ORDER CONFIRMATION + FEATURE 38 WHATSAPP SLIP */}
      {step === 'confirmed' && confirmedOrder && (
        <div className="flex-1 w-full max-w-2xl mx-auto px-2.5 sm:px-5 py-4 pb-10 flex flex-col justify-between gap-5 box-border overflow-x-hidden">
            <div className="space-y-5 rounded-2xl bg-white p-4 sm:p-6 shadow-md">
              <div className="text-center pt-2">
                <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-[#15803D] flex items-center justify-center mx-auto mb-3">
                  <CheckCircle2 className="w-8 h-8" />
                </div>
                <h3 className="font-display font-extrabold text-xl text-[#231713]">
                  Order Placed Successfully!
                </h3>
                <p className="text-sm text-[#5D4037] mt-1">
                  Order ID:{' '}
                  <strong className="font-bold text-[#3E2723] tabular-nums">
                    {confirmedOrder.orderId}
                  </strong>
                </p>
              </div>

              {confirmedOrder.deliveryOtp &&
                confirmedOrder.status !== 'Cancelled' && (
                  <div className="p-4 rounded-xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-green-700 text-white border-2 border-emerald-300 shadow-sm text-center space-y-1.5">
                    <p className="text-xs font-extrabold text-emerald-100">
                      🔐 आपका डिलीवरी OTP (Your Delivery OTP)
                    </p>
                    <div className="inline-flex items-center justify-center px-5 py-1.5 rounded-xl bg-white text-emerald-800 font-mono font-black text-2xl sm:text-3xl tracking-[0.28em] border-2 border-emerald-200 tabular-nums">
                      {confirmedOrder.deliveryOtp}
                    </div>
                    <p className="text-xs font-bold text-white leading-snug">
                      आपका डिलीवरी OTP: {confirmedOrder.deliveryOtp} — सामान लेते समय डिलीवरी बॉय को बताएं
                    </p>
                  </div>
                )}

              <div className="p-4 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] space-y-2 text-xs sm:text-sm">
                <div className="flex justify-between">
                  <span className="text-[#795548]">Customer</span>
                  <span className="font-semibold text-[#231713]">
                    {confirmedOrder.customerName}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#795548]">Mobile</span>
                  <span className="font-semibold text-[#231713] tabular-nums">
                    +91 {confirmedOrder.customerMobile}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#795548]">Payment</span>
                  <span className="font-semibold text-[#231713] text-right">
                    {confirmedOrder.grandTotal === 0 &&
                    (confirmedOrder.walletUsedAmount || 0) > 0
                      ? 'Paid via App Wallet (100% Wallet)'
                      : confirmedOrder.paymentMethod === 'UPI'
                        ? confirmedOrder.razorpayPaymentId
                          ? `Paid via Razorpay (${confirmedOrder.razorpayPaymentId})`
                          : `Online Payment${
                              confirmedOrder.utrNumber
                                ? ` (${confirmedOrder.utrNumber})`
                                : ' (Proof Uploaded)'
                            }`
                        : 'Cash on Delivery (COD)'}
                  </span>
                </div>
                {confirmedOrder.codFee && confirmedOrder.codFee > 0 ? (
                  <div className="flex justify-between">
                    <span className="text-[#795548]">COD Fee</span>
                    <span className="font-semibold text-[#231713] tabular-nums">
                      {formatINR(confirmedOrder.codFee)}
                    </span>
                  </div>
                ) : null}
                {confirmedOrder.walletUsedAmount &&
                confirmedOrder.walletUsedAmount > 0 ? (
                  <div className="flex justify-between text-[#15803D]">
                    <span>👛 वॉलेट उपयोग (Wallet Used)</span>
                    <span className="font-bold tabular-nums">
                      -{formatINR(confirmedOrder.walletUsedAmount)}
                    </span>
                  </div>
                ) : null}
                {confirmedOrder.policySnapshot && (
                  <div className="flex justify-between gap-2">
                    <span className="text-[#795548]">Policy</span>
                    <span className="font-semibold text-[#231713] text-right">
                      {confirmedOrder.policySnapshot}
                    </span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-[#E7DFD6] font-display font-bold text-[#231713] tabular-nums">
                  <span>Final Payable</span>
                  <span>{formatINR(confirmedOrder.grandTotal)}</span>
                </div>
              </div>

              <div className="space-y-2.5">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-12 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <MessageCircle className="w-5 h-5" />
                  <span>Send Formatted Order Slip on WhatsApp</span>
                </a>

                {/* Feature 42: Digital Bill / Invoice Button */}
                {storeSettings.featureFlags.invoiceDownload && (
                  <button
                    type="button"
                    onClick={() => onViewInvoice(confirmedOrder)}
                    className="w-full h-11 rounded-xl bg-[#FACC15] hover:bg-[#EAB308] text-[#2B1B17] font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
                  >
                    <FileText className="w-4 h-4" />
                    <span>Download / Print Digital Invoice</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard
                        .writeText(confirmedOrder.whatsappMessage)
                        .catch(() => {});
                    }
                    setCopiedSlip(true);
                    window.setTimeout(() => setCopiedSlip(false), 1800);
                  }}
                  className="w-full h-10 rounded-xl border border-[#D6C9BC] bg-[#FFFDF9] hover:bg-[#F7F3EE] text-[#3E2723] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
                >
                  <Copy className="w-4 h-4" />
                  <span>
                    {copiedSlip ? 'Order Slip Copied ✓' : 'Copy Order Slip'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const oid = confirmedOrder.orderId;
                    onClose();
                    onOpenTrackOrder(oid);
                  }}
                  className="w-full h-11 rounded-xl border border-[#3E2723] text-[#3E2723] hover:bg-[#F7F3EE] font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors"
                >
                  <PackageSearch className="w-4 h-4" />
                  <span>Track This Order Live</span>
                </button>

                {/* Feature 49: Quick Email Help Button (Hides Owner Personal Mobile Number) */}
                {storeSettings.featureFlags.customerHelpButtons && (
                  <a
                    href={`mailto:${storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com'}`}
                    className="w-full h-10 rounded-xl border border-[#D6C9BC] bg-[#F7F3EE] hover:bg-[#EFE7DF] text-[#3E2723] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
                  >
                    <PhoneCall className="w-4 h-4" />
                    <span>
                      Need Help?{' '}
                      {storeSettings.ownerEmail?.trim() ||
                        'pankaj8077113919@gmail.com'}
                    </span>
                  </a>
                )}
              </div>
            </div>

          <button
            type="button"
            onClick={onClose}
            className="pointer-events-auto relative z-30 w-full min-h-[48px] h-12 rounded-xl bg-white active:bg-pink-50 text-[#AD1457] font-extrabold text-sm cursor-pointer touch-manipulation shadow-sm"
          >
            Back to Store
          </button>
        </div>
      )}
    </div>
  );
};
