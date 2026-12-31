import React, { useEffect, useState } from 'react';
import {
  ExternalLink,
  Gauge,
  MapPin,
  Navigation,
  Radio,
} from 'lucide-react';
import { OrderStatus, StoreOrder } from '../types';
import { DeliveryCountdownTimer } from './DeliveryCountdownTimer';

interface LiveOrderMapCardProps {
  order: StoreOrder;
  compact?: boolean;
  showCountdown?: boolean;
}

function getStatusBadgeText(status: OrderStatus): string {
  if (status === 'Order Placed') return 'Order Confirmed';
  if (status === 'Shipped') return 'Out for Delivery';
  return status;
}

function formatRelativeTime(timestampMs?: number, nowMs?: number): string {
  if (!timestampMs) return 'just now';
  const diffSec = Math.max(
    0,
    Math.floor(((nowMs || Date.now()) - timestampMs) / 1000)
  );
  if (diffSec < 10) return 'Updated just now';
  if (diffSec < 60) return `Updated ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Updated ${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `Updated ${hrs}h ago`;
}

/**
 * Isolated relative-time ticker so updating "Updated Xs ago" never re-renders
 * the map iframe or surrounding order buttons.
 */
const RiderLiveStatusBadge: React.FC<{
  hasLiveCoords: boolean;
  isTracking: boolean;
  updatedAtTimestamp?: number;
  status: OrderStatus;
}> = React.memo(({ hasLiveCoords, isTracking, updatedAtTimestamp, status }) => {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!updatedAtTimestamp) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, [updatedAtTimestamp]);

  const isRecentlyLive =
    hasLiveCoords &&
    isTracking &&
    status !== 'Delivered' &&
    now - (updatedAtTimestamp || 0) < 10 * 60 * 1000;

  if (isRecentlyLive) {
    return (
      <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500 text-white text-[11px] font-extrabold shadow-xs">
        <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
        <span>
          Rider Live Now • {formatRelativeTime(updatedAtTimestamp, now)}
        </span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FFE500] text-[#0F172A] text-[11px] font-extrabold">
      <Navigation className="w-3 h-3" />
      <span>{getStatusBadgeText(status)}</span>
    </span>
  );
});

RiderLiveStatusBadge.displayName = 'RiderLiveStatusBadge';

export const LiveOrderMapCard: React.FC<LiveOrderMapCardProps> = React.memo(
  ({ order, compact = false, showCountdown = true }) => {
    const tracking = order.riderLiveTracking;

    if (order.status === 'Cancelled') return null;

    const hasLiveCoords =
      Boolean(tracking) &&
      typeof tracking?.lat === 'number' &&
      typeof tracking?.lng === 'number' &&
      Number.isFinite(tracking.lat) &&
      Number.isFinite(tracking.lng);

    const fullAddressQuery = [
      order.address,
      order.landmark,
      order.cityState,
      order.pincode,
      'India',
    ]
      .filter(Boolean)
      .join(', ');

    const embedUrl = hasLiveCoords
      ? `https://maps.google.com/maps?q=${tracking!.lat.toFixed(6)},${tracking!.lng.toFixed(6)}&z=16&output=embed`
      : `https://maps.google.com/maps?q=${encodeURIComponent(fullAddressQuery)}&z=14&output=embed`;

    const externalMapsUrl = hasLiveCoords
      ? `https://www.google.com/maps?q=${tracking!.lat.toFixed(6)},${tracking!.lng.toFixed(6)}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddressQuery)}`;

    return (
      <div className="rounded-xl border border-blue-200 bg-white overflow-hidden shadow-xs space-y-0">
        {/* Live Status Header */}
        <div className="px-3.5 py-2.5 bg-gradient-to-r from-[#1E3A8A] via-[#2874F0] to-[#3B82F6] text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <RiderLiveStatusBadge
              hasLiveCoords={hasLiveCoords}
              isTracking={Boolean(tracking?.isTracking)}
              updatedAtTimestamp={tracking?.updatedAtTimestamp}
              status={order.status}
            />
          </div>

          {hasLiveCoords && (
            <div className="flex items-center gap-2 text-[11px] font-bold text-blue-50 tabular-nums">
              {typeof tracking?.speedKmh === 'number' &&
                tracking.speedKmh > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white/15">
                    <Gauge className="w-3 h-3 text-[#FFE500]" />
                    <span>{tracking.speedKmh} km/h</span>
                  </span>
                )}
              <span className="hidden sm:inline opacity-90">
                {tracking!.lat.toFixed(5)}, {tracking!.lng.toFixed(5)}
              </span>
            </div>
          )}
        </div>

        {/* Isolated Live Countdown Timer (if set by Owner) */}
        {showCountdown && order.deliveryTargetTimestamp && (
          <div className="p-2.5 bg-slate-50 border-b border-slate-200">
            <DeliveryCountdownTimer
              targetTimestamp={order.deliveryTargetTimestamp}
              durationLabel={order.deliveryDurationLabel}
              status={order.status}
              compact={compact}
            />
          </div>
        )}

        {/* Embedded Live Google Maps View */}
        <div className="relative w-full bg-slate-100">
          <iframe
            title={`Live Google Map for ${order.orderId}`}
            src={embedUrl}
            loading="lazy"
            referrerPolicy="no-referrer-when-downgrade"
            className={`w-full border-0 block ${
              compact ? 'h-44 sm:h-48' : 'h-52 sm:h-60'
            }`}
          />
          {!hasLiveCoords && order.status !== 'Delivered' && (
            <div className="px-3 py-1.5 bg-amber-50 border-t border-amber-200 text-[11px] font-semibold text-amber-900 flex items-center gap-1.5">
              <Radio className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span>
                Showing delivery destination map. Live rider GPS pin will appear
                here automatically once the delivery boy starts tracking.
              </span>
            </div>
          )}
        </div>

        {/* Footer Actions & Live Coordinates */}
        <div className="p-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2.5">
          <div className="text-[11px] text-slate-600 min-w-0 flex items-center gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-[#2874F0] shrink-0" />
            {hasLiveCoords ? (
              <span className="font-semibold text-slate-800 truncate tabular-nums">
                Rider Pin: {tracking!.lat.toFixed(5)},{' '}
                {tracking!.lng.toFixed(5)} ·{' '}
                {tracking!.updatedAtLabel || 'Live GPS'}
              </span>
            ) : (
              <span className="truncate">
                Destination: {order.cityState} - {order.pincode}
              </span>
            )}
          </div>

          <a
            href={externalMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] h-11 px-4 rounded-lg bg-[#2874F0] hover:bg-[#1D5FD4] active:scale-[0.98] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs transition-colors whitespace-nowrap cursor-pointer touch-manipulation"
          >
            <Navigation className="w-4 h-4 text-[#FFE500]" />
            <span>
              {hasLiveCoords
                ? 'Track Live Rider on Google Maps'
                : 'Open Destination on Google Maps'}
            </span>
            <ExternalLink className="w-3.5 h-3.5 opacity-85" />
          </a>
        </div>
      </div>
    );
  }
);

LiveOrderMapCard.displayName = 'LiveOrderMapCard';
