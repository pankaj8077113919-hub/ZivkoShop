import React, { useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  PlusCircle,
  Search,
  Wallet,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  CustomerWallet,
  StoreOrder,
  WalletTransactionType,
} from '../types';
import {
  isFakeOrInvalidIndianMobile,
  normalizeTenDigitMobile,
} from '../utils/aiSecurityMonitor';
import { WALLET_TX_LABELS } from '../utils/walletManager';

interface AdminWalletTabProps {
  wallets: Record<string, CustomerWallet>;
  orders: StoreOrder[];
  onAdjustWallet: (payload: {
    mobile: string;
    customerName?: string;
    type: WalletTransactionType;
    amount: number;
    label: string;
    reasonNote: string;
  }) => { ok: boolean; message: string };
}

const CREDIT_LABEL_PRESETS = [
  WALLET_TX_LABELS.CASHBACK,
  WALLET_TX_LABELS.RETURN_REFUND,
  WALLET_TX_LABELS.ADMIN_CREDIT,
];

const DEBIT_LABEL_PRESETS = [
  WALLET_TX_LABELS.ADMIN_DEBIT,
  WALLET_TX_LABELS.ORDER_USED,
];

export const AdminWalletTab: React.FC<AdminWalletTabProps> = ({
  wallets,
  orders,
  onAdjustWallet,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedMobile, setExpandedMobile] = useState<string | null>(null);

  // Manual Credit / Debit form state
  const [targetMobile, setTargetMobile] = useState('');
  const [targetName, setTargetName] = useState('');
  const [adjustType, setAdjustType] = useState<WalletTransactionType>('credit');
  const [amountInput, setAmountInput] = useState('');
  const [txLabel, setTxLabel] = useState<string>(WALLET_TX_LABELS.CASHBACK);
  const [reasonNote, setReasonNote] = useState('');
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const knownCustomersByMobile = useMemo(() => {
    const map = new Map<string, string>();
    orders.forEach((o) => {
      const m = normalizeTenDigitMobile(o.customerMobile);
      if (m.length === 10 && o.customerName && !map.has(m)) {
        map.set(m, o.customerName);
      }
    });
    return map;
  }, [orders]);

  const walletList = useMemo(() => {
    return Object.values(wallets).sort(
      (a, b) =>
        b.balance - a.balance || b.updatedTimestamp - a.updatedTimestamp
    );
  }, [wallets]);

  const filteredWallets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return walletList;
    return walletList.filter((w) => {
      const name = (
        w.customerName ||
        knownCustomersByMobile.get(w.mobile) ||
        ''
      ).toLowerCase();
      return w.mobile.includes(q) || name.includes(q);
    });
  }, [walletList, searchQuery, knownCustomersByMobile]);

  const stats = useMemo(() => {
    let totalLiability = 0;
    let totalCredited = 0;
    let totalDebited = 0;
    let activeCount = 0;
    walletList.forEach((w) => {
      totalLiability += w.balance || 0;
      if ((w.balance || 0) > 0) activeCount += 1;
      w.transactions.forEach((tx) => {
        if (tx.type === 'credit') totalCredited += tx.amount;
        else totalDebited += tx.amount;
      });
    });
    return { totalLiability, totalCredited, totalDebited, activeCount };
  }, [walletList]);

  const cleanTargetMobile = normalizeTenDigitMobile(targetMobile);
  const selectedWalletBalance =
    cleanTargetMobile.length === 10
      ? wallets[cleanTargetMobile]?.balance || 0
      : 0;

  const handleSelectType = (nextType: WalletTransactionType) => {
    setAdjustType(nextType);
    setTxLabel(
      nextType === 'credit'
        ? WALLET_TX_LABELS.CASHBACK
        : WALLET_TX_LABELS.ADMIN_DEBIT
    );
    setFeedback(null);
  };

  const handlePrefillCustomer = (wallet: CustomerWallet) => {
    setTargetMobile(wallet.mobile);
    setTargetName(
      wallet.customerName || knownCustomersByMobile.get(wallet.mobile) || ''
    );
    setFeedback(null);
  };

  const handleSubmitAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    const cleanMob = normalizeTenDigitMobile(targetMobile);
    if (cleanMob.length !== 10 || isFakeOrInvalidIndianMobile(cleanMob)) {
      setFeedback({
        ok: false,
        text: 'कृपया सही 10-अंकों का ग्राहक मोबाइल नंबर दर्ज करें।',
      });
      return;
    }

    const numericAmount = Math.round(Number(amountInput || 0));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setFeedback({
        ok: false,
        text: 'कृपया ₹1 से अधिक सही राशि दर्ज करें।',
      });
      return;
    }

    if (adjustType === 'debit' && numericAmount > selectedWalletBalance) {
      setFeedback({
        ok: false,
        text: `ग्राहक के वॉलेट में केवल ${formatINR(selectedWalletBalance)} उपलब्ध हैं — उससे अधिक डेबिट नहीं कर सकते।`,
      });
      return;
    }

    const cleanNote = reasonNote.trim();
    if (!cleanNote) {
      setFeedback({
        ok: false,
        text: 'कृपया कारण नोट (Reason Note) लिखें।',
      });
      return;
    }

    const resolvedName =
      targetName.trim() ||
      wallets[cleanMob]?.customerName ||
      knownCustomersByMobile.get(cleanMob) ||
      undefined;

    const result = onAdjustWallet({
      mobile: cleanMob,
      customerName: resolvedName,
      type: adjustType,
      amount: numericAmount,
      label: txLabel.trim() || WALLET_TX_LABELS.ADMIN_CREDIT,
      reasonNote: cleanNote,
    });

    setFeedback({ ok: result.ok, text: result.message });
    if (result.ok) {
      setAmountInput('');
      setReasonNote('');
      setExpandedMobile(cleanMob);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-display font-extrabold text-base sm:text-lg text-slate-900 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-[#D81B60]" />
            <span>वॉलेट प्रबंधन (Wallet Manager)</span>
          </h3>
          <p className="text-xs text-slate-500 font-semibold">
            ग्राहक वॉलेट बैलेंस देखें, रिफंड/कैशबैक जोड़ें (Credit) या मैन्युअल समायोजन (Debit) करें।
          </p>
        </div>
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
          <p className="text-[11px] font-bold text-emerald-800">
            कुल वॉलेट बकाया (Liability)
          </p>
          <p className="font-display font-black text-xl text-emerald-900 tabular-nums mt-0.5">
            {formatINR(stats.totalLiability)}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[11px] font-bold text-slate-600">
            सक्रिय वॉलेट ग्राहक
          </p>
          <p className="font-display font-black text-xl text-slate-900 tabular-nums mt-0.5">
            {stats.activeCount} / {walletList.length}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[11px] font-bold text-slate-600">कुल क्रेडिट (+)</p>
          <p className="font-display font-black text-xl text-emerald-700 tabular-nums mt-0.5">
            +{formatINR(stats.totalCredited)}
          </p>
        </div>
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
          <p className="text-[11px] font-bold text-slate-600">
            ऑर्डर / डेबिट उपयोग (-)
          </p>
          <p className="font-display font-black text-xl text-rose-700 tabular-nums mt-0.5">
            -{formatINR(stats.totalDebited)}
          </p>
        </div>
      </div>

      {/* Manual Credit / Debit Form */}
      <form
        onSubmit={handleSubmitAdjustment}
        className="p-4 rounded-2xl bg-[#FFF5F8] border border-pink-200 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <PlusCircle className="w-4 h-4 text-[#D81B60]" />
            <span>क्रेडिट / डेबिट समायोजन (Manual Credit / Debit)</span>
          </p>

          <div className="inline-flex rounded-lg bg-white border border-pink-200 p-1 gap-1">
            <button
              type="button"
              onClick={() => handleSelectType('credit')}
              className={`h-8 px-3 rounded-md text-xs font-extrabold cursor-pointer transition-colors ${
                adjustType === 'credit'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              ➕ क्रेडिट जोड़ें (+₹)
            </button>
            <button
              type="button"
              onClick={() => handleSelectType('debit')}
              className={`h-8 px-3 rounded-md text-xs font-extrabold cursor-pointer transition-colors ${
                adjustType === 'debit'
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              ➖ बैलेंस काटें (-₹)
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              ग्राहक मोबाइल (10 अंक) *
            </label>
            <input
              type="tel"
              inputMode="numeric"
              maxLength={10}
              value={targetMobile}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 10);
                setTargetMobile(digits);
                if (digits.length === 10) {
                  const matched =
                    wallets[digits]?.customerName ||
                    knownCustomersByMobile.get(digits);
                  if (matched && !targetName) setTargetName(matched);
                }
              }}
              placeholder="e.g. 9876543210"
              className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-bold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
            {cleanTargetMobile.length === 10 && (
              <p className="text-[10px] font-bold text-emerald-700 mt-1 tabular-nums">
                मौजूदा बैलेंस: {formatINR(selectedWalletBalance)}
              </p>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              ग्राहक नाम (वैकल्पिक)
            </label>
            <input
              type="text"
              value={targetName}
              onChange={(e) => setTargetName(e.target.value)}
              placeholder="Customer Name"
              className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              राशि (₹ Amount) *
            </label>
            <input
              type="number"
              min={1}
              step={1}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="e.g. 150"
              className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-extrabold tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              लेन-देन श्रेणी (Label)
            </label>
            <div className="flex flex-wrap gap-1.5">
              {(adjustType === 'credit'
                ? CREDIT_LABEL_PRESETS
                : DEBIT_LABEL_PRESETS
              ).map((lbl) => (
                <button
                  key={lbl}
                  type="button"
                  onClick={() => setTxLabel(lbl)}
                  className={`h-8 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer ${
                    txLabel === lbl
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-bold text-slate-700 mb-1">
              कारण नोट (Reason Note) *
            </label>
            <input
              type="text"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder="उदा. फेस्टिव कैशबैक / ऑर्डर #PMM102 का रिफंड / सुधार"
              className="w-full h-10 px-3 rounded-xl bg-white border border-slate-300 text-xs sm:text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>
        </div>

        {feedback && (
          <p
            className={`p-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 ${
              feedback.ok
                ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                : 'bg-red-50 text-red-800 border border-red-200'
            }`}
          >
            {feedback.ok && <CheckCircle2 className="w-4 h-4 shrink-0" />}
            <span>{feedback.text}</span>
          </p>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            className={`min-h-[42px] px-5 rounded-xl text-white text-xs sm:text-sm font-extrabold cursor-pointer touch-manipulation shadow-xs ${
              adjustType === 'credit'
                ? 'bg-emerald-600 hover:bg-emerald-700'
                : 'bg-rose-600 hover:bg-rose-700'
            }`}
          >
            {adjustType === 'credit'
              ? '➕ वॉलेट में पैसे जोड़ें (Credit)'
              : '➖ वॉलेट से पैसे काटें (Debit)'}
          </button>
        </div>
      </form>

      {/* Search & Customer Wallets List */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="font-display font-extrabold text-sm text-slate-900">
            ग्राहक वॉलेट सूची ({filteredWallets.length})
          </h4>
          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="मोबाइल या ग्राहक नाम खोजें..."
              className="w-full h-9 pl-9 pr-3 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
            />
          </div>
        </div>

        {filteredWallets.length === 0 ? (
          <div className="py-10 px-4 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200">
            <Wallet className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            <p className="text-sm font-extrabold text-slate-700">
              कोई ग्राहक वॉलेट रिकॉर्ड नहीं मिला
            </p>
            <p className="text-xs text-slate-500 mt-0.5">
              ऊपर दिए फॉर्म से किसी ग्राहक को कैशबैक/रिफंड क्रेडिट करें या ग्राहक द्वारा वॉलेट रिफंड चुनने पर लिस्ट यहाँ दिखेगी।
            </p>
          </div>
        ) : (
          <div className="space-y-2.5">
            {filteredWallets.map((w) => {
              const displayName =
                w.customerName ||
                knownCustomersByMobile.get(w.mobile) ||
                'Customer';
              const isExpanded = expandedMobile === w.mobile;
              return (
                <div
                  key={w.mobile}
                  className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                >
                  <div className="p-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-slate-900">
                        {displayName}{' '}
                        <span className="font-mono text-xs text-slate-600 tabular-nums">
                          · +91 {w.mobile}
                        </span>
                      </p>
                      <p className="text-[11px] font-semibold text-slate-500">
                        {w.transactions.length} लेन-देन · अपडेट: {w.updatedAt}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="px-3 py-1 rounded-lg bg-emerald-50 border border-emerald-200 font-display font-black text-sm text-emerald-800 tabular-nums">
                        {formatINR(w.balance)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handlePrefillCustomer(w)}
                        className="h-9 px-3 rounded-lg bg-[#FFF5F8] border border-pink-200 text-[#D81B60] text-xs font-extrabold cursor-pointer"
                      >
                        समायोजित करें
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedMobile(isExpanded ? null : w.mobile)
                        }
                        aria-label="Toggle transaction history"
                        className="h-9 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <span>हिसाब</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="border-t border-slate-100 bg-slate-50/70 p-3 space-y-1.5">
                      {w.transactions.length === 0 ? (
                        <p className="text-xs text-slate-500">
                          कोई लेन-देन नहीं।
                        </p>
                      ) : (
                        w.transactions.map((tx) => {
                          const isCredit = tx.type === 'credit';
                          return (
                            <div
                              key={tx.id}
                              className="p-2.5 rounded-lg bg-white border border-slate-200 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="flex items-start gap-2 min-w-0">
                                <span
                                  className={`w-6 h-6 rounded-md flex items-center justify-center shrink-0 mt-0.5 ${
                                    isCredit
                                      ? 'bg-emerald-50 text-emerald-700'
                                      : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {isCredit ? (
                                    <ArrowDownLeft className="w-3.5 h-3.5" />
                                  ) : (
                                    <ArrowUpRight className="w-3.5 h-3.5" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-900">
                                    {tx.label}
                                    {tx.orderId ? ` · ${tx.orderId}` : ''}
                                  </p>
                                  {tx.reasonNote && (
                                    <p className="text-[11px] text-slate-600">
                                      {tx.reasonNote}
                                    </p>
                                  )}
                                  <p className="text-[10px] text-slate-400">
                                    {tx.createdAt}
                                  </p>
                                </div>
                              </div>
                              <span
                                className={`font-display font-black tabular-nums shrink-0 ${
                                  isCredit
                                    ? 'text-emerald-700'
                                    : 'text-rose-700'
                                }`}
                              >
                                {isCredit ? '+' : '-'}
                                {formatINR(tx.amount)}
                              </span>
                            </div>
                          );
                        })
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
