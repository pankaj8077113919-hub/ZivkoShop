import React, { useEffect, useState } from 'react';
import { CheckCircle2, PackageCheck, Sparkles, Star, X } from 'lucide-react';
import { StoreOrder } from '../types';

interface PostOrderRatingModalProps {
  order: StoreOrder | null;
  source?: 'post-order' | 'my-orders';
  onClose: () => void;
  onSubmitRating: (payload: {
    order: StoreOrder;
    stars: number;
    feedback: string;
  }) => void;
}

const STAR_LABELS: Record<number, { hi: string; en: string }> = {
  1: { hi: 'बहुत खराब', en: 'Poor' },
  2: { hi: 'ठीक-ठाक नहीं', en: 'Below Average' },
  3: { hi: 'ठीक है', en: 'Average' },
  4: { hi: 'बहुत बढ़िया', en: 'Good' },
  5: { hi: 'शानदार!', en: 'Excellent!' },
};

export const PostOrderRatingModal: React.FC<PostOrderRatingModalProps> = ({
  order,
  source = 'post-order',
  onClose,
  onSubmitRating,
}) => {
  const [selectedStars, setSelectedStars] = useState<number>(0);
  const [hoverStars, setHoverStars] = useState<number>(0);
  const [feedback, setFeedback] = useState<string>('');
  const [submitted, setSubmitted] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (!order) return;
    setSelectedStars(0);
    setHoverStars(0);
    setFeedback('');
    setSubmitted(false);
    setErrorMsg('');
  }, [order?.orderId]);

  if (!order) return null;

  const activeStars = hoverStars || selectedStars;
  const activeLabel = activeStars > 0 ? STAR_LABELS[activeStars] : null;
  const uniqueItems = order.items.slice(0, 3);
  const remainingCount = Math.max(0, order.items.length - uniqueItems.length);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedStars < 1 || selectedStars > 5) {
      setErrorMsg('कृपया पहले 1 से 5 स्टार चुनें (Please select 1 to 5 stars)');
      return;
    }
    setErrorMsg('');
    onSubmitRating({
      order,
      stars: selectedStars,
      feedback: feedback.trim(),
    });
    setSubmitted(true);
    window.setTimeout(() => {
      onClose();
    }, 1150);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="post-order-rating-title"
      className="fixed inset-0 z-[120] bg-black/65 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-2xl bg-white shadow-2xl border-2 border-[#D81B60]/25 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        {/* Deep Dark Pink Header */}
        <div className="bg-gradient-to-r from-[#880E4F] via-[#C2185B] to-[#D81B60] text-white px-4 sm:px-5 py-4 relative">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close rating popup"
            className="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 pr-8">
            <span className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
              {source === 'post-order' ? (
                <PackageCheck className="w-5 h-5 text-[#FFE500]" />
              ) : (
                <Sparkles className="w-5 h-5 text-[#FFE500]" />
              )}
            </span>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-wider text-pink-100">
                Order {order.orderId}
              </p>
              <h2
                id="post-order-rating-title"
                className="font-display font-extrabold text-sm sm:text-base leading-snug text-white"
              >
                {source === 'post-order'
                  ? 'आपका ऑर्डर हो गया है! कृपया अपना अनुभव रेट करें (Rate Your Experience ★)'
                  : 'अपना ऑर्डर रेट करें (Rate Your Order ★)'}
              </h2>
            </div>
          </div>
        </div>

        {/* Body */}
        {submitted ? (
          <div className="p-6 text-center space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-emerald-100 text-emerald-700 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <h3 className="font-display font-extrabold text-base text-slate-900">
              धन्यवाद! आपकी {selectedStars} ★ रेटिंग सेव हो गई है
            </h3>
            <p className="text-xs text-slate-600">
              Thank you for rating your experience with ZivkoShop!
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-4 sm:p-5 space-y-4">
            {/* Ordered Products Strip */}
            <div className="rounded-xl bg-pink-50/70 border border-[#D81B60]/15 p-2.5 space-y-1.5">
              <p className="text-[11px] font-bold text-[#880E4F]">
                ऑर्डर किए गए प्रोडक्ट (Ordered Items):
              </p>
              <div className="flex flex-wrap gap-1.5">
                {uniqueItems.map((it) => (
                  <span
                    key={`${it.productId}-${it.selectedSize}-${it.selectedColor}`}
                    className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-pink-200/80 text-[11px] font-semibold text-slate-800 max-w-full"
                  >
                    {it.image && (
                      <img
                        src={it.image}
                        alt={it.title}
                        className="w-5 h-5 rounded object-cover shrink-0"
                        loading="lazy"
                        decoding="async"
                      />
                    )}
                    <span className="truncate max-w-[190px]">{it.title}</span>
                  </span>
                ))}
                {remainingCount > 0 && (
                  <span className="inline-flex items-center px-2 py-1 rounded-lg bg-white border border-pink-200/80 text-[11px] font-bold text-[#C2185B]">
                    +{remainingCount} more
                  </span>
                )}
              </div>
            </div>

            {/* Interactive 1 to 5 Star Selector */}
            <div className="text-center space-y-2">
              <p className="text-xs font-bold text-slate-700">
                स्टार चुनें (Tap a star to rate 1–5):
              </p>
              <div
                className="flex items-center justify-center gap-2 sm:gap-3"
                role="radiogroup"
                aria-label="Star rating from 1 to 5"
              >
                {[1, 2, 3, 4, 5].map((star) => {
                  const filled = star <= activeStars;
                  return (
                    <button
                      key={star}
                      type="button"
                      role="radio"
                      aria-checked={selectedStars === star}
                      aria-label={`${star} star${star > 1 ? 's' : ''}`}
                      onMouseEnter={() => setHoverStars(star)}
                      onMouseLeave={() => setHoverStars(0)}
                      onClick={() => {
                        setSelectedStars(star);
                        setErrorMsg('');
                      }}
                      className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl border-2 flex items-center justify-center transition-all cursor-pointer touch-manipulation ${
                        filled
                          ? 'bg-amber-50 border-amber-400 scale-105 shadow-xs'
                          : 'bg-slate-50 border-slate-200 hover:border-amber-300'
                      }`}
                    >
                      <Star
                        className={`w-6 h-6 sm:w-7 sm:h-7 transition-colors ${
                          filled
                            ? 'fill-amber-400 text-amber-500'
                            : 'text-slate-300'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
              <div className="min-h-[20px]">
                {activeLabel ? (
                  <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[#C2185B]">
                    <span>{activeStars} ★</span>
                    <span>·</span>
                    <span>
                      {activeLabel.hi} ({activeLabel.en})
                    </span>
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400">
                    1★ से 5★ चुनें
                  </span>
                )}
              </div>
            </div>

            {/* Optional Feedback Box */}
            <div>
              <label
                htmlFor="post-order-feedback-input"
                className="block text-xs font-bold text-slate-700 mb-1"
              >
                फीडबैक / अनुभव (Optional Feedback)
              </label>
              <textarea
                id="post-order-feedback-input"
                rows={2}
                maxLength={280}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="प्रोडक्ट या ऑर्डर अनुभव के बारे में कुछ लिखें (वैकल्पिक)..."
                className="w-full p-2.5 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#D81B60]"
              />
            </div>

            {errorMsg && (
              <p className="text-xs font-bold text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 text-center">
                {errorMsg}
              </p>
            )}

            {/* Submit & Skip Controls */}
            <div className="space-y-2 pt-1">
              <button
                type="submit"
                className="w-full min-h-[46px] h-12 rounded-xl bg-[#D81B60] hover:bg-[#AD1457] active:bg-[#880E4F] text-white font-display font-extrabold text-sm shadow-sm flex items-center justify-center gap-2 cursor-pointer touch-manipulation transition-colors"
              >
                <Star className="w-4 h-4 fill-[#FFE500] text-[#FFE500]" />
                <span>रेटिंग सबमिट करें (Submit Rating)</span>
              </button>

              <button
                type="button"
                onClick={onClose}
                className="w-full py-2 text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer touch-manipulation"
              >
                Skip (अभी छोड़ें)
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
