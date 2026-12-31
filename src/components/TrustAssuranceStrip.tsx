import React from 'react';
import { Banknote, Headphones, RefreshCw, ShieldCheck } from 'lucide-react';

interface TrustAssuranceStripProps {
  variant?: 'homepage' | 'compact';
  isDark?: boolean;
  codEnabled?: boolean;
  upiEnabled?: boolean;
  className?: string;
}

export const TrustAssuranceStrip: React.FC<TrustAssuranceStripProps> = ({
  variant = 'homepage',
  isDark = false,
  codEnabled = true,
  upiEnabled = true,
  className = '',
}) => {
  const codLabel = codEnabled
    ? '💵 सामान देखकर पैसा दें (Cash on Delivery Available)'
    : '💳 सुरक्षित UPI / ऑनलाइन पेमेंट';

  const items = [
    {
      id: 'safe-delivery',
      icon: ShieldCheck,
      title: '✅ सुरक्षित डिलीवरी (Safe Delivery)',
      subtitle: 'तेज़ डोरस्टेप डिलीवरी व लाइव ट्रैकिंग',
      iconBg: isDark
        ? 'bg-emerald-500/20 text-emerald-300'
        : 'bg-emerald-50 text-emerald-700 border border-emerald-200',
    },
    {
      id: 'cod-upi',
      icon: Banknote,
      title: codLabel,
      subtitle: upiEnabled
        ? 'COD व सुरक्षित UPI / QR पेमेंट दोनों उपलब्ध'
        : 'दरवाज़े पर सामान जांचकर नकद भुगतान करें',
      iconBg: isDark
        ? 'bg-amber-500/20 text-amber-300'
        : 'bg-amber-50 text-amber-800 border border-amber-200',
    },
    {
      id: 'refund-0-3',
      icon: RefreshCw,
      title: '🔄 आसान रिटर्न और 0–3 दिन में रिफंड (0–3 Days Refund)',
      subtitle: 'मंज़ूर होते ही सीधे बैंक/UPI या इंस्टेंट वॉलेट में वापस',
      iconBg: isDark
        ? 'bg-sky-500/20 text-sky-300'
        : 'bg-sky-50 text-sky-800 border border-sky-200',
    },
    {
      id: 'support-24x7',
      icon: Headphones,
      title: '📞 24/7 ZivkoShop कस्टमर केयर (+91 8077113919)',
      subtitle: 'ऑर्डर, ट्रैकिंग व रिटर्न में तुरंत हिंदी मदद',
      iconBg: isDark
        ? 'bg-pink-500/20 text-pink-300'
        : 'bg-pink-50 text-[#AD1457] border border-pink-200',
    },
  ];

  if (variant === 'compact') {
    return (
      <div
        aria-label="Customer Trust Guarantees"
        className={`rounded-xl border border-[#E7DFD6] bg-[#FFFDF9] p-3 sm:p-3.5 ${className}`}
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.id}
                className="flex items-start gap-2.5 p-2 rounded-lg bg-[#F7F3EE]/70 border border-[#EFE7DF]"
              >
                <span
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${item.iconBg}`}
                >
                  <Icon className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#231713] leading-snug">
                    {item.title}
                  </p>
                  <p className="text-[11px] font-medium text-[#5D4037] leading-snug mt-0.5">
                    {item.subtitle}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-label="Customer trust guarantees"
      className={`w-full max-w-7xl mx-auto px-2 sm:px-6 pt-2 pb-1.5 ${className}`}
    >
      <div
        className={`rounded-2xl border shadow-xs overflow-hidden grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x ${
          isDark
            ? 'bg-[#182032] border-white/15 divide-white/10 text-white'
            : 'bg-white border-pink-200/80 divide-slate-100 text-slate-900'
        }`}
      >
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.id}
              className="p-3 sm:p-4 flex items-start gap-3 transition-colors"
            >
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}
              >
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p
                  className={`font-display font-extrabold text-xs sm:text-[13px] leading-snug ${
                    isDark ? 'text-white' : 'text-slate-900'
                  }`}
                >
                  {item.title}
                </p>
                <p
                  className={`text-[11px] mt-0.5 leading-snug ${
                    isDark ? 'text-slate-300' : 'text-slate-600'
                  }`}
                >
                  {item.subtitle}
                </p>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
