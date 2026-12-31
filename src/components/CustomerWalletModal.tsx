import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Phone,
  ShoppingBag,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { CustomerWallet, StoreOrder, StoreSettings } from '../types';
import {
  isFakeOrInvalidIndianMobile,
  normalizeTenDigitMobile,
} from '../utils/aiSecurityMonitor';

interface CustomerWalletModalProps {
  isOpen: boolean;
  wallets: Record<string, CustomerWallet>;
  savedCustomerMobiles: string[];
  orders: StoreOrder[];
  storeSettings: StoreSettings;
  onClose: () => void;
  onSaveCustomerMobile: (mobile: string) => void;
  onShopNow: () => void;
}

type TxFilter = 'all' | 'credit' | 'debit';

export const CustomerWalletModal: React.FC<CustomerWalletModalProps> = ({
  isOpen,
  wallets,
  savedCustomerMobiles,
  orders,
  storeSettings,
  onClose,
  onSaveCustomerMobile,
  onShopNow,
}) => {
  const defaultMobile = useMemo(() => {
    for (const mob of savedCustomerMobiles) {
      const clean = normalizeTenDigitMobile(mob);
      if (clean.length === 10) return clean;
    }
    for (const ord of orders) {
      const clean = normalizeTenDigitMobile(ord.customerMobile);
      if (clean.length === 10) return clean;
    }
    return '';
  }, [savedCustomerMobiles, orders]);

  const [activeMobile, setActiveMobile] = useState<string>(defaultMobile);
  const [mobileInput, setMobileInput] = useState<string>('');
  const [mobileError, setMobileError] = useState<string>('');
  const [txFilter, setTxFilter] = useState<TxFilter>('all');

  useEffect(() => {
    if (!isOpen) return;
    if (!activeMobile && defaultMobile) {
      setActiveMobile(defaultMobile);
    }
  }, [isOpen, activeMobile, defaultMobile]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  const cleanActiveMobile = normalizeTenDigitMobile(activeMobile);
  const activeWallet: CustomerWallet | undefined =
    cleanActiveMobile.length === 10 ? wallets[cleanActiveMobile] : undefined;

  const customerDisplayName = useMemo(() => {
    if (activeWallet?.customerName) return activeWallet.customerName;
    if (cleanActiveMobile) {
      const matchedOrder = orders.find(
        (o) => normalizeTenDigitMobile(o.customerMobile) === cleanActiveMobile
      );
      if (matchedOrder?.customerName) return matchedOrder.customerName;
    }
    return '';
  }, [activeWallet?.customerName, cleanActiveMobile, orders]);

  const transactions = activeWallet?.transactions || [];
  const filteredTransactions = useMemo(() => {
    if (txFilter === 'all') return transactions;
    return transactions.filter((t) => t.type === txFilter);
  }, [transactions, txFilter]);

  const totalCredited = useMemo(
    () =>
      transactions
        .filter((t) => t.type === 'credit')
        .reduce((sum, t) => sum + t.amount, 0),
    [transactions]
  );

  const totalUsed = useMemo(
    () =>
      transactions
        .filter((t) => t.type === 'debit')
        .reduce((sum, t) => sum + t.amount, 0),
    [transactions]
  );

  const knownMobiles = useMemo(() => {
    const set = new Set<string>();
    savedCustomerMobiles.forEach((m) => {
      const c = normalizeTenDigitMobile(m);
      if (c.length === 10) set.add(c);
    });
    orders.forEach((o) => {
      const c = normalizeTenDigitMobile(o.customerMobile);
      if (c.length === 10 && wallets[c]) set.add(c);
    });
    return Array.from(set);
  }, [savedCustomerMobiles, orders, wallets]);

  if (!isOpen) return null;

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const currentBalance = activeWallet?.balance || 0;

  const handleLinkMobile = (e: React.FormEvent) => {
    e.preventDefault();
    setMobileError('');
    const clean = normalizeTenDigitMobile(mobileInput);
    if (clean.length !== 10 || isFakeOrInvalidIndianMobile(clean)) {
      setMobileError(
        'कृपया सही 10-अंकों का भारतीय मोबाइल नंबर दर्ज करें।'
      );
      return;
    }
    setActiveMobile(clean);
    onSaveCustomerMobile(clean);
    setMobileInput('');
  };

  return (
    <div
      role="region"
      aria-label="मेरा वॉलेट — Customer Wallet"
      className="w-full max-w-full min-h-screen bg-[#D81B60] relative z-10 flex flex-col box-border overflow-x-hidden"
    >
      {/* Sticky Native Header */}
      <div className="sticky top-0 z-30 w-full max-w-full bg-[#C2185B] text-white border-b border-white/20 px-3 sm:px-6 py-2 flex items-center justify-between gap-2 box-border">
        <button
          type="button"
          onClick={onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-bold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>

        <div className="flex items-center gap-1.5 min-w-0">
          <Wallet className="w-5 h-5 text-[#FFE500] shrink-0" />
          <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
            👛 मेरा वॉलेट
          </h2>
        </div>
      </div>

      {/* Main Content */}
      <div className="flex-1 w-full max-w-2xl mx-auto px-3 sm:px-6 py-4 pb-12 space-y-4 box-border overflow-x-hidden">
        {/* Prominent Current Wallet Balance Card */}
        <div className="rounded-2xl bg-white border border-white/30 shadow-md p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                वर्तमान वॉलेट बैलेंस (Current Wallet Balance)
              </p>
              <p className="font-display font-black text-3xl sm:text-4xl text-slate-900 tabular-nums mt-1">
                {formatINR(currentBalance)}
              </p>
              {cleanActiveMobile ? (
                <p className="text-xs font-bold text-emerald-700 mt-1 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {customerDisplayName ? `${customerDisplayName} · ` : ''}
                    +91 {cleanActiveMobile}
                  </span>
                </p>
              ) : (
                <p className="text-xs font-semibold text-amber-800 mt-1">
                  अपना वॉलेट देखने के लिए नीचे 10-अंकों का मोबाइल नंबर जोड़ें
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => {
                onClose();
                onShopNow();
              }}
              className="min-h-[42px] px-3.5 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs cursor-pointer touch-manipulation shrink-0"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span>अभी खरीदारी करें</span>
            </button>
          </div>

          {/* Mandatory Hindi Wallet Usage Note */}
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2.5">
            <Sparkles className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <p className="text-xs sm:text-[13px] font-bold text-emerald-950 leading-relaxed">
              वॉलेट में जमा रिफंड पैसे का इस्तेमाल आप {shopName} पर अगली किसी भी खरीदारी में तुरंत कर सकते हैं।
            </p>
          </div>

          {/* Summary Totals Grid */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <p className="text-[10px] font-bold text-slate-500">कुल जमा</p>
              <p className="font-display font-extrabold text-sm sm:text-base text-emerald-700 tabular-nums mt-0.5">
                +{formatINR(totalCredited)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <p className="text-[10px] font-bold text-slate-500">
                ऑर्डर में उपयोग
              </p>
              <p className="font-display font-extrabold text-sm sm:text-base text-rose-700 tabular-nums mt-0.5">
                -{formatINR(totalUsed)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-center">
              <p className="text-[10px] font-bold text-slate-500">कुल लेन-देन</p>
              <p className="font-display font-extrabold text-sm sm:text-base text-slate-900 tabular-nums mt-0.5">
                {transactions.length}
              </p>
            </div>
          </div>

          {/* Mobile Switcher / Mobile Link Form */}
          <div className="pt-3 border-t border-slate-100 space-y-2.5">
            {knownMobiles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-bold text-slate-600 mr-1">
                  सेव किए गए नंबर:
                </span>
                {knownMobiles.map((mob) => {
                  const isSelected = mob === cleanActiveMobile;
                  const bal = wallets[mob]?.balance || 0;
                  return (
                    <button
                      key={mob}
                      type="button"
                      onClick={() => {
                        setActiveMobile(mob);
                        onSaveCustomerMobile(mob);
                      }}
                      className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold border inline-flex items-center gap-1.5 cursor-pointer tabular-nums ${
                        isSelected
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      <span>+91 {mob}</span>
                      {bal > 0 && (
                        <span
                          className={
                            isSelected ? 'text-[#FFE500]' : 'text-emerald-700'
                          }
                        >
                          ({formatINR(bal)})
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <form onSubmit={handleLinkMobile} className="flex gap-2">
              <div className="relative flex-1">
                <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={10}
                  value={mobileInput}
                  onChange={(e) => {
                    setMobileInput(e.target.value.replace(/\D/g, '').slice(0, 10));
                    setMobileError('');
                  }}
                  placeholder={
                    cleanActiveMobile
                      ? 'दूसरा मोबाइल नंबर बदलें (10 अंक)'
                      : 'अपना 10-अंकों का मोबाइल नंबर डालें'
                  }
                  className="w-full h-10 pl-8 pr-3 rounded-lg bg-slate-50 border border-slate-200 text-xs sm:text-sm font-semibold text-slate-900 tabular-nums focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
                />
              </div>
              <button
                type="submit"
                className="h-10 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold whitespace-nowrap cursor-pointer"
              >
                वॉलेट लोड करें
              </button>
            </form>
            {mobileError && (
              <p className="text-xs font-bold text-red-700">{mobileError}</p>
            )}
          </div>
        </div>

        {/* Transaction History Section (लेन-देन का हिसाब) */}
        <div className="rounded-2xl bg-white border border-white/30 shadow-md p-4 sm:p-5 space-y-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                लेन-देन का हिसाब (Transaction History)
              </h3>
              <p className="text-[11px] font-semibold text-slate-500">
                रिफंड, कैशबैक और ऑर्डर उपयोग की पूरी जानकारी
              </p>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 p-1 gap-1">
              {(
                [
                  { id: 'all', label: 'सभी' },
                  { id: 'credit', label: 'क्रेडिट (+)' },
                  { id: 'debit', label: 'खर्च (-)' },
                ] as const
              ).map((tab) => {
                const active = txFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTxFilter(tab.id)}
                    className={`h-8 px-2.5 rounded-md text-xs font-extrabold cursor-pointer transition-colors ${
                      active
                        ? 'bg-white text-[#D81B60] shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {filteredTransactions.length === 0 ? (
            <div className="py-10 px-4 text-center rounded-xl bg-slate-50 border border-dashed border-slate-200 space-y-2">
              <Wallet className="w-8 h-8 text-slate-400 mx-auto" />
              <p className="text-sm font-extrabold text-slate-800">
                {transactions.length === 0
                  ? 'अभी कोई वॉलेट लेन-देन नहीं है'
                  : 'इस फ़िल्टर में कोई लेन-देन नहीं मिला'}
              </p>
              <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
                रिटर्न पर &ldquo;ऐप वॉलेट में तुरंत रिफंड&rdquo; चुनने, कैशबैक मिलने, या चेकआउट पर वॉलेट बैलेंस उपयोग करने पर हर एंट्री यहाँ अपने-आप दिखेगी।
              </p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {filteredTransactions.map((tx) => {
                const isCredit = tx.type === 'credit';
                return (
                  <div
                    key={tx.id}
                    className="p-3 sm:p-3.5 bg-white flex items-start justify-between gap-3"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isCredit
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {isCredit ? (
                          <ArrowDownLeft className="w-4 h-4" />
                        ) : (
                          <ArrowUpRight className="w-4 h-4" />
                        )}
                      </span>
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-xs sm:text-sm font-extrabold text-slate-900">
                          {tx.label}
                        </p>
                        {tx.reasonNote && (
                          <p className="text-[11px] font-medium text-slate-600 leading-snug">
                            {tx.reasonNote}
                          </p>
                        )}
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-500 font-semibold">
                          <span>{tx.createdAt}</span>
                          {tx.orderId && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono font-bold text-[10px]">
                              ऑर्डर: {tx.orderId}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p
                        className={`font-display font-black text-sm sm:text-base tabular-nums ${
                          isCredit ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {isCredit ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </p>
                      <span
                        className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded ${
                          isCredit
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-rose-50 text-rose-700'
                        }`}
                      >
                        {isCredit ? 'क्रेडिट' : 'डेबिट'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
