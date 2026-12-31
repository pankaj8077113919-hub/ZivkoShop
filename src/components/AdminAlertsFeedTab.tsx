import React, { useMemo, useState } from 'react';
import {
  Bell,
  CheckCheck,
  CheckCircle2,
  Image as ImageIcon,
  Mail,
  MessageCircle,
  PhoneCall,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  AdminAlertEvent,
  AdminAlertEventType,
  StoreSettings,
} from '../types';
import {
  buildUniversalAlertActionLinks,
  getAlertEventMeta,
  getOwnerEmail,
  getOwnerPhone91,
  getOwnerTelegramChatId,
  sendUniversalOwnerAlerts,
} from '../utils/ownerNotifications';

interface AdminAlertsFeedTabProps {
  alerts: AdminAlertEvent[];
  storeSettings: StoreSettings;
  onMarkRead: (alertIds: string[]) => void;
  onDeleteAlert: (alertId: string) => void;
  onArchiveAlerts?: (alertIds: string[]) => void;
  onJumpToSettings: () => void;
}

const EVENT_BADGE_STYLES: Record<AdminAlertEventType, string> = {
  new_order: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  cancelled: 'bg-red-100 text-red-800 border-red-300',
  refund: 'bg-purple-100 text-purple-800 border-purple-300',
  replacement: 'bg-blue-100 text-blue-800 border-blue-300',
  customer_chat: 'bg-pink-100 text-pink-900 border-pink-300',
};

