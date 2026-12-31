import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  MessageCircle,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Store,
  Truck,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  DeliveryPartnerKycApplication,
  MasterInboxItem,
  MasterOperatingLogEntry,
  Product,
  StoreComplaint,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  buildMasterInboxItems,
  formatNowLabel,
  getActiveRidersWithLoad,
  MasterInboxGeminiResolution,
  resolveMasterInboxWithGemini,
} from '../utils/aiMasterEngine';

interface MasterAiInboxSectionProps {
  orders: StoreOrder[];
  complaints: StoreComplaint[];
  products: Product[];
  storeSettings: StoreSettings;
  deliveryKycApplications?: DeliveryPartnerKycApplication[];
  onUpdateComplaint: (
    complaintId: string,
    updates: Partial<
      Pick<
        StoreComplaint,
        'status' | 'adminNote' | 'aiReply' | 'autoResolvedAt' | 'resolvedAt'
      >
    >
  ) => void;
  onUpdateOrderTrackingNote: (orderId: string, note: string) => void;
  onAssignOrderRider?: (
    orderId: string,
    riderId: string,
    riderName: string,
    note?: string
  ) => void;
  onResolveSecurityFlag?: (flagId: string) => void;
  onJumpToOrder?: (orderId: string) => void;
  onAppendMasterLogs?: (logs: MasterOperatingLogEntry[]) => void;
}

