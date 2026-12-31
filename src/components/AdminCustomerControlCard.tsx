import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Bot,
  CheckCircle2,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
  Store,
  Trash2,
  Truck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  AiSecurityFlag,
  SecurityFlagRole,
  StoreOrder,
  StoreSettings,
} from '../types';
import { normalizeTenDigitMobile } from '../utils/aiSecurityMonitor';
import {
  updateAdminRider,
  updateAdminSeller,
} from '../utils/serverAuthClient';

interface AdminCustomerControlCardProps {
  storeSettings: StoreSettings;
  orders?: StoreOrder[];
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onStatusChanged?: () => void;
}

export const AdminCustomerControlCard: React.FC<
  AdminCustomerControlCardProps
> = ({
  storeSettings,
  orders = [],
  onUpdateStoreSettings,
  onStatusChanged,
}) => {
  const [roleFilter, setRoleFilter] = useState<'all' | SecurityFlagRole>('all');
  const [manualMobile, setManualMobile] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [busyFlagId, setBusyFlagId] = useState<string | null>(null);
  const [feedbackMsg, setFeedbackMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const blockedCustomers = useMemo(() => {
    const raw = Array.isArray(storeSettings.blockedCustomerMobiles)
      ? storeSettings.blockedCustomerMobiles
      : [];
    return Array.from(
      new Set(
        raw
          .map((m) => normalizeTenDigitMobile(m))
          .filter((m) => m.length === 10)
      )
    );
  }, [storeSettings.blockedCustomerMobiles]);

  const blockedSet = useMemo(
    () => new Set(blockedCustomers),
    [blockedCustomers]
  );

  const aiFlags = useMemo(() => {
    const raw = Array.isArray(storeSettings.aiSecurityFlags)
      ? storeSettings.aiSecurityFlags
      : [];
    return [...raw].sort((a, b) => (b.timestampMs || 0) - (a.timestampMs || 0));
  }, [storeSettings.aiSecurityFlags]);

  const unresolvedFlagsCount = useMemo(
    () => aiFlags.filter((f) => !f.resolved).length,
    [aiFlags]
  );

  const filteredFlags = useMemo(() => {
    return aiFlags.filter((f) => {
      if (roleFilter !== 'all' && f.role !== roleFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.trim().toLowerCase();
        return (
          f.name.toLowerCase().includes(q) ||
          f.mobile.toLowerCase().includes(q) ||
          f.reason.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [aiFlags, roleFilter, searchTerm]);

  // Unique customers seen in orders (sorted by cancellation count / recency)
  const customerDirectory = useMemo(() => {
    const map = new Map<
      string,
      {
        mobile: string;
        name: string;
        totalOrders: number;
        cancelledCount: number;
        lastOrderAt: number;
      }
    >();
    orders.forEach((order) => {
      const mob = normalizeTenDigitMobile(order.customerMobile);
      if (mob.length !== 10) return;
      const existing = map.get(mob);
      const isCancelled = order.status === 'Cancelled';
      if (!existing) {
        map.set(mob, {
          mobile: mob,
          name: order.customerName || 'Customer',
          totalOrders: 1,
          cancelledCount: isCancelled ? 1 : 0,
          lastOrderAt: order.createdTimestamp || 0,
        });
      } else {
        existing.totalOrders += 1;
        if (isCancelled) existing.cancelledCount += 1;
        if ((order.createdTimestamp || 0) > existing.lastOrderAt) {
          existing.lastOrderAt = order.createdTimestamp || 0;
          if (order.customerName) existing.name = order.customerName;
        }
      }
    });
    const list = Array.from(map.values()).sort(
      (a, b) =>
        b.cancelledCount - a.cancelledCount || b.lastOrderAt - a.lastOrderAt
    );
    if (!searchTerm.trim()) return list.slice(0, 12);
    const q = searchTerm.trim().toLowerCase();
    return list
      .filter(
        (c) =>
          c.mobile.includes(q) || c.name.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [orders, searchTerm]);

  const showSuccess = (msg: string) => {
    setErrorMsg('');
    setFeedbackMsg(msg);
    window.setTimeout(() => {
      setFeedbackMsg((cur) => (cur === msg ? '' : cur));
    }, 3500);
  };

  const handleToggleCustomerBlock = (mobileRaw: string, shouldBlock: boolean) => {
    const mob = normalizeTenDigitMobile(mobileRaw);
    if (mob.length !== 10) {
      setErrorMsg('कृपया सही 10 अंकों का ग्राहक मोबाइल नंबर दर्ज करें।');
      return;
    }
    const nextBlocked = shouldBlock
      ? Array.from(new Set([mob, ...blockedCustomers]))
      : blockedCustomers.filter((m) => m !== mob);

    onUpdateStoreSettings({
      ...storeSettings,
      blockedCustomerMobiles: nextBlocked,
    });
    setManualMobile('');
    showSuccess(
      shouldBlock
        ? `🚫 ग्राहक +91 ${mob} को ब्लॉक कर दिया गया है (बाकी सभी ग्राहक सामान्य रूप से खरीदारी कर सकते हैं)।`
        : `✅ ग्राहक +91 ${mob} को अनब्लॉक (चालू) कर दिया गया है।`
    );
  };

  const handleToggleFlagResolved = (flagId: string, resolved: boolean) => {
    const nextFlags = aiFlags.map((f) =>
      f.id === flagId ? { ...f, resolved } : f
    );
    onUpdateStoreSettings({
      ...storeSettings,
      aiSecurityFlags: nextFlags,
    });
  };

  const handleDeleteFlag = (flagId: string) => {
    const nextFlags = aiFlags.filter((f) => f.id !== flagId);
    onUpdateStoreSettings({
      ...storeSettings,
      aiSecurityFlags: nextFlags,
    });
  };

  const handleClearResolvedFlags = () => {
    const nextFlags = aiFlags.filter((f) => !f.resolved);
    onUpdateStoreSettings({
      ...storeSettings,
      aiSecurityFlags: nextFlags,
    });
  };

  const handleActionOnFlagUser = async (
    flag: AiSecurityFlag,
    shouldBlock: boolean
  ) => {
    setErrorMsg('');
    if (flag.role === 'customer') {
      const mob = normalizeTenDigitMobile(flag.mobile);
      if (mob.length !== 10) {
        setErrorMsg(
          'इस ग्राहक का 10 अंकों का वैध मोबाइल उपलब्ध नहीं है — आप इसे केवल Dismiss कर सकते हैं।'
        );
        return;
      }
      handleToggleCustomerBlock(mob, shouldBlock);
      return;
    }

    if (!flag.userId) {
      setErrorMsg(
        `इस ${flag.role === 'seller' ? 'दुकानदार' : 'डिलीवरी बॉय'} की ID अभी उपलब्ध नहीं है — नीचे संबंधित कार्ड से Block/Unblock करें।`
      );
      return;
    }

    setBusyFlagId(flag.id);
    try {
      if (flag.role === 'seller') {
        const res = await updateAdminSeller(flag.userId, {
          active: !shouldBlock,
        });
        if (!res.ok) {
          setErrorMsg(res.error || 'दुकानदार की स्थिति अपडेट नहीं हो सकी।');
          return;
        }
        onUpdateStoreSettings({
          ...storeSettings,
          sellersSync: res.publicSellers,
        });
        onStatusChanged?.();
        showSuccess(
          shouldBlock
            ? `🚫 दुकानदार "${flag.name}" को Block कर दिया गया है।`
            : `✅ दुकानदार "${flag.name}" को Unblock कर दिया गया है।`
        );
      } else {
        const res = await updateAdminRider(flag.userId, {
          active: !shouldBlock,
        });
        if (!res.ok) {
          setErrorMsg(res.error || 'डिलीवरी बॉय की स्थिति अपडेट नहीं हो सकी।');
          return;
        }
        onUpdateStoreSettings({
          ...storeSettings,
          deliveryRidersSync: res.publicRiders.map((r) => ({
            id: r.id,
            name: r.name,
            mobileMasked: r.mobileMasked,
            active: r.active,
            pinVersion: r.pinVersion,
            pinLength: r.pinLength,
          })),
        });
        onStatusChanged?.();
        showSuccess(
          shouldBlock
            ? `🚫 डिलीवरी बॉय "${flag.name}" को Block कर दिया गया है।`
            : `✅ डिलीवरी बॉय "${flag.name}" को Unblock कर दिया गया है।`
        );
      }
    } finally {
      setBusyFlagId(null);
    }
  };

  const renderRoleBadge = (role: SecurityFlagRole) => {
    if (role === 'seller') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 border border-teal-300 text-[10px] font-black inline-flex items-center gap-1">
          <Store className="w-3 h-3" />
          <span>दुकानदार (Seller)</span>
        </span>
      );
    }
    if (role === 'delivery') {
      return (
        <span className="px-2 py-0.5 rounded-full bg-blue-100 text-blue-900 border border-blue-300 text-[10px] font-black inline-flex items-center gap-1">
          <Truck className="w-3 h-3" />
          <span>डिलीवरी बॉय (Rider)</span>
        </span>
      );
    }
    return (
      <span className="px-2 py-0.5 rounded-full bg-pink-100 text-pink-900 border border-pink-300 text-[10px] font-black inline-flex items-center gap-1">
        <Users className="w-3 h-3" />
        <span>ग्राहक (Customer)</span>
      </span>
    );
  };

  const isFlagUserCurrentlyBlocked = (flag: AiSecurityFlag): boolean => {
    if (flag.role === 'customer') {
      const mob = normalizeTenDigitMobile(flag.mobile);
      return mob.length === 10 && blockedSet.has(mob);
    }
    if (flag.role === 'seller' && flag.userId) {
      const s = (storeSettings.sellersSync || []).find(
        (item) => item.id === flag.userId
      );
      return s ? !s.active : false;
    }
    if (flag.role === 'delivery' && flag.userId) {
      const r = (storeSettings.deliveryRidersSync || []).find(
        (item) => item.id === flag.userId
      );
      return r ? !r.active : false;
    }
    return false;
  };

  return (
    <section
      aria-label="Customer Control and Auto-Security Center"
      className="rounded-2xl border-2 border-[#D81B60]/40 bg-white shadow-md overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 sm:px-5 py-3.5 bg-gradient-to-r from-[#880E4F] via-[#AD1457] to-[#D81B60] text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
            <ShieldAlert className="w-5 h-5 text-[#FFE500]" />
          </span>
          <div className="min-w-0">
            <h3 className="font-display font-extrabold text-sm sm:text-base leading-tight">
              🛡️ ग्राहक सिंगल-पर्सन ब्लॉक नियंत्रण (Single-Customer &amp; ऑटो-सुरक्षा अलर्ट)
            </h3>
            <p className="text-[11px] text-pink-100 mt-0.5">
              ऑटो-सुरक्षा कभी अपने आप Block नहीं करेगी — केवल Email व Telegram अलर्ट भेजेगा। यहाँ से आप केवल किसी एक दोषी व्यक्ति को 1-Tap में Block या Unblock कर सकते हैं।
            </p>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {unresolvedFlagsCount > 0 && (
            <span className="px-2.5 py-1 rounded-lg bg-[#FFE500] text-slate-950 text-[11px] font-black">
              🤖 {unresolvedFlagsCount} ऑटो-सुरक्षा अलर्ट
            </span>
          )}
          <span className="px-2.5 py-1 rounded-lg bg-white/15 border border-white/25 text-white text-[11px] font-extrabold">
            🚫 {blockedCustomers.length} Blocked
          </span>
        </div>
      </div>

      <div className="p-4 sm:p-5 space-y-4">
        {errorMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold flex items-center justify-between gap-2">
            <span>⚠️ {errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg('')}
              className="text-red-700 font-black px-1.5 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}
        {feedbackMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-bold flex items-center justify-between gap-2">
            <span>{feedbackMsg}</span>
            <button
              type="button"
              onClick={() => setFeedbackMsg('')}
              className="text-emerald-700 font-black px-1.5 cursor-pointer"
            >
              ✕
            </button>
          </div>
        )}

        {/* 1. MANUAL 10-DIGIT CUSTOMER BLOCK / UNBLOCK INPUT */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-pink-50/70 border-2 border-pink-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs sm:text-sm font-extrabold text-[#880E4F] flex items-center gap-1.5">
                <Phone className="w-4 h-4" />
                <span>किसी भी ग्राहक को 1-Tap Block / Unblock करें (10-Digit Mobile)</span>
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                ब्लॉक करने पर केवल उसी ग्राहक का ऐप/चेकआउट लॉक होगा — बाकी सभी ग्राहक सामान्य रूप से ऑर्डर कर पाएंगे।
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Phone className="w-4 h-4 text-[#D81B60] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="tel"
                inputMode="numeric"
                maxLength={10}
                value={manualMobile}
                onChange={(e) =>
                  setManualMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                }
                placeholder="10 अंकों का ग्राहक मोबाइल नंबर (जैसे 9876543210)"
                className="w-full h-11 pl-9 pr-3 rounded-xl bg-white border-2 border-pink-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:border-[#D81B60]"
              />
            </div>
            {manualMobile.length === 10 && blockedSet.has(manualMobile) ? (
              <button
                type="button"
                onClick={() => handleToggleCustomerBlock(manualMobile, false)}
                className="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <UserCheck className="w-4 h-4" />
                <span>✅ Unblock (चालू करें)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => handleToggleCustomerBlock(manualMobile, true)}
                className="min-h-[44px] px-4 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
              >
                <Ban className="w-4 h-4" />
                <span>🚫 Block Only This Customer</span>
              </button>
            )}
          </div>

          {/* Active Blocked Customers Chips */}
          {blockedCustomers.length > 0 ? (
            <div className="pt-2 border-t border-pink-200 space-y-2">
              <p className="text-[11px] font-extrabold text-red-900">
                🚫 अभी ब्लॉक किए गए ग्राहक ({blockedCustomers.length}):
              </p>
              <div className="flex flex-wrap gap-2">
                {blockedCustomers.map((mob) => (
                  <div
                    key={mob}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-red-600 text-white text-xs font-mono font-bold shadow-xs"
                  >
                    <span>+91 {mob}</span>
                    <button
                      type="button"
                      onClick={() => handleToggleCustomerBlock(mob, false)}
                      className="px-2 py-0.5 rounded-lg bg-white text-emerald-800 hover:bg-emerald-50 text-[11px] font-sans font-extrabold cursor-pointer"
                    >
                      ✅ Unblock (चालू करें)
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-[11px] font-bold text-emerald-800 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>अभी कोई भी ग्राहक ब्लॉक नहीं है।</span>
            </p>
          )}
        </div>

        {/* 2. AI ALERT-ONLY SECURITY FEED (ALL 3 ROLES) */}
        <div className="p-3.5 sm:p-4 rounded-2xl bg-amber-50/75 border-2 border-amber-300 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <Bot className="w-4 h-4" />
              </div>
              <div>
                <h4 className="text-xs sm:text-sm font-extrabold text-slate-900">
                  🤖 ऑटो-सुरक्षा संदिग्ध गतिविधि अलर्ट (संदिग्ध यूज़र — केवल अलर्ट)
                </h4>
                <p className="text-[11px] text-slate-600">
                  नकली नंबर, बार-बार गलत OTP/PIN, बार-बार कैंसिलेशन, या देरी की सूचना
                </p>
              </div>
            </div>
            {aiFlags.some((f) => f.resolved) && (
              <button
                type="button"
                onClick={handleClearResolvedFlags}
                className="h-8 px-2.5 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-slate-700 hover:bg-amber-100 cursor-pointer"
              >
                हल किए अलर्ट साफ करें
              </button>
            )}
          </div>

          {/* Search & Role Filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="नाम, मोबाइल या कारण खोजें..."
                className="w-full h-9 pl-8 pr-7 rounded-lg bg-white border border-amber-200 text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: `सभी (${aiFlags.length})` },
                  {
                    id: 'customer',
                    label: `ग्राहक (${aiFlags.filter((f) => f.role === 'customer').length})`,
                  },
                  {
                    id: 'seller',
                    label: `दुकानदार (${aiFlags.filter((f) => f.role === 'seller').length})`,
                  },
                  {
                    id: 'delivery',
                    label: `डिलीवरी (${aiFlags.filter((f) => f.role === 'delivery').length})`,
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setRoleFilter(tab.id)}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                    roleFilter === tab.id
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 border border-amber-200 hover:bg-amber-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {filteredFlags.length === 0 ? (
            <div className="p-3 rounded-xl bg-white border border-amber-200 text-xs font-bold text-slate-700 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>
                अभी कोई संदिग्ध सुरक्षा अलर्ट नहीं है — सभी ग्राहक, दुकानदार और डिलीवरी पार्टनर सामान्य हैं।
              </span>
            </div>
          ) : (
            <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
              {filteredFlags.map((flag) => {
                const isBlocked = isFlagUserCurrentlyBlocked(flag);
                const cleanMob = normalizeTenDigitMobile(flag.mobile);
                const canDirectBlock =
                  flag.role === 'customer'
                    ? cleanMob.length === 10
                    : Boolean(flag.userId);
                return (
                  <div
                    key={flag.id}
                    className={`p-3 rounded-xl border-2 space-y-2 ${
                      flag.resolved
                        ? 'bg-slate-50 border-slate-200 opacity-80'
                        : flag.severity === 'high'
                          ? 'bg-red-50/75 border-red-300'
                          : 'bg-white border-amber-300'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {renderRoleBadge(flag.role)}
                          <span className="text-xs font-extrabold text-slate-900">
                            {flag.name}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-mono text-[11px] font-bold">
                            {cleanMob.length === 10 ? `+91 ${cleanMob}` : flag.mobile}
                          </span>
                          {isBlocked && (
                            <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black">
                              🚫 Blocked
                            </span>
                          )}
                          {flag.resolved && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                              ✓ Resolved
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-bold text-red-900 flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                          <span>{flag.reason}</span>
                        </p>
                        {flag.details && (
                          <p className="text-[11px] text-slate-600">
                            {flag.details}
                          </p>
                        )}
                        <p className="text-[10px] font-semibold text-slate-500">
                          🕒 {flag.timestampLabel}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {canDirectBlock && (
                          <button
                            type="button"
                            disabled={busyFlagId === flag.id}
                            onClick={() =>
                              void handleActionOnFlagUser(flag, !isBlocked)
                            }
                            className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                              isBlocked
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                : 'bg-red-600 hover:bg-red-700 text-white'
                            }`}
                          >
                            {isBlocked ? (
                              <>
                                <UserCheck className="w-3.5 h-3.5" />
                                <span>✅ Unblock (चालू करें)</span>
                              </>
                            ) : (
                              <>
                                <Ban className="w-3.5 h-3.5" />
                                <span>
                                  {flag.role === 'seller'
                                    ? '🚫 Block Only This Seller'
                                    : flag.role === 'delivery'
                                      ? '🚫 Block Only This Rider'
                                      : '🚫 Block Only This Customer'}
                                </span>
                              </>
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            handleToggleFlagResolved(flag.id, !flag.resolved)
                          }
                          className="h-8 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-bold cursor-pointer"
                        >
                          {flag.resolved ? 'Reopen' : '✓ Dismiss'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteFlag(flag.id)}
                          aria-label="Delete alert"
                          className="h-8 w-8 rounded-lg bg-white border border-slate-200 hover:bg-red-50 text-red-600 inline-flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 3. QUICK CUSTOMER DIRECTORY FROM RECENT ORDERS */}
        {customerDirectory.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-extrabold text-slate-800">
              📋 हाल के ग्राहक (Quick Customer Control — {customerDirectory.length})
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {customerDirectory.map((cust) => {
                const isBlocked = blockedSet.has(cust.mobile);
                return (
                  <div
                    key={cust.mobile}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                      isBlocked
                        ? 'bg-red-50/70 border-red-300'
                        : 'bg-slate-50 border-slate-200'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-extrabold text-slate-900 truncate">
                        {cust.name}{' '}
                        <span className="font-mono text-slate-600">
                          (+91 {cust.mobile})
                        </span>
                      </p>
                      <p className="text-[11px] text-slate-600">
                        ऑर्डर: {cust.totalOrders}
                        {cust.cancelledCount > 0 && (
                          <span className="text-red-700 font-bold">
                            {' '}
                            · ❌ कैंसिल: {cust.cancelledCount}
                          </span>
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleCustomerBlock(cust.mobile, !isBlocked)
                      }
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold shrink-0 cursor-pointer inline-flex items-center gap-1 ${
                        isBlocked
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                          : 'bg-red-100 hover:bg-red-200 text-red-800 border border-red-300'
                      }`}
                    >
                      {isBlocked ? (
                        <>
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Unblock (चालू करें)</span>
                        </>
                      ) : (
                        <>
                          <Ban className="w-3.5 h-3.5" />
                          <span>Block Only This Customer</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
