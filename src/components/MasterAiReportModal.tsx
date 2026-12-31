import React, { useMemo, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  IndianRupee,
  RefreshCw,
  ShieldCheck,
  Store,
  Truck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  DeliveryPartnerKycApplication,
  MasterOperatingLogEntry,
  Product,
  StoreComplaint,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  buildMasterDailyReportSpeech,
  buildMasterInboxItems,
  computeMasterAccountingLedger,
  isTodayTimestamp,
} from '../utils/aiMasterEngine';
import {
  speakAdminHindi,
  stopAdminHindiSpeech,
} from '../utils/adminAutopilotEngine';
import { MasterAiInboxSection } from './MasterAiInboxSection';

interface MasterAiReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  orders: StoreOrder[];
  complaints: StoreComplaint[];
  products: Product[];
  storeSettings: StoreSettings;
  deliveryKycApplications?: DeliveryPartnerKycApplication[];
  masterLogs: MasterOperatingLogEntry[];
  isRunningCycle: boolean;
  onRunMasterCycleNow: () => void;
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
  initialSection?: 'report' | 'inbox';
}

export const MasterAiReportModal: React.FC<MasterAiReportModalProps> = ({
  isOpen,
  onClose,
  orders,
  complaints,
  products,
  storeSettings,
  deliveryKycApplications = [],
  masterLogs,
  isRunningCycle,
  onRunMasterCycleNow,
  onUpdateComplaint,
  onUpdateOrderTrackingNote,
  onAssignOrderRider,
  onResolveSecurityFlag,
  onJumpToOrder,
  onAppendMasterLogs,
  initialSection = 'report',
}) => {
  const [activeSection, setActiveSection] = useState<'report' | 'inbox'>(
    initialSection
  );
  const [isSpeaking, setIsSpeaking] = useState(false);

  const ledger = useMemo(
    () =>
      computeMasterAccountingLedger({
        orders,
        products,
        storeSettings,
      }),
    [orders, products, storeSettings]
  );

  const inboxItems = useMemo(
    () =>
      buildMasterInboxItems({
        orders,
        complaints,
        products,
        storeSettings,
      }),
    [orders, complaints, products, storeSettings]
  );

  const todayLogs = useMemo(
    () => masterLogs.filter((l) => isTodayTimestamp(l.timestampMs)),
    [masterLogs]
  );

  if (!isOpen) return null;

  const storeName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const escalatedCount = inboxItems.filter((i) => i.escalated).length;

  const handleToggleSpeech = () => {
    if (isSpeaking) {
      stopAdminHindiSpeech();
      setIsSpeaking(false);
      return;
    }
    const speechText = buildMasterDailyReportSpeech({
      storeName,
      ledger,
      todayLogsCount: todayLogs.length,
      inboxPendingCount: inboxItems.length,
      escalatedCount,
    });
    setIsSpeaking(true);
    speakAdminHindi(speechText, () => setIsSpeaking(false));
  };

  const countByKind = (kind: MasterOperatingLogEntry['kind']) =>
    todayLogs.filter((l) => l.kind === kind).length;

  return (
    <div className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-4xl max-h-[92vh] rounded-3xl bg-[#F8FAFC] border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="px-4 sm:px-6 py-4 bg-gradient-to-r from-slate-950 via-[#880E4F] to-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-11 h-11 rounded-2xl bg-white/15 border border-white/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6 text-[#FFE500]" />
            </span>
            <div className="min-w-0">
              <h3 className="font-display font-extrabold text-base sm:text-lg truncate">
                📊 आज का संपूर्ण ऑटो-हिसाब (दैनिक रिपोर्ट)
              </h3>
              <p className="text-[11px] sm:text-xs text-pink-100 truncate">
                {storeName} · Autonomous Mode:{' '}
                {storeSettings.aiAutopilotEnabled !== false ? 'ACTIVE 🟢' : 'PAUSED ⚪'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopAdminHindiSpeech();
              onClose();
            }}
            aria-label="Close Daily Report"
            className="w-10 h-10 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Sub-navigation & Quick Controls */}
        <div className="px-4 sm:px-6 py-2.5 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1">
            <button
              type="button"
              onClick={() => setActiveSection('report')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                activeSection === 'report'
                  ? 'bg-[#D81B60] text-white shadow-xs'
                  : 'text-slate-700'
              }`}
            >
              📊 आज का लेखा-जोखा &amp; ऑटो लॉग्स ({todayLogs.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveSection('inbox')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-extrabold cursor-pointer ${
                activeSection === 'inbox'
                  ? 'bg-indigo-700 text-white shadow-xs'
                  : 'text-slate-700'
              }`}
            >
              📬 24/7 मास्टर इनबॉक्स ({inboxItems.length})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleSpeech}
              className={`min-h-[36px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer ${
                isSpeaking
                  ? 'bg-red-600 text-white'
                  : 'bg-indigo-50 text-indigo-800 border border-indigo-200'
              }`}
            >
              {isSpeaking ? (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  <span>बोलना रोकें</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>🔊 हिंदी में हिसाब सुनें</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={onRunMasterCycleNow}
              disabled={isRunningCycle}
              className="min-h-[36px] px-3 rounded-xl bg-slate-900 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#FFE500] ${
                  isRunningCycle ? 'animate-spin' : ''
                }`}
              />
              <span>अभी ऑटो साइकिल चलाएँ</span>
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5">
          {activeSection === 'inbox' ? (
            <MasterAiInboxSection
              orders={orders}
              complaints={complaints}
              products={products}
              storeSettings={storeSettings}
              deliveryKycApplications={deliveryKycApplications}
              onUpdateComplaint={onUpdateComplaint}
              onUpdateOrderTrackingNote={onUpdateOrderTrackingNote}
              onAssignOrderRider={onAssignOrderRider}
              onResolveSecurityFlag={onResolveSecurityFlag}
              onJumpToOrder={(oid) => {
                onClose();
                onJumpToOrder?.(oid);
              }}
              onAppendMasterLogs={onAppendMasterLogs}
            />
          ) : (
            <>
              {/* 1. Today's Real-Time INR Accounting Ledger */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-display font-extrabold text-sm sm:text-base text-slate-900 inline-flex items-center gap-1.5">
                    <IndianRupee className="w-4 h-4 text-emerald-600" />
                    <span>आज का लाइव वित्तीय लेखा-जोखा (Real-Time INR Accounting)</span>
                  </h4>
                  <span className="text-[11px] font-bold text-slate-500 tabular-nums">
                    आज के ऑर्डर: {ledger.todayOrdersCount} · कुल डिलीवर्ड: {ledger.deliveredOrdersCount}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                  <div className="p-3 rounded-2xl bg-white border border-slate-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-slate-500">
                      आज की कुल बिक्री (Gross)
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-slate-900 tabular-nums mt-0.5">
                      {formatINR(ledger.todayGrossRevenue)}
                    </p>
                  </div>

                  <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-emerald-800">
                      शुद्ध एडमिन मुनाफ़ा (Net)
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-emerald-900 tabular-nums mt-0.5">
                      {formatINR(ledger.todayPlatformCommissionNet)}
                    </p>
                  </div>

                  <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-amber-800 inline-flex items-center gap-1">
                      <Store className="w-3 h-3" /> सेलर पेआउट शेयर
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-amber-950 tabular-nums mt-0.5">
                      {formatINR(ledger.todaySellerPayoutShare)}
                    </p>
                  </div>

                  <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-sky-800 inline-flex items-center gap-1">
                      <Truck className="w-3 h-3" /> राइडर कमाई (आज)
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-sky-950 tabular-nums mt-0.5">
                      {formatINR(ledger.todayRiderEarnings)}
                    </p>
                  </div>

                  <div className="p-3 rounded-2xl bg-purple-50 border border-purple-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-purple-800">
                      पेंडिंग COD नकद संग्रह
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-purple-950 tabular-nums mt-0.5">
                      {formatINR(ledger.todayPendingCodCash)}
                    </p>
                  </div>

                  <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 shadow-2xs">
                    <p className="text-[10px] font-bold text-rose-800">
                      कैंसिल / रिटर्न रिफंड
                    </p>
                    <p className="font-display font-extrabold text-base sm:text-lg text-rose-900 tabular-nums mt-0.5">
                      {formatINR(ledger.todayRefundsAmount)}
                    </p>
                  </div>
                </div>

                {/* All-Time Cumulative Totals */}
                <div className="p-3 rounded-2xl bg-slate-900 text-white flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span>
                    🏛️ <strong className="text-[#FFE500]">कुल ऑल-टाइम ग्रॉस:</strong>{' '}
                    {formatINR(ledger.allTimeGrossRevenue)}
                  </span>
                  <span>
                    💼 <strong className="text-emerald-300">नेट प्लेटफ़ॉर्म प्रॉफिट:</strong>{' '}
                    {formatINR(ledger.allTimePlatformNetProfit)}
                  </span>
                  <span>
                    🏪 <strong className="text-amber-300">कुल सेलर शेयर:</strong>{' '}
                    {formatINR(ledger.allTimeSellerPayoutShare)}
                  </span>
                  <span>
                    🛵 <strong className="text-sky-300">कुल राइडर पेआउट:</strong>{' '}
                    {formatINR(ledger.allTimeRiderEarnings)}
                  </span>
                </div>
              </div>

              {/* 2. Autonomous AI Operations Summary Counters */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">
                    🛵 राइडर ऑटो-असाइन / रिकवरी
                  </p>
                  <p className="font-display font-extrabold text-xl text-indigo-700 mt-0.5 tabular-nums">
                    {countByKind('rider_assigned') + countByKind('crisis_reassigned')}
                  </p>
                </div>
                <div className="p-3 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">
                    📦 ऑर्डर व सेलर संचालन
                  </p>
                  <p className="font-display font-extrabold text-xl text-emerald-700 mt-0.5 tabular-nums">
                    {countByKind('order_orchestrated') + countByKind('seller_nudged')}
                  </p>
                </div>
                <div className="p-3 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">
                    💬 इनबॉक्स व स्पैम सफ़ाई
                  </p>
                  <p className="font-display font-extrabold text-xl text-pink-700 mt-0.5 tabular-nums">
                    {countByKind('inbox_resolved') + countByKind('spam_cleaned')}
                  </p>
                </div>
                <div className="p-3 rounded-2xl bg-white border border-slate-200">
                  <p className="text-[11px] font-bold text-slate-500">
                    🛡️ फ्रॉड शील्ड व सेल्फ़-हील
                  </p>
                  <p className="font-display font-extrabold text-xl text-amber-700 mt-0.5 tabular-nums">
                    {countByKind('fraud_shield') + countByKind('watchdog_healed')}
                  </p>
                </div>
              </div>

              {/* 3. Today's Complete Autonomous Activity Log */}
              <div className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
                  <h4 className="font-display font-extrabold text-sm text-slate-900 inline-flex items-center gap-1.5">
                    <Activity className="w-4 h-4 text-[#D81B60]" />
                    <span>आज के सभी स्वचालित कार्य (Today&apos;s Autonomous Log)</span>
                  </h4>
                  <span className="text-[11px] font-bold text-slate-500">
                    कुल {masterLogs.length} लॉग्स (आज: {todayLogs.length})
                  </span>
                </div>

                {masterLogs.length === 0 ? (
                  <div className="p-6 text-center space-y-2">
                    <Bot className="w-8 h-8 text-slate-400 mx-auto" />
                    <p className="text-xs font-bold text-slate-700">
                      अभी तक कोई नई ऑटो-एक्शन आवश्यकता नहीं पड़ी — सिस्टम 100% स्वस्थ है!
                    </p>
                    <p className="text-[11px] text-slate-500">
                      नया ऑर्डर आते ही राइडर असाइनमेंट, सेलर SLA टाइमर व सुरक्षा जांच स्वतः यहाँ दर्ज होंगी।
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[340px] overflow-y-auto">
                    {masterLogs.slice(0, 60).map((entry) => (
                      <div
                        key={entry.id}
                        className="px-4 py-2.5 flex items-start justify-between gap-3 hover:bg-slate-50/70"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`w-2.5 h-2.5 rounded-full shrink-0 mt-1.5 ${
                              entry.severity === 'emergency'
                                ? 'bg-red-600'
                                : entry.severity === 'warning'
                                  ? 'bg-amber-500'
                                  : entry.severity === 'success'
                                    ? 'bg-emerald-600'
                                    : 'bg-indigo-500'
                            }`}
                          />
                          <div className="min-w-0">
                            <p className="text-xs font-extrabold text-slate-900">
                              {entry.titleHindi}
                            </p>
                            <p className="text-[11px] text-slate-600">
                              {entry.detailHindi}
                            </p>
                          </div>
                        </div>
                        <span className="text-[10px] font-semibold text-slate-400 whitespace-nowrap shrink-0">
                          {entry.timestampLabel}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Zero Auto-Block Guarantee Note */}
              <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center gap-2.5 text-xs text-emerald-900">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>
                  <strong className="font-extrabold">सुरक्षा नियम सक्रिय:</strong> ऑटो-सुरक्षा केवल डुप्लीकेट COD व संदिग्ध रिटर्न पर ओनर अलर्ट (Email + Telegram) भेजती है — किसी भी रियल ग्राहक, सेलर या राइडर अकाउंट को स्वतः ब्लॉक नहीं करती।
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
