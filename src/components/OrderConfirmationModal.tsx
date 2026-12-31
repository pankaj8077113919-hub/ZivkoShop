import React, { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  FileText,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PhoneCall,
  ShoppingBag,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { OrderItem, Product, StoreOrder, StoreSettings } from '../types';
import { getWhatsappOrderNumber91 } from '../utils/inventory';
import { playOrderConfirmedCelebration } from '../utils/orderSuccessSound';
import { DeliveryCountdownTimer } from './DeliveryCountdownTimer';
import { ProductVisual } from './ProductVisual';

interface OrderConfirmationModalProps {
  order: StoreOrder | null;
  products: Product[];
  storeSettings: StoreSettings;
  onClose: () => void;
  onTrackLiveOrder: (orderId: string) => void;
  onViewInvoice: (order: StoreOrder) => void;
}

const CONFETTI_PIECES = [
  { left: '10%', top: '16%', color: '#FFE500', delay: '0s', size: 'w-2.5 h-2.5' },
  { left: '20%', top: '8%', color: '#34D399', delay: '0.25s', size: 'w-2 h-3' },
  { left: '32%', top: '18%', color: '#60A5FA', delay: '0.55s', size: 'w-2.5 h-2.5' },
  { left: '68%', top: '14%', color: '#FFE500', delay: '0.15s', size: 'w-3 h-2' },
  { left: '80%', top: '10%', color: '#34D399', delay: '0.4s', size: 'w-2.5 h-2.5' },
  { left: '88%', top: '22%', color: '#F472B6', delay: '0.7s', size: 'w-2 h-2.5' },
  { left: '16%', top: '34%', color: '#FB923C', delay: '0.85s', size: 'w-2 h-2' },
  { left: '84%', top: '36%', color: '#A78BFA', delay: '0.35s', size: 'w-2.5 h-2.5' },
];

function resolveItemThumb(
  item: OrderItem,
  catalog: Product[]
): { url?: string; matchedProduct?: Product } {
  const matchedProduct = catalog.find(
    (p) =>
      p.id === item.productId ||
      p.title.trim().toLowerCase() === item.title.trim().toLowerCase()
  );
  if (item.image && item.image.trim()) {
    return { url: item.image.trim(), matchedProduct };
  }
  if (matchedProduct) {
    const colorMatch = matchedProduct.colors?.find(
      (c) =>
        c.name.trim().toLowerCase() ===
        (item.selectedColor || '').trim().toLowerCase()
    );
    const url =
      colorMatch?.photos?.[0]?.url ||
      colorMatch?.image ||
      matchedProduct.colors?.[0]?.photos?.[0]?.url ||
      matchedProduct.colors?.[0]?.image ||
      matchedProduct.image ||
      matchedProduct.images?.[0];
    return { url, matchedProduct };
  }
  return {};
}

export const OrderConfirmationModal: React.FC<OrderConfirmationModalProps> = ({
  order,
  products,
  storeSettings,
  onClose,
  onTrackLiveOrder,
  onViewInvoice,
}) => {
  const [copiedSlip, setCopiedSlip] = useState(false);
  const [showConfetti, setShowConfetti] = useState(false);
  const lastCelebratedOrderIdRef = useRef<string | null>(null);
  const confettiTimerRef = useRef<number | null>(null);
  const copiedSlipTimerRef = useRef<number | null>(null);

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';

  useEffect(() => {
    return () => {
      if (confettiTimerRef.current)
        window.clearTimeout(confettiTimerRef.current);
      if (copiedSlipTimerRef.current)
        window.clearTimeout(copiedSlipTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!order) {
      lastCelebratedOrderIdRef.current = null;
      setShowConfetti(false);
      if (confettiTimerRef.current) {
        window.clearTimeout(confettiTimerRef.current);
        confettiTimerRef.current = null;
      }
      return;
    }
    if (lastCelebratedOrderIdRef.current !== order.orderId) {
      lastCelebratedOrderIdRef.current = order.orderId;
      setShowConfetti(true);
      if (confettiTimerRef.current) {
        window.clearTimeout(confettiTimerRef.current);
      }
      confettiTimerRef.current = window.setTimeout(() => {
        setShowConfetti(false);
        confettiTimerRef.current = null;
      }, 2000);
    }
  }, [order]);

  useEffect(() => {
    if (!order) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [order, onClose]);

  if (!order) return null;

  const totalItemCount = order.items.reduce(
    (sum, item) => sum + (item.quantity || 1),
    0
  );

  // Use owner-assigned countdown if present, otherwise start an instant 24h estimated countdown
  const effectiveCountdownTarget =
    order.deliveryTargetTimestamp ||
    (order.createdTimestamp || Date.now()) + 24 * 60 * 60 * 1000;
  const effectiveDurationLabel =
    order.deliveryDurationLabel || 'Estimated Dispatch';

  const isPaidViaWalletOnly =
    order.utrNumber === 'WALLET' ||
    (order.grandTotal === 0 && (order.walletUsedAmount || 0) > 0);
  const paymentLabel = isPaidViaWalletOnly
    ? 'Paid via App Wallet (100%)'
    : order.paymentMethod === 'UPI'
      ? `Online Payment (UPI)${
          order.utrNumber ? ` · UTR ${order.utrNumber}` : ''
        }`
      : 'Cash on Delivery (COD)';

  const whatsappHref = `https://wa.me/${getWhatsappOrderNumber91(
    storeSettings
  )}?text=${encodeURIComponent(order.whatsappMessage || '')}`;

  const fullAddressText = `${order.address}${
    order.landmark ? `, Near ${order.landmark}` : ''
  }, ${order.cityState} - ${order.pincode}`;

  return (
    <div
      role="region"
      aria-label={`Order Confirmed ${order.orderId}`}
      className="w-full max-w-full min-h-screen bg-[#F1F5F9] relative z-10 overflow-x-hidden flex flex-col box-border"
    >
      {/* Top Bar */}
      <div className="sticky top-0 z-20 bg-[#2874F0] text-white border-b border-white/15 shadow-sm">
        <div className="max-w-3xl mx-auto px-4 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#FFE500] text-[#1D4ED8] font-display font-extrabold text-sm flex items-center justify-center shrink-0">
              {shopName.charAt(0).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="font-display font-extrabold text-sm sm:text-base truncate leading-tight">
                {shopName}
              </p>
              <p className="text-[11px] text-blue-100 font-semibold leading-tight">
                Order Confirmed!
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => playOrderConfirmedCelebration(shopName)}
              aria-label="Replay confirmation voice announcement"
              className="h-8 px-2.5 rounded-lg bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1 transition-colors"
            >
              <Volume2 className="w-3.5 h-3.5 text-[#FFE500]" />
              <span className="hidden sm:inline">Replay Voice</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close order confirmation"
              className="min-w-[44px] min-h-[44px] w-11 h-11 rounded-lg hover:bg-white/15 active:bg-white/25 flex items-center justify-center cursor-pointer touch-manipulation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>
      </div>

      {/* Hero Celebration Banner with Emerald Green & Royal Blue Animated Checkmark */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#1D4ED8] via-[#2874F0] to-[#059669] text-white pt-8 pb-12 px-4">
        {/* Lightweight Confetti Particles (auto-stops after 2 seconds) */}
        {showConfetti && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            {CONFETTI_PIECES.map((c, idx) => (
              <span
                key={idx}
                className={`animate-confetti-float absolute rounded-sm ${c.size}`}
                style={{
                  left: c.left,
                  top: c.top,
                  backgroundColor: c.color,
                  animationDelay: c.delay,
                }}
              />
            ))}
          </div>
        )}

        <div className="relative max-w-2xl mx-auto text-center flex flex-col items-center">
          {/* Animated Emerald Green & Royal Blue Checkmark Circle */}
          <div className="relative mb-5 flex items-center justify-center">
            <span
              aria-hidden="true"
              className="animate-ring-pulse absolute w-24 h-24 rounded-full bg-emerald-300/45"
            />
            <span
              aria-hidden="true"
              className="animate-ring-pulse absolute w-28 h-28 rounded-full bg-[#FFE500]/30"
              style={{ animationDelay: '0.45s' }}
            />
            <div className="animate-check-pop relative w-22 h-22 sm:w-24 sm:h-24 rounded-full bg-gradient-to-br from-emerald-400 via-emerald-500 to-[#2874F0] p-1 shadow-[0_12px_32px_rgba(16,185,129,0.5)] ring-4 ring-white">
              <div className="w-full h-full rounded-full bg-gradient-to-br from-emerald-500 to-[#1D4ED8] flex items-center justify-center">
                <svg
                  viewBox="0 0 52 52"
                  className="w-12 h-12 sm:w-14 sm:h-14 text-white"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M14 27.5L22.5 36L39 17.5"
                    stroke="currentColor"
                    strokeWidth="5.5"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="animate-check-draw"
                  />
                </svg>
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/15 border border-white/30 text-[11px] font-extrabold uppercase tracking-wider text-[#FFE500] mb-2">
            <Sparkles className="w-3.5 h-3.5" />
            <span>Order Confirmed!</span>
          </span>

          <h1 className="font-display font-extrabold text-xl sm:text-3xl leading-tight tracking-tight">
            Order Successful! / आपका ऑर्डर हो गया है!
          </h1>

          <p className="text-xs sm:text-sm text-blue-50 mt-2 max-w-md">
            Thank you for shopping with <strong>{shopName}</strong>. Your order
            has been received and live tracking has started.
          </p>

          <div className="mt-4 inline-flex flex-wrap items-center justify-center gap-2">
            <span className="px-3.5 py-1.5 rounded-xl bg-[#FFE500] text-[#0F172A] font-display font-black text-sm sm:text-base tabular-nums shadow-md">
              Order ID: {order.orderId}
            </span>
            <span className="px-3 py-1.5 rounded-xl bg-white/15 border border-white/25 text-white text-xs sm:text-sm font-bold">
              {order.createdAt}
            </span>
          </div>
        </div>
      </section>

      {/* Main Content Cards Directly Below Checkmark */}
      <main className="flex-1 max-w-2xl w-full mx-auto px-2.5 sm:px-5 -mt-6 pb-10 space-y-4 relative z-10">
        {/* Zero-Cost 4-Digit Delivery OTP Card (Crystal Clear for Customer) */}
        {order.deliveryOtp && order.status !== 'Cancelled' && (
          <section
            aria-label="Delivery OTP Code"
            className="rounded-2xl bg-gradient-to-r from-emerald-600 via-emerald-700 to-green-700 text-white border-2 border-emerald-300 shadow-lg p-4 sm:p-5 text-center space-y-2"
          >
            <p className="text-xs sm:text-sm font-extrabold text-emerald-100">
              🔐 आपका डिलीवरी OTP (Your Delivery OTP)
            </p>
            <div className="inline-flex items-center justify-center px-6 py-2.5 rounded-2xl bg-white text-emerald-800 font-mono font-black text-3xl sm:text-4xl tracking-[0.3em] shadow-inner border-2 border-emerald-200 tabular-nums">
              {order.deliveryOtp}
            </div>
            <p className="text-xs sm:text-sm font-bold text-white leading-snug">
              आपका डिलीवरी OTP: <span className="underline">{order.deliveryOtp}</span> — सामान लेते समय डिलीवरी बॉय को बताएं
            </p>
          </section>
        )}

        {/* 1. Live Location & Tracking Card */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-md p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex items-center gap-2">
              <span className="relative flex h-3 w-3 shrink-0">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500" />
              </span>
              <span className="text-xs sm:text-sm font-extrabold text-emerald-700">
                {order.status === 'Order Placed'
                  ? 'Order Confirmed • Live Tracking Started'
                  : `${order.status} • Live Tracking Active`}
              </span>
            </div>
            <span className="px-2.5 py-0.5 rounded-full bg-blue-50 border border-blue-200 text-[#1D4ED8] text-[11px] font-extrabold">
              Live Sync ON
            </span>
          </div>

          <DeliveryCountdownTimer
            targetTimestamp={effectiveCountdownTarget}
            durationLabel={effectiveDurationLabel}
            status={order.status}
          />

          <button
            type="button"
            onClick={() => onTrackLiveOrder(order.orderId)}
            className="w-full h-12 rounded-xl bg-[#2874F0] hover:bg-[#1D5FD4] text-white font-extrabold text-sm sm:text-base inline-flex items-center justify-center gap-2 shadow-md transition-transform active:scale-[0.99]"
          >
            <Navigation className="w-4 h-4 sm:w-5 sm:h-5 text-[#FFE500]" />
            <span>Track Live Order &amp; Location</span>
          </button>
        </section>

        {/* 2. Ordered Items Card (With Clear Product Photos, Sizes, Qty, Payment & Total) */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
            <h2 className="font-display font-extrabold text-sm sm:text-base text-slate-900 inline-flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-[#2874F0]" />
              <span>
                Ordered {totalItemCount === 1 ? 'Item' : 'Items'} (
                {totalItemCount})
              </span>
            </h2>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold">
              {paymentLabel}
            </span>
          </div>

          <div className="space-y-2.5">
            {order.items.map((item, idx) => {
              const { url, matchedProduct } = resolveItemThumb(item, products);
              return (
                <div
                  key={item.id || `${order.orderId}-conf-${idx}`}
                  className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200/80"
                >
                  <div className="w-16 h-16 sm:w-18 sm:h-18 rounded-xl overflow-hidden bg-white border border-slate-200 shrink-0 flex items-center justify-center">
                    {url ? (
                      <img
                        src={url}
                        alt={item.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    ) : matchedProduct ? (
                      <ProductVisual
                        product={matchedProduct}
                        className="w-full h-full"
                      />
                    ) : (
                      <Package className="w-6 h-6 text-slate-400" />
                    )}
                  </div>

                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                      {item.title}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                        Size: {item.selectedSize || 'Standard'}
                      </span>
                      {item.selectedColor && (
                        <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                          {item.selectedColor}
                        </span>
                      )}
                      <span className="px-2 py-0.5 rounded bg-amber-100 border border-amber-200 text-amber-900 tabular-nums">
                        Qty: {item.quantity}
                      </span>
                    </div>
                    {item.sellerShopName && (
                      <p className="text-[11px] font-bold text-teal-800">
                        🏪 Sold by: {item.sellerShopName}
                      </p>
                    )}
                  </div>

                  <div className="text-right shrink-0 tabular-nums">
                    <p className="text-sm sm:text-base font-extrabold text-[#1D4ED8]">
                      {formatINR(item.lineTotal)}
                    </p>
                    {item.quantity > 1 && (
                      <p className="text-[10px] font-semibold text-slate-500">
                        {item.quantity} × {formatINR(item.unitPrice)}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Totals Breakdown */}
          <div className="pt-3 border-t border-slate-200 space-y-1.5 text-xs sm:text-sm tabular-nums">
            <div className="flex justify-between text-slate-600">
              <span>Items Subtotal</span>
              <span className="font-bold text-slate-900">
                {formatINR(order.subtotal)}
              </span>
            </div>
            {order.couponDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>Coupon ({order.couponCode})</span>
                <span>-{formatINR(order.couponDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-600">
              <span>Delivery Charge</span>
              <span className="font-bold text-emerald-700">
                {order.deliveryCharge === 0
                  ? 'FREE'
                  : formatINR(order.deliveryCharge)}
              </span>
            </div>
            {(order.codFee || 0) > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>COD Handling Fee</span>
                <span className="font-bold text-slate-900">
                  +{formatINR(order.codFee || 0)}
                </span>
              </div>
            )}
            {(order.walletUsedAmount || 0) > 0 && (
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>👛 वॉलेट बैलेंस इस्तेमाल (Wallet Used)</span>
                <span>-{formatINR(order.walletUsedAmount || 0)}</span>
              </div>
            )}
            <div className="pt-2 border-t border-slate-200 flex justify-between items-center font-display font-extrabold text-base sm:text-lg text-slate-900">
              <span>
                {isPaidViaWalletOnly
                  ? 'Paid via Wallet'
                  : order.paymentMethod === 'UPI'
                    ? 'Total Paid'
                    : 'Total Payable'}
              </span>
              <span className="text-[#1D4ED8]">
                {formatINR(order.grandTotal)}
              </span>
            </div>
            {order.totalSavings && order.totalSavings > 0 ? (
              <p className="text-xs font-extrabold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-1.5 text-center">
                You saved {formatINR(order.totalSavings)} on this order!
              </p>
            ) : null}
          </div>
        </section>

        {/* 3. Full Delivery Address Card */}
        <section className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4 sm:p-5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display font-extrabold text-sm sm:text-base text-slate-900 inline-flex items-center gap-2">
              <MapPin className="w-4 h-4 text-[#FB641B]" />
              <span>Delivery Address</span>
            </h2>
            {typeof order.customerLat === 'number' &&
              typeof order.customerLng === 'number' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-extrabold">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>GPS Pinned</span>
                </span>
              )}
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1 text-xs sm:text-sm">
            <p className="font-extrabold text-slate-900">
              {order.customerName}{' '}
              <span className="text-[#1D4ED8] font-bold tabular-nums ml-1">
                · +91 {order.customerMobile}
              </span>
            </p>
            <p className="text-slate-700 leading-relaxed">{fullAddressText}</p>
            {order.policySnapshot && (
              <p className="text-[11px] font-bold text-emerald-700 pt-1">
                Policy: {order.policySnapshot}
              </p>
            )}
          </div>
        </section>

        {/* 4. Secondary Actions (WhatsApp Slip, Printable Invoice, Copy, Continue Shopping) */}
        <section className="space-y-2.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              className="h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              <span>Send Order Slip on WhatsApp</span>
            </a>

            {storeSettings.featureFlags.invoiceDownload && (
              <button
                type="button"
                onClick={() => onViewInvoice(order)}
                className="h-11 rounded-xl bg-[#FFE500] hover:bg-[#FACC15] text-[#0F172A] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-2 shadow-xs transition-colors"
              >
                <FileText className="w-4 h-4 text-[#1D4ED8]" />
                <span>Print / Download Bill</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => {
                if (navigator.clipboard && order.whatsappMessage) {
                  navigator.clipboard
                    .writeText(order.whatsappMessage)
                    .catch(() => {});
                }
                setCopiedSlip(true);
                if (copiedSlipTimerRef.current) {
                  window.clearTimeout(copiedSlipTimerRef.current);
                }
                copiedSlipTimerRef.current = window.setTimeout(() => {
                  setCopiedSlip(false);
                  copiedSlipTimerRef.current = null;
                }, 1800);
              }}
              className="h-10 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
            >
              <Copy className="w-4 h-4 text-[#2874F0]" />
              <span>{copiedSlip ? 'Slip Copied ✓' : 'Copy Order Slip'}</span>
            </button>

            {storeSettings.featureFlags.customerHelpButtons ? (
              <a
                href={`mailto:${storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com'}`}
                className="h-10 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5"
              >
                <PhoneCall className="w-4 h-4 text-emerald-600" />
                <span>Email Store Help</span>
              </a>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="h-10 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 font-bold text-xs sm:text-sm"
              >
                Continue Shopping
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-sm transition-colors"
          >
            Continue Shopping on {shopName}
          </button>
        </section>
      </main>
    </div>
  );
};