export const MasterAiInboxSection: React.FC<MasterAiInboxSectionProps> = ({
  orders,
  complaints,
  products,
  storeSettings,
  deliveryKycApplications = [],
  onUpdateComplaint,
  onUpdateOrderTrackingNote,
  onAssignOrderRider,
  onResolveSecurityFlag,
  onJumpToOrder,
  onAppendMasterLogs,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'escalated'>('all');
  const [isResolvingAll, setIsResolvingAll] = useState(false);
  const [resolvingItemId, setResolvingItemId] = useState<string | null>(null);
  const [resolutionsById, setResolutionsById] = useState<
    Record<string, MasterInboxGeminiResolution>
  >({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastBatchSummary, setLastBatchSummary] = useState<string | null>(null);

  const inboxItems = useMemo(
    () =>
      buildMasterInboxItems({
        orders,
        complaints,
        products,
        storeSettings,
      }).map((item) => {
        const res = resolutionsById[item.id];
        if (!res) return item;
        return {
          ...item,
          escalated: res.escalateToAdmin,
          priority: res.priority,
          aiResolved: !res.escalateToAdmin,
          aiResolutionHindi: res.resolutionHindi,
          aiActionTakenHindi: res.actionTakenHindi,
          escalationReasonHindi: res.escalationReasonHindi,
        };
      }),
    [orders, complaints, products, storeSettings, resolutionsById]
  );

  const escalatedCount = inboxItems.filter((i) => i.escalated).length;
  const visibleItems =
    filterMode === 'escalated'
      ? inboxItems.filter((i) => i.escalated)
      : inboxItems;

  const activeRiders = useMemo(
    () => getActiveRidersWithLoad(orders, storeSettings, deliveryKycApplications),
    [orders, storeSettings, deliveryKycApplications]
  );

  const applyResolutions = (
    targetItems: MasterInboxItem[],
    resolutions: MasterInboxGeminiResolution[]
  ) => {
    const now = Date.now();
    const nowLabel = formatNowLabel(now);
    const nextMap: Record<string, MasterInboxGeminiResolution> = {
      ...resolutionsById,
    };
    const newLogs: MasterOperatingLogEntry[] = [];
    let resolvedCount = 0;
    let escalatedNow = 0;

    resolutions.forEach((res) => {
      nextMap[res.id] = res;
      const item = targetItems.find((i) => i.id === res.id);
      if (!item) return;

      if (res.escalateToAdmin) {
        escalatedNow += 1;
      } else {
        resolvedCount += 1;
      }

      if (item.category === 'customer_complaint' && !res.escalateToAdmin) {
        onUpdateComplaint(item.refId, {
          status: 'Auto-Resolved by AI',
          aiReply: res.resolutionHindi,
          adminNote: res.actionTakenHindi,
          autoResolvedAt: nowLabel,
          resolvedAt: nowLabel,
        });
      } else if (item.category === 'seller_delay' && res.resolutionHindi) {
        onUpdateOrderTrackingNote(
          item.refId,
          `⏳ ऑटो-सिस्टम अपडेट: ${res.resolutionHindi}`
        );
      } else if (
        item.category === 'rider_issue' &&
        res.internalAction === 'reassign_rider' &&
        onAssignOrderRider
      ) {
        const order = orders.find((o) => o.orderId === item.refId);
        const backup = activeRiders.find((r) => r.id !== order?.assignedRiderId);
        if (backup) {
          onAssignOrderRider(
            item.refId,
            backup.id,
            backup.name,
            `🔄 मास्टर इनबॉक्स री-असाइन: ${res.resolutionHindi}`
          );
        } else {
          onUpdateOrderTrackingNote(
            item.refId,
            `🛵 ऑटो डिलीवरी सहायता: ${res.resolutionHindi}`
          );
        }
      } else if (item.category === 'fraud_shield' && !res.escalateToAdmin) {
        onResolveSecurityFlag?.(item.refId);
      }

      newLogs.push({
        id: `log_gemini_inbox_${item.refId}_${now}`,
        kind: 'inbox_resolved',
        titleHindi: res.escalateToAdmin
          ? `🚨 एडमिन के लिए एस्केलेट: ${item.refId}`
          : `🤖 ऑटो इनबॉक्स समाधान: ${item.refId}`,
        detailHindi: `${res.actionTakenHindi} — ${res.resolutionHindi}`,
        refId: item.refId,
        timestampMs: now,
        timestampLabel: nowLabel,
        severity: res.escalateToAdmin ? 'emergency' : 'success',
      });
    });

    setResolutionsById(nextMap);
    if (newLogs.length > 0) {
      onAppendMasterLogs?.(newLogs);
    }
    setLastBatchSummary(
      `✅ ऑटो-सिस्टम ने ${resolvedCount} मामले स्वतः हल किए${
        escalatedNow > 0
          ? ` · 🚨 ${escalatedNow} गंभीर मामले एडमिन समीक्षा के लिए रखे गए।`
          : ' — कोई इमरजेंसी लंबित नहीं है!'
      }`
    );
  };

  const handleResolveAllWithGemini = async () => {
    if (inboxItems.length === 0) return;
    setIsResolvingAll(true);
    setErrorMsg(null);
    setLastBatchSummary(null);
    try {
      const result = await resolveMasterInboxWithGemini(
        storeSettings.shopName || 'ZivkoShop',
        inboxItems.slice(0, 10)
      );
      if (!result.ok || !result.resolutions) {
        setErrorMsg(result.error || 'ऑटो-समाधान असफल रहा।');
        return;
      }
      applyResolutions(inboxItems, result.resolutions);
    } finally {
      setIsResolvingAll(false);
    }
  };

  const handleResolveSingleWithGemini = async (item: MasterInboxItem) => {
    setResolvingItemId(item.id);
    setErrorMsg(null);
    try {
      const result = await resolveMasterInboxWithGemini(
        storeSettings.shopName || 'ZivkoShop',
        [item]
      );
      if (!result.ok || !result.resolutions) {
        setErrorMsg(result.error || 'ऑटो-समाधान असफल रहा।');
        return;
      }
      applyResolutions([item], result.resolutions);
    } finally {
      setResolvingItemId(null);
    }
  };

  const getCategoryIcon = (cat: MasterInboxItem['category']) => {
    switch (cat) {
      case 'customer_complaint':
        return <MessageCircle className="w-4 h-4 text-indigo-600" />;
      case 'seller_delay':
        return <Store className="w-4 h-4 text-amber-600" />;
      case 'rider_issue':
        return <Truck className="w-4 h-4 text-rose-600" />;
      case 'return_inspection':
        return <RefreshCw className="w-4 h-4 text-pink-600" />;
      case 'fraud_shield':
        return <ShieldAlert className="w-4 h-4 text-red-600" />;
    }
  };

  return (
    <div className="rounded-2xl bg-white border-2 border-indigo-200 overflow-hidden shadow-xs">
      <div className="px-4 py-3.5 bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
            <Bot className="w-5 h-5 text-[#FFE500]" />
          </span>
          <div className="min-w-0">
            <h4 className="font-display font-extrabold text-sm sm:text-base truncate">
              📬 24/7 मास्टर कमांड इनबॉक्स व विवाद समाधान
            </h4>
            <p className="text-[11px] text-indigo-200 truncate">
              ग्राहक चैट + सेलर अलर्ट + राइडर समस्या + लाइव स्मार्ट रिटर्न जांच एक ही जगह
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleResolveAllWithGemini()}
          disabled={isResolvingAll || inboxItems.length === 0}
          className="min-h-[38px] px-3.5 rounded-xl bg-[#FFE500] hover:bg-yellow-300 text-slate-950 font-display font-extrabold text-xs inline-flex items-center gap-1.5 cursor-pointer touch-manipulation disabled:opacity-50"
        >
          {isResolvingAll ? (
            <>
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>ऑटो-सिस्टम हल कर रहा है...</span>
            </>
          ) : (
            <>
              <Sparkles className="w-3.5 h-3.5" />
              <span>🤖 ऑटो-सिस्टम से सभी मामले हल करें ({inboxItems.length})</span>
            </>
          )}
        </button>
      </div>

      <div className="p-3.5 sm:p-4 space-y-3">
        {/* Filter Switch */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
            <button
              type="button"
              onClick={() => setFilterMode('all')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                filterMode === 'all'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600'
              }`}
            >
              सभी सक्रिय ({inboxItems.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterMode('escalated')}
              className={`px-3 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                filterMode === 'escalated'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'text-red-700'
              }`}
            >
              🚨 केवल एडमिन इमरजेंसी ({escalatedCount})
            </button>
          </div>

          <span className="text-[11px] font-semibold text-slate-500">
            सामान्य मामले ऑटो-सिस्टम खुद निपटाता है
          </span>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {lastBatchSummary && (
          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
            {lastBatchSummary}
          </div>
        )}

        {visibleItems.length === 0 ? (
          <div className="p-6 rounded-xl bg-emerald-50/70 border border-emerald-200 text-center space-y-1">
            <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
            <p className="font-display font-extrabold text-sm text-emerald-950">
              {filterMode === 'escalated'
                ? '✅ कोई भी गंभीर इमरजेंसी एडमिन के लिए लंबित नहीं है!'
                : '🎉 पूरा मास्टर इनबॉक्स साफ़ है — कोई लंबित समस्या नहीं!'}
            </p>
            <p className="text-xs text-emerald-800">
              ऑटो-सिस्टम इंजन बैकग्राउंड में सभी ऑर्डर, सेलर और राइडर को 24x7 संभाल रहा है।
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {visibleItems.map((item) => {
              const isBusy = resolvingItemId === item.id;
              return (
                <div
                  key={item.id}
                  className={`p-3 rounded-xl border space-y-2 ${
                    item.priority === 'emergency' || item.escalated
                      ? 'bg-red-50/50 border-red-200'
                      : item.priority === 'high'
                        ? 'bg-amber-50/50 border-amber-200'
                        : 'bg-slate-50/70 border-slate-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                        {getCategoryIcon(item.category)}
                      </span>
                      <div className="min-w-0">
                        <p className="font-display font-extrabold text-xs sm:text-sm text-slate-900">
                          {item.title}
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {item.customerName}
                          {item.amount > 0 ? ` · ${formatINR(item.amount)}` : ''}
                          {item.createdAtLabel ? ` · ${item.createdAtLabel}` : ''}
                        </p>
                      </div>
                    </div>

                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold shrink-0 ${
                        item.escalated || item.priority === 'emergency'
                          ? 'bg-red-600 text-white'
                          : item.priority === 'high'
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-indigo-100 text-indigo-800'
                      }`}
                    >
                      {item.escalated
                        ? '🚨 ADMIN REVIEW'
                        : item.priority === 'high'
                          ? 'HIGH'
                          : 'ROUTINE'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-800 leading-relaxed">
                    {item.detail}
                  </p>

                  {item.aiResolutionHindi && (
                    <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs space-y-1">
                      <p className="font-extrabold text-emerald-900">
                        🤖 ऑटो समाधान: {item.aiActionTakenHindi || 'प्रोसेस्ड'}
                      </p>
                      <p className="text-emerald-950">{item.aiResolutionHindi}</p>
                      {item.escalationReasonHindi && (
                        <p className="text-[11px] font-bold text-red-700">
                          ⚠️ कारण: {item.escalationReasonHindi}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button
                      type="button"
                      onClick={() => void handleResolveSingleWithGemini(item)}
                      disabled={isBusy}
                      className="min-h-[34px] px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                    >
                      {isBusy ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-[#FFE500]" />
                      )}
                      <span>ऑटो-सिस्टम से हल करें</span>
                    </button>

                    {(item.category === 'rider_issue' ||
                      item.category === 'seller_delay' ||
                      item.category === 'return_inspection') &&
                      onJumpToOrder && (
                        <button
                          type="button"
                          onClick={() => onJumpToOrder(item.refId)}
                          className="min-h-[34px] px-3 rounded-lg bg-white border border-slate-300 text-slate-800 text-[11px] font-bold cursor-pointer hover:bg-slate-50"
                        >
                          ऑर्डर खोलें →
                        </button>
                      )}

                    {item.category === 'fraud_shield' && onResolveSecurityFlag && (
                      <button
                        type="button"
                        onClick={() => onResolveSecurityFlag(item.refId)}
                        className="min-h-[34px] px-3 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold cursor-pointer"
                      >
                        ✅ सुरक्षित मार्क करें
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