export const AdminAlertsFeedTab: React.FC<AdminAlertsFeedTabProps> = ({
  alerts,
  storeSettings,
  onMarkRead,
  onDeleteAlert,
  onArchiveAlerts,
  onJumpToSettings,
}) => {
  const [filter, setFilter] = useState<
    'all' | 'auto_decisions' | 'archived' | AdminAlertEventType
  >('all');
  const [sendingId, setSendingId] = useState<string | null>(null);
  const [sendFeedback, setSendFeedback] = useState<Record<string, string>>({});
  const [zoomedPhoto, setZoomedPhoto] = useState<string | null>(null);

  const activeAlerts = useMemo(
    () => alerts.filter((a) => !a.archived),
    [alerts]
  );

  const archivedAlerts = useMemo(
    () => alerts.filter((a) => Boolean(a.archived)),
    [alerts]
  );

  const unreadAlerts = useMemo(
    () => activeAlerts.filter((a) => !a.read),
    [activeAlerts]
  );

  const staleReadAlerts = useMemo(
    () => activeAlerts.filter((a) => a.read),
    [activeAlerts]
  );

  const autoDecisionsCount = useMemo(
    () => activeAlerts.filter((a) => Boolean(a.aiDecision)).length,
    [activeAlerts]
  );

  const counts = useMemo(() => {
    const map: Record<AdminAlertEventType, number> = {
      new_order: 0,
      cancelled: 0,
      refund: 0,
      replacement: 0,
      customer_chat: 0,
    };
    activeAlerts.forEach((a) => {
      map[a.eventType] = (map[a.eventType] || 0) + 1;
    });
    return map;
  }, [activeAlerts]);

  const filteredAlerts = useMemo(() => {
    if (filter === 'archived') return archivedAlerts;
    if (filter === 'all') return activeAlerts;
    if (filter === 'auto_decisions') {
      return activeAlerts.filter((a) => Boolean(a.aiDecision));
    }
    return activeAlerts.filter((a) => a.eventType === filter);
  }, [activeAlerts, archivedAlerts, filter]);

  const ownerPhone91 = getOwnerPhone91(storeSettings);
  const ownerEmail = getOwnerEmail(storeSettings);
  const chatId = getOwnerTelegramChatId(storeSettings);

  const handleResendBackground = async (alert: AdminAlertEvent) => {
    setSendingId(alert.id);
    try {
      const res = await sendUniversalOwnerAlerts(alert, storeSettings);
      const parts: string[] = [];
      if (res.telegramSent) parts.push('Telegram Sent');
      if (res.emailSent) parts.push('EmailJS Sent');
      setSendFeedback((prev) => ({
        ...prev,
        [alert.id]:
          parts.length > 0
            ? `${parts.join(' + ')} ✅`
            : 'Configure Telegram Bot Token or EmailJS in Store Settings',
      }));
    } finally {
      setSendingId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Status & Quick Controls */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-[#231713] to-[#4E342E] text-white flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="font-display font-extrabold text-base sm:text-lg flex items-center gap-2">
            <Bell className="w-5 h-5 text-amber-300" />
            <span>Universal Live Alert Center</span>
            {unreadAlerts.length > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-red-600 text-white text-xs font-extrabold tabular-nums">
                {unreadAlerts.length} Unread
              </span>
            )}
          </p>
          <p className="text-xs text-amber-100/90 mt-0.5">
            WhatsApp: +{ownerPhone91} • Gmail: {ownerEmail} • Telegram Chat:{' '}
            {chatId}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {unreadAlerts.length > 0 && (
            <button
              type="button"
              onClick={() => onMarkRead(unreadAlerts.map((a) => a.id))}
              className="h-9 px-3.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <CheckCheck className="w-4 h-4" />
              <span>Mark All Read</span>
            </button>
          )}
          {staleReadAlerts.length > 0 && (
            <button
              type="button"
              onClick={() => {
                const ids = staleReadAlerts.map((a) => a.id);
                if (onArchiveAlerts) {
                  onArchiveAlerts(ids);
                } else {
                  ids.forEach((id) => onDeleteAlert(id));
                }
              }}
              className="h-9 px-3.5 rounded-xl bg-white/10 hover:bg-white/20 text-amber-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>पुरानी सूचनाएँ आर्काइव करें ({staleReadAlerts.length})</span>
            </button>
          )}
          <button
            type="button"
            onClick={onJumpToSettings}
            className="h-9 px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#231713] text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Telegram / Block Settings</span>
          </button>
        </div>
      </div>

      {/* Unresolved Auto-Security Alert Summary */}
      {(storeSettings.aiSecurityFlags || []).some((f) => !f.resolved) && (
        <div className="p-3.5 rounded-2xl bg-red-50 border-2 border-red-300 flex flex-wrap items-center justify-between gap-2.5">
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-extrabold text-red-900">
              🚨{' '}
              {(storeSettings.aiSecurityFlags || []).filter((f) => !f.resolved).length}{' '}
              ऑटो-सुरक्षा संदिग्ध गतिविधि चेतावनी (ग्राहक / दुकानदार / डिलीवरी बॉय)
            </p>
            <p className="text-[11px] font-semibold text-red-800 mt-0.5 truncate">
              ताज़ा चेतावनी:{' '}
              {(storeSettings.aiSecurityFlags || []).find((f) => !f.resolved)?.name} —{' '}
              {(storeSettings.aiSecurityFlags || []).find((f) => !f.resolved)?.reason}
            </p>
          </div>
          <button
            type="button"
            onClick={onJumpToSettings}
            className="h-9 px-3.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold shrink-0 cursor-pointer"
          >
            🛡️ Block / Unblock कंट्रोल खोलें
          </button>
        </div>
      )}

      {/* Event Type Filter Chips */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { id: 'all', label: `All Events (${activeAlerts.length})` },
            {
              id: 'auto_decisions',
              label: `ऑटो-सिस्टम निर्णय (${autoDecisionsCount})`,
            },
            { id: 'new_order', label: `🚨 New Order (${counts.new_order})` },
            { id: 'cancelled', label: `❌ Cancelled (${counts.cancelled})` },
            { id: 'refund', label: `💸 Refund (${counts.refund})` },
            {
              id: 'replacement',
              label: `🔄 Replacement (${counts.replacement})`,
            },
            {
              id: 'customer_chat',
              label: `💬 Customer Chat (${counts.customer_chat})`,
            },
            ...(archivedAlerts.length > 0
              ? [{ id: 'archived' as const, label: `आर्काइव (${archivedAlerts.length})` }]
              : []),
          ] as const
        ).map((chip) => (
          <button
            key={chip.id}
            type="button"
            onClick={() => setFilter(chip.id)}
            className={`h-9 px-3.5 rounded-xl text-xs font-bold border transition-colors cursor-pointer ${
              filter === chip.id
                ? 'bg-[#231713] text-white border-[#231713]'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Empty State */}
      {filteredAlerts.length === 0 ? (
        <div className="p-8 rounded-2xl bg-white border border-slate-200 text-center space-y-2">
          <Bell className="w-10 h-10 text-slate-300 mx-auto" />
          <p className="font-bold text-slate-800 text-sm">
            No alerts recorded in this category yet
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            Every New Order, Cancellation, Return/Refund, or Replacement booked
            by a customer is logged here instantly and dispatched to Telegram &amp;
            EmailJS.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredAlerts.map((alert) => {
            const meta = getAlertEventMeta(alert.eventType);
            const links = buildUniversalAlertActionLinks(alert, storeSettings);
            const phoneDigits = (alert.customerPhone || '')
              .replace(/\D/g, '')
              .slice(-10);

            return (
              <div
                key={alert.id}
                className={`p-4 rounded-2xl border bg-white space-y-3 transition-shadow ${
                  alert.read
                    ? 'border-slate-200'
                    : 'border-red-300 ring-1 ring-red-100 shadow-xs'
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${EVENT_BADGE_STYLES[alert.eventType]}`}
                    >
                      {meta.emoji} {meta.badgeLabel}
                    </span>
                    {alert.aiDecision && (
                      <span
                        className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border ${
                          alert.aiDecision === 'Rejected' ||
                          alert.aiApproved === false
                            ? 'bg-rose-100 text-rose-800 border-rose-300'
                            : alert.aiDecision === 'Approved — Replacement'
                              ? 'bg-blue-100 text-blue-800 border-blue-300'
                              : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                        }`}
                      >
                        {alert.aiDecision === 'Rejected' ||
                        alert.aiApproved === false
                          ? '❌ स्मार्ट जांच अस्वीकृत'
                          : `✅ स्मार्ट जांच ${alert.aiDecision}`}
                      </span>
                    )}
                    <span className="font-mono font-extrabold text-sm text-slate-900">
                      {alert.ticketOrOrderId}
                    </span>
                    {!alert.read && (
                      <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-extrabold">
                        NEW
                      </span>
                    )}
                    {alert.telegramSent && (
                      <span className="px-2 py-0.5 rounded-full bg-sky-100 text-sky-800 text-[10px] font-bold">
                        Telegram ✅
                      </span>
                    )}
                    {alert.emailSent && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                        EmailJS ✅
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-semibold text-slate-500">
                      {alert.createdAt}
                    </span>
                    {!alert.read && (
                      <button
                        type="button"
                        onClick={() => onMarkRead([alert.id])}
                        title="Mark Read"
                        className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onDeleteAlert(alert.id)}
                      title="Delete Alert"
                      className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Body Details */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs text-slate-700">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1">
                    <p className="font-extrabold text-slate-900">
                      {alert.customerName}
                    </p>
                    <p className="font-mono font-bold text-slate-800">
                      {phoneDigits ? `+91 ${phoneDigits}` : 'Phone N/A'}
                    </p>
                    <p className="text-slate-600 leading-snug">
                      {alert.customerAddress || 'Address N/A'}
                    </p>
                  </div>

                  <div className="md:col-span-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-extrabold text-slate-900">
                        Amount: {formatINR(alert.amount || 0)}
                      </span>
                      {alert.paymentMode && (
                        <span className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-bold text-slate-700">
                          {alert.paymentMode}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-line text-slate-700 leading-snug">
                      {alert.productDetails}
                    </p>
                    {alert.reason && (
                      <p className="text-red-700 font-semibold">
                        Customer Issue: {alert.reason}
                      </p>
                    )}
                    {alert.aiDecision && (
                      <div
                        className={`mt-1.5 p-2 rounded-lg border text-[11px] ${
                          alert.aiDecision === 'Rejected' ||
                          alert.aiApproved === false
                            ? 'bg-rose-50 border-rose-200 text-rose-900'
                            : 'bg-emerald-50 border-emerald-200 text-emerald-950'
                        }`}
                      >
                        <p className="font-extrabold">
                          ऑटो-सिस्टम निर्णय: {alert.aiDecision}
                        </p>
                        {alert.aiDecisionReason && (
                          <p className="mt-0.5 leading-snug">
                            {alert.aiDecisionReason}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Uploaded Photo Preview if present */}
                {alert.photoUrl && (
                  <div className="flex items-center gap-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <button
                      type="button"
                      onClick={() => setZoomedPhoto(alert.photoUrl || null)}
                      className="w-16 h-16 rounded-lg overflow-hidden border border-amber-300 shrink-0 cursor-pointer"
                    >
                      <img
                        src={alert.photoUrl}
                        alt="Customer uploaded evidence"
                        className="w-full h-full object-cover"
                        loading="lazy"
                        decoding="async"
                      />
                    </button>
                    <div className="text-xs">
                      <p className="font-bold text-amber-950 inline-flex items-center gap-1">
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>Customer Uploaded Photo</span>
                      </p>
                      <p className="text-[11px] text-amber-800">
                        Tap thumbnail to view full size
                      </p>
                    </div>
                  </div>
                )}

                {/* Instant Alert Action Bar (WhatsApp + Gmail + Telegram + Call) */}
                <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-100">
                  <a
                    href={links.whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-9 px-3 rounded-xl bg-[#15803D] hover:bg-[#166534] text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Send to Admin WhatsApp</span>
                  </a>

                  <a
                    href={links.gmailUrl}
                    className="h-9 px-3 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                  >
                    <Mail className="w-3.5 h-3.5" />
                    <span>Instant Gmail Alert</span>
                  </a>

                  <button
                    type="button"
                    disabled={sendingId === alert.id}
                    onClick={() => void handleResendBackground(alert)}
                    className="h-9 px-3 rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {sendingId === alert.id
                        ? 'Sending...'
                        : 'Send Telegram / EmailJS'}
                    </span>
                  </button>

                  {phoneDigits && (
                    <a
                      href={`tel:+91${phoneDigits}`}
                      className="h-9 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <PhoneCall className="w-3.5 h-3.5" />
                      <span>Call Customer</span>
                    </a>
                  )}

                  {sendFeedback[alert.id] && (
                    <span className="text-[11px] font-bold text-slate-700 ml-1">
                      {sendFeedback[alert.id]}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Photo Lightbox */}
      {zoomedPhoto && (
        <div
          className="fixed inset-0 z-[90] bg-black/80 flex items-center justify-center p-4"
          onClick={() => setZoomedPhoto(null)}
        >
          <div
            className="relative max-w-lg w-full bg-white rounded-2xl p-2"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomedPhoto(null)}
              className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/70 text-white flex items-center justify-center cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
            <img
              src={zoomedPhoto}
              alt="Full customer upload"
              className="w-full max-h-[75vh] object-contain rounded-xl"
              loading="lazy"
              decoding="async"
            />
          </div>
        </div>
      )}
    </div>
  );
};
