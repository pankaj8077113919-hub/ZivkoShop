import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, Timer } from 'lucide-react';
import { OrderStatus } from '../types';

export interface DeliveryTimePreset {
  id: string;
  label: string;
  durationMs: number;
}

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export const DELIVERY_TIME_PRESETS: DeliveryTimePreset[] = [
  { id: '1h', label: '1 Hour', durationMs: 1 * HOUR_MS },
  { id: '2h', label: '2 Hours', durationMs: 2 * HOUR_MS },
  { id: '4h', label: '4 Hours', durationMs: 4 * HOUR_MS },
  { id: '1d', label: '1 Day', durationMs: 1 * DAY_MS },
  { id: '4d', label: '4 Days', durationMs: 4 * DAY_MS },
  { id: '5d', label: '5 Days', durationMs: 5 * DAY_MS },
  { id: '15d', label: '15 Days', durationMs: 15 * DAY_MS },
  { id: '1m', label: '1 Month', durationMs: 30 * DAY_MS },
];

function pad2(n: number): string {
  return String(Math.max(0, n)).padStart(2, '0');
}

/**
 * Isolated lightweight ticking readout component.
 * Ticking every second updates ONLY these digits and never re-renders
 * parent order cards, maps, or interactive buttons.
 */
const CountdownDigitsReadout: React.FC<{
  targetTimestamp: number;
  durationLabel?: string;
  targetFormatted: string;
  compact: boolean;
}> = React.memo(({ targetTimestamp, durationLabel, targetFormatted, compact }) => {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    setNow(Date.now());
    const interval = window.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => window.clearInterval(interval);
  }, [targetTimestamp]);

  const remainingMs = Math.max(0, targetTimestamp - now);
  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const isDue = remainingMs === 0;

  return (
    <div
      className={`rounded-xl border overflow-hidden pointer-events-none select-none ${
        isDue
          ? 'bg-amber-50 border-amber-300 text-amber-950'
          : 'bg-gradient-to-r from-[#EFF6FF] via-[#F0F9FF] to-[#FFF7ED] border-blue-200 text-slate-900'
      }`}
    >
      <div
        className={`${
          compact ? 'px-3 py-2' : 'px-3.5 py-2.5'
        } flex flex-wrap items-center justify-between gap-2`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
              isDue
                ? 'bg-amber-500 text-white'
                : 'bg-[#2874F0] text-[#FFE500]'
            }`}
          >
            <Timer className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#2874F0] leading-tight">
              {isDue
                ? 'Arriving Any Moment'
                : `Delivery Countdown${durationLabel ? ` (${durationLabel})` : ''}`}
            </p>
            <p className="text-[11px] text-slate-600 font-medium flex items-center gap-1 truncate">
              <Clock className="w-3 h-3 shrink-0 text-slate-400" />
              <span>Target: {targetFormatted}</span>
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 tabular-nums">
          <div className="px-2 py-1 rounded-lg bg-[#1E3A8A] text-white text-center min-w-[40px]">
            <p className="text-xs sm:text-sm font-extrabold leading-none text-[#FFE500]">
              {pad2(days)}
            </p>
            <p className="text-[9px] uppercase tracking-wider text-blue-100 mt-0.5">
              Days
            </p>
          </div>
          <span className="font-extrabold text-[#2874F0]">:</span>
          <div className="px-2 py-1 rounded-lg bg-[#1E3A8A] text-white text-center min-w-[40px]">
            <p className="text-xs sm:text-sm font-extrabold leading-none text-[#FFE500]">
              {pad2(hours)}
            </p>
            <p className="text-[9px] uppercase tracking-wider text-blue-100 mt-0.5">
              Hrs
            </p>
          </div>
          <span className="font-extrabold text-[#2874F0]">:</span>
          <div className="px-2 py-1 rounded-lg bg-[#1E3A8A] text-white text-center min-w-[40px]">
            <p className="text-xs sm:text-sm font-extrabold leading-none text-[#FFE500]">
              {pad2(minutes)}
            </p>
            <p className="text-[9px] uppercase tracking-wider text-blue-100 mt-0.5">
              Min
            </p>
          </div>
          <span className="font-extrabold text-[#2874F0]">:</span>
          <div className="px-2 py-1 rounded-lg bg-[#FB641B] text-white text-center min-w-[40px]">
            <p className="text-xs sm:text-sm font-extrabold leading-none">
              {pad2(seconds)}
            </p>
            <p className="text-[9px] uppercase tracking-wider text-orange-100 mt-0.5">
              Sec
            </p>
          </div>
        </div>
      </div>
    </div>
  );
});

CountdownDigitsReadout.displayName = 'CountdownDigitsReadout';

interface DeliveryCountdownTimerProps {
  targetTimestamp?: number;
  durationLabel?: string;
  status: OrderStatus;
  compact?: boolean;
}

export const DeliveryCountdownTimer: React.FC<DeliveryCountdownTimerProps> =
  React.memo(({ targetTimestamp, durationLabel, status, compact = false }) => {
    const targetFormatted = useMemo(() => {
      if (!targetTimestamp) return '';
      return new Date(targetTimestamp).toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      });
    }, [targetTimestamp]);

    if (
      !targetTimestamp ||
      status === 'Cancelled' ||
      status === 'Refund Initiated' ||
      status === 'Replacement Ordered'
    ) {
      return null;
    }

    if (status === 'Delivered') {
      return (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center gap-2 text-xs font-bold text-emerald-800">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Order Delivered Successfully</span>
        </div>
      );
    }

    return (
      <CountdownDigitsReadout
        targetTimestamp={targetTimestamp}
        durationLabel={durationLabel}
        targetFormatted={targetFormatted}
        compact={compact}
      />
    );
  });

DeliveryCountdownTimer.displayName = 'DeliveryCountdownTimer';
