import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Gauge,
  Loader2,
  MapPin,
  MessageCircle,
  Navigation,
  Package,
  PhoneCall,
  Radio,
  Square,
  Truck,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  OrderStatus,
  RiderLiveTracking,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  subscribeToSingleOrderInCloud,
  updateOrderRiderLocationInCloud,
  updateOrderStatusInCloud,
} from '../utils/firebaseStoreSync';
import { DeliveryCountdownTimer } from './DeliveryCountdownTimer';
import { BrandedVoiceCallModal } from './BrandedVoiceCallModal';
import { maskIndianMobile } from '../utils/webrtcCallService';

interface RiderTrackingPageProps {
  riderOrderId: string;
  localOrders: StoreOrder[];
  storeSettings: StoreSettings;
  onExitRiderView: () => void;
  onOrderLocalSync?: (updatedOrder: StoreOrder) => void;
}

function normalizeId(raw: string): string {
  return raw.trim().toUpperCase().replace(/^#/, '');
}

export const RiderTrackingPage: React.FC<RiderTrackingPageProps> = ({
  riderOrderId,
  localOrders,
  storeSettings,
  onExitRiderView,
  onOrderLocalSync,
}) => {
  const [cloudOrder, setCloudOrder] = useState<StoreOrder | null>(null);
  const [loadingCloud, setLoadingCloud] = useState(true);
  const [isTracking, setIsTracking] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [lastSyncText, setLastSyncText] = useState<string>('');
  const [confirmDeliver, setConfirmDeliver] = useState(false);
  const [markingDelivered, setMarkingDelivered] = useState(false);
  const [showSmartCallModal, setShowSmartCallModal] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const lastPushRef = useRef<number>(0);
  const latestCoordsRef = useRef<{
    lat: number;
    lng: number;
    speedKmh: number;
    accuracy: number;
    heading?: number;
  } | null>(null);
  const heartbeatRef = useRef<number | null>(null);
  const activeOrderRef = useRef<StoreOrder | null>(null);

  const localFallbackOrder = localOrders.find(
    (o) => normalizeId(o.orderId) === normalizeId(riderOrderId)
  );
  const order = cloudOrder || localFallbackOrder || null;

  useEffect(() => {
    activeOrderRef.current = order;
  }, [order]);

  useEffect(() => {
    setLoadingCloud(true);
    const unsub = subscribeToSingleOrderInCloud(riderOrderId, (fetched) => {
      setCloudOrder(fetched);
      setLoadingCloud(false);
    });
    const fallbackTimer = window.setTimeout(() => {
      setLoadingCloud(false);
    }, 3500);
    return () => {
      window.clearTimeout(fallbackTimer);
      unsub();
    };
  }, [riderOrderId]);

  const stopGpsWatch = async (markInactiveInCloud = true) => {
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    setIsTracking(false);

    const currentOrder = activeOrderRef.current;
    const latest = latestCoordsRef.current;
    if (markInactiveInCloud && currentOrder && latest) {
      const nowLabel = new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      const inactivePayload: RiderLiveTracking = {
        lat: latest.lat,
        lng: latest.lng,
        speedKmh: 0,
        accuracy: latest.accuracy,
        heading: latest.heading,
        isTracking: false,
        updatedAtTimestamp: Date.now(),
        updatedAtLabel: nowLabel,
      };
      await updateOrderRiderLocationInCloud(
        currentOrder.orderId,
        inactivePayload,
        nowLabel
      );
    }
  };

  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && 'geolocation' in navigator) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      if (heartbeatRef.current !== null) {
        window.clearInterval(heartbeatRef.current);
      }
    };
  }, []);

  const pushPositionToFirestore = async (
    coords: {
      lat: number;
      lng: number;
      speedKmh: number;
      accuracy: number;
      heading?: number;
    },
    force = false
  ) => {
    const currentOrder = activeOrderRef.current;
    if (!currentOrder) return;
    const nowMs = Date.now();
    if (!force && nowMs - lastPushRef.current < 4800) {
      return;
    }
    lastPushRef.current = nowMs;

    const nowTimeLabel = new Date(nowMs).toLocaleTimeString('en-IN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    const nowDateTimeLabel = new Date(nowMs).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });

    const trackingPayload: RiderLiveTracking = {
      lat: Number(coords.lat.toFixed(6)),
      lng: Number(coords.lng.toFixed(6)),
      speedKmh: coords.speedKmh,
      accuracy: Math.round(coords.accuracy),
      heading: coords.heading,
      isTracking: true,
      updatedAtTimestamp: nowMs,
      updatedAtLabel: nowTimeLabel,
    };

    const shouldAdvanceToOutForDelivery =
      currentOrder.status === 'Order Placed' ||
      currentOrder.status === 'Packed' ||
      currentOrder.status === 'Shipped';

    const nextStatus: OrderStatus | undefined = shouldAdvanceToOutForDelivery
      ? 'Out for Delivery'
      : undefined;
    const nextStageTimestamps = nextStatus
      ? {
          ...(currentOrder.stageTimestamps || {
            'Order Placed': currentOrder.createdAt,
          }),
          'Out for Delivery': nowDateTimeLabel,
        }
      : undefined;

    await updateOrderRiderLocationInCloud(
      currentOrder.orderId,
      trackingPayload,
      nowDateTimeLabel,
      nextStatus
        ? { status: nextStatus, stageTimestamps: nextStageTimestamps }
        : undefined
    );

    const updatedLocal: StoreOrder = {
      ...currentOrder,
      riderLiveTracking: trackingPayload,
      updatedAt: nowDateTimeLabel,
      ...(nextStatus ? { status: nextStatus } : {}),
      ...(nextStageTimestamps ? { stageTimestamps: nextStageTimestamps } : {}),
    };
    setCloudOrder(updatedLocal);
    onOrderLocalSync?.(updatedLocal);
    setLastSyncText(`Synced at ${nowTimeLabel}`);
  };

  const handleStartLiveTracking = () => {
    setGpsError(null);
    if (!('geolocation' in navigator)) {
      setGpsError(
        'GPS Geolocation is not supported on this browser/device.'
      );
      return;
    }
    if (!order) return;

    // Clear any existing watch/heartbeat so repeated taps never stack listeners
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (heartbeatRef.current !== null) {
      window.clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }

    setIsTracking(true);
    lastPushRef.current = 0;

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        setGpsError(null);
        const speedMs =
          typeof position.coords.speed === 'number' &&
          Number.isFinite(position.coords.speed) &&
          position.coords.speed >= 0
            ? position.coords.speed
            : 0;
        const parsed = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
          speedKmh: Math.round(speedMs * 3.6),
          accuracy: position.coords.accuracy || 10,
          heading:
            typeof position.coords.heading === 'number' &&
            Number.isFinite(position.coords.heading)
              ? Math.round(position.coords.heading)
              : undefined,
        };
        latestCoordsRef.current = parsed;
        void pushPositionToFirestore(parsed, lastPushRef.current === 0);
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setGpsError(
            'Location permission denied. Please allow GPS access in your browser settings and try again.'
          );
          void stopGpsWatch(false);
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          setGpsError(
            'GPS signal unavailable. Please enable Location / GPS on your phone.'
          );
        } else {
          setGpsError('Waiting for strong GPS signal…');
        }
      },
      {
        enableHighAccuracy: true,
        maximumAge: 3000,
        timeout: 15000,
      }
    );

    // Ensure Firestore receives a live heartbeat every 5 seconds while tracking
    heartbeatRef.current = window.setInterval(() => {
      if (latestCoordsRef.current) {
        void pushPositionToFirestore(latestCoordsRef.current, true);
      }
    }, 5000);
  };

  const handleMarkDelivered = async () => {
    if (!order) return;
    setMarkingDelivered(true);
    try {
      await stopGpsWatch(true);
      const nowLabel = new Date().toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
      const nextStageTimestamps = {
        ...(order.stageTimestamps || { 'Order Placed': order.createdAt }),
        Delivered: nowLabel,
      };
      await updateOrderStatusInCloud(order.orderId, 'Delivered', nowLabel, {
        stageTimestamps: nextStageTimestamps,
      });
      const deliveredOrder: StoreOrder = {
        ...order,
        status: 'Delivered',
        updatedAt: nowLabel,
        stageTimestamps: nextStageTimestamps,
        riderLiveTracking: order.riderLiveTracking
          ? { ...order.riderLiveTracking, isTracking: false, speedKmh: 0 }
          : undefined,
      };
      setCloudOrder(deliveredOrder);
      onOrderLocalSync?.(deliveredOrder);
      setConfirmDeliver(false);
    } finally {
      setMarkingDelivered(false);
    }
  };

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';

  const fullCustomerAddress = order
    ? [
        order.address,
        order.landmark,
        order.cityState,
        order.pincode,
        'India',
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  const customerPhoneDigits = (order?.customerMobile || '').replace(/\D/g, '');
  const customerWaPhone =
    customerPhoneDigits.length === 10
      ? `91${customerPhoneDigits}`
      : customerPhoneDigits;

  const customerWaUrl = order
    ? `https://wa.me/${customerWaPhone}?text=${encodeURIComponent(
        `Hello ${order.customerName}, I am your ${shopName} delivery partner for Order ${order.orderId}. I am on my way to deliver your order!`
      )}`
    : '#';

  const navigateMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    fullCustomerAddress
  )}`;

  const liveCoords = order?.riderLiveTracking;
  const riderEmbedUrl =
    liveCoords && Number.isFinite(liveCoords.lat) && Number.isFinite(liveCoords.lng)
      ? `https://maps.google.com/maps?q=${liveCoords.lat.toFixed(6)},${liveCoords.lng.toFixed(6)}&z=16&output=embed`
      : null;

  return (
    <div className="min-h-screen bg-[#F1F5F9] text-slate-900 flex flex-col">
      {/* Top Rider Header */}
      <header className="sticky top-0 z-30 bg-[#2874F0] text-white shadow-md">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-8 h-8 rounded-lg bg-[#FFE500] text-[#1D4ED8] flex items-center justify-center shrink-0">
              <Truck className="w-4 h-4" />
            </span>
            <div className="min-w-0">
              <h1 className="font-display font-extrabold text-sm sm:text-base leading-tight truncate">
                {shopName} · Rider GPS
              </h1>
              <p className="text-[11px] text-blue-100 truncate">
                Delivery Partner Live Dashboard
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onExitRiderView}
            className="h-8 px-3 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1 shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Store</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-2xl w-full mx-auto px-3.5 py-4 space-y-4 pb-10">
        {loadingCloud && !order ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-10 text-center space-y-3 shadow-xs">
            <Loader2 className="w-8 h-8 text-[#2874F0] animate-spin mx-auto" />
            <p className="font-display font-bold text-sm text-slate-800">
              Loading order {riderOrderId}…
            </p>
          </div>
        ) : !order ? (
          <div className="rounded-2xl bg-white border border-red-200 p-8 text-center space-y-3 shadow-xs">
            <AlertCircle className="w-10 h-10 text-red-500 mx-auto" />
            <h2 className="font-display font-extrabold text-base text-slate-900">
              Order &ldquo;{riderOrderId}&rdquo; Not Found
            </h2>
            <p className="text-xs sm:text-sm text-slate-600">
              Please check the delivery link sent by {shopName} or ask the store
              owner for an updated rider tracking link.
            </p>
            <button
              type="button"
              onClick={onExitRiderView}
              className="h-10 px-5 rounded-xl bg-[#2874F0] text-white text-sm font-bold"
            >
              Return to Store
            </button>
          </div>
        ) : (
          <>
            {/* Order Summary Banner */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Assigned Order
                  </p>
                  <h2 className="font-display font-extrabold text-lg sm:text-xl text-slate-900 tabular-nums">
                    {order.orderId}
                  </h2>
                </div>
                <span
                  className={`px-3 py-1 rounded-full text-xs font-extrabold ${
                    order.status === 'Delivered'
                      ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      : order.status === 'Cancelled'
                        ? 'bg-red-100 text-red-800 border border-red-200'
                        : isTracking
                          ? 'bg-emerald-600 text-white'
                          : 'bg-orange-100 text-orange-800 border border-orange-200'
                  }`}
                >
                  {isTracking ? '● GPS Broadcasting Live' : order.status}
                </span>
              </div>

              {/* Live Countdown Timer */}
              {order.deliveryTargetTimestamp && (
                <DeliveryCountdownTimer
                  targetTimestamp={order.deliveryTargetTimestamp}
                  durationLabel={order.deliveryDurationLabel}
                  status={order.status}
                />
              )}

              {/* Primary Live GPS Tracking Control */}
              {order.status !== 'Delivered' && order.status !== 'Cancelled' && (
                <div className="space-y-2.5 pt-1">
                  {!isTracking ? (
                    <button
                      type="button"
                      onClick={handleStartLiveTracking}
                      className="w-full h-14 rounded-xl bg-gradient-to-r from-[#2874F0] to-[#1D4ED8] hover:from-[#1D5FD4] hover:to-[#1E40AF] text-white font-display font-extrabold text-base flex items-center justify-center gap-2.5 shadow-md active:scale-[0.99] transition-all"
                    >
                      <Radio className="w-5 h-5 text-[#FFE500]" />
                      <span>Start Live GPS Tracking</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void stopGpsWatch(true)}
                      className="w-full h-14 rounded-xl bg-red-600 hover:bg-red-700 text-white font-display font-extrabold text-base flex items-center justify-center gap-2.5 shadow-md active:scale-[0.99] transition-all"
                    >
                      <Square className="w-5 h-5 fill-current" />
                      <span>Stop Live GPS Tracking</span>
                    </button>
                  )}

                  {gpsError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                      <span>{gpsError}</span>
                    </div>
                  )}

                  {/* Live GPS Telemetry Bar */}
                  {(isTracking || liveCoords) && (
                    <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-bold">
                        <span
                          className={`w-2.5 h-2.5 rounded-full ${
                            isTracking
                              ? 'bg-emerald-500 animate-pulse'
                              : 'bg-slate-400'
                          }`}
                        />
                        <span>
                          {isTracking
                            ? 'Sending live location every 5 sec'
                            : 'Last recorded GPS location'}
                        </span>
                      </div>
                      <div className="flex items-center gap-2.5 tabular-nums font-bold text-emerald-800">
                        {typeof liveCoords?.speedKmh === 'number' && (
                          <span className="inline-flex items-center gap-1">
                            <Gauge className="w-3.5 h-3.5" />
                            {liveCoords.speedKmh} km/h
                          </span>
                        )}
                        {lastSyncText && <span>{lastSyncText}</span>}
                      </div>
                      {liveCoords && (
                        <p className="w-full text-[11px] text-emerald-800 tabular-nums">
                          Lat: {liveCoords.lat.toFixed(6)} · Lng:{' '}
                          {liveCoords.lng.toFixed(6)}
                          {liveCoords.accuracy
                            ? ` · Accuracy ±${liveCoords.accuracy}m`
                            : ''}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {order.status === 'Delivered' && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-sm font-bold text-emerald-900">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>
                    This order has been marked Delivered ({order.updatedAt}).
                  </span>
                </div>
              )}
            </div>

            {/* Live Rider Map Preview (when GPS coordinates exist) */}
            {riderEmbedUrl && (
              <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden shadow-xs">
                <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs font-extrabold text-slate-800">
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="w-4 h-4 text-[#2874F0]" />
                    <span>Your Live GPS Pin</span>
                  </span>
                  <span className="text-[11px] font-semibold text-emerald-700">
                    Visible to Customer &amp; Store
                  </span>
                </div>
                <iframe
                  title="Rider live GPS map"
                  src={riderEmbedUrl}
                  loading="lazy"
                  referrerPolicy="no-referrer-when-downgrade"
                  className="w-full h-48 border-0 block"
                />
              </div>
            )}

            {/* Customer Details & Navigation Card */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs space-y-3.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#2874F0]">
                    Customer &amp; Delivery Address
                  </p>
                  <h3 className="font-display font-extrabold text-base text-slate-900 mt-0.5">
                    {order.customerName}
                  </h3>
                  <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                    <p className="text-sm font-mono font-bold text-slate-700 tabular-nums">
                      {maskIndianMobile(order.customerMobile)}
                    </p>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-extrabold">
                      🔒 नंबर सुरक्षित
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowSmartCallModal(true)}
                    className="h-10 px-3.5 rounded-xl bg-[#2874F0] hover:bg-[#1D5FD4] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer"
                  >
                    <PhoneCall className="w-4 h-4" />
                    <span>📞 ग्राहक को कॉल करें</span>
                  </button>
                  <a
                    href={customerWaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp</span>
                  </a>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-start gap-2.5 text-sm text-slate-800">
                <MapPin className="w-4 h-4 text-[#FB641B] shrink-0 mt-0.5" />
                <p className="leading-relaxed font-medium">
                  {order.address}
                  {order.landmark ? `, Near ${order.landmark}` : ''},{' '}
                  {order.cityState} - <strong>{order.pincode}</strong>
                </p>
              </div>

              <a
                href={navigateMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full h-12 rounded-xl bg-[#FB641B] hover:bg-[#EA580C] text-white font-display font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm transition-colors"
              >
                <Navigation className="w-4 h-4" />
                <span>Navigate to Customer (Google Maps)</span>
                <ExternalLink className="w-3.5 h-3.5 opacity-85" />
              </a>
            </div>

            {/* Order Items & Payment Collection Card */}
            <div className="rounded-2xl bg-white border border-slate-200 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                  <Package className="w-4 h-4 text-[#2874F0]" />
                  <span>Order Items ({order.items.length})</span>
                </h3>
                <span
                  className={`px-2.5 py-1 rounded-md text-xs font-extrabold ${
                    order.paymentMethod === 'COD'
                      ? 'bg-amber-100 text-amber-900 border border-amber-300'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                  }`}
                >
                  {order.paymentMethod === 'COD'
                    ? `Collect COD: ${formatINR(order.grandTotal)}`
                    : `Paid via UPI: ${formatINR(order.grandTotal)}`}
                </span>
              </div>

              <ul className="divide-y divide-slate-100">
                {order.items.map((item) => (
                  <li
                    key={item.id}
                    className="py-2 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 line-clamp-2">
                        {item.quantity}× {item.title}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {item.selectedSize ? `Size: ${item.selectedSize}` : ''}
                        {item.selectedColor ? ` · ${item.selectedColor}` : ''}
                      </p>
                    </div>
                    <span className="font-extrabold text-slate-900 tabular-nums shrink-0">
                      {formatINR(item.lineTotal)}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="pt-2.5 border-t border-slate-200 flex items-center justify-between text-sm font-extrabold">
                <span>Total Order Amount</span>
                <span className="text-base text-[#2874F0] tabular-nums">
                  {formatINR(order.grandTotal)}
                </span>
              </div>
            </div>

            {/* Mark Order Delivered Button */}
            {order.status !== 'Delivered' && order.status !== 'Cancelled' && (
              <div className="rounded-2xl bg-white border border-emerald-200 p-4 shadow-xs space-y-2.5">
                {!confirmDeliver ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDeliver(true)}
                    className="w-full h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-display font-extrabold text-sm sm:text-base flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    <CheckCircle2 className="w-5 h-5" />
                    <span>Mark Order Delivered</span>
                  </button>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs sm:text-sm font-bold text-emerald-900 text-center">
                      Confirm that {order.orderId} has been handed over to{' '}
                      {order.customerName}
                      {order.paymentMethod === 'COD'
                        ? ` and ${formatINR(order.grandTotal)} COD collected`
                        : ''}
                      ?
                    </p>
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        type="button"
                        disabled={markingDelivered}
                        onClick={() => void handleMarkDelivered()}
                        className="h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5"
                      >
                        {markingDelivered ? (
                          <Loader2 className="w-4 h-4 animate-spin" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4" />
                        )}
                        <span>Yes, Delivered</span>
                      </button>
                      <button
                        type="button"
                        disabled={markingDelivered}
                        onClick={() => setConfirmDeliver(false)}
                        className="h-11 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs sm:text-sm font-bold"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </main>

      {showSmartCallModal && order && (
        <BrandedVoiceCallModal
          mode="outgoing"
          callerRole="delivery"
          order={order}
          storeSettings={storeSettings}
          onClose={() => setShowSmartCallModal(false)}
        />
      )}
    </div>
  );
};
