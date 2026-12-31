import React, { useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  Flashlight,
  RefreshCw,
  ShieldCheck,
  Video,
  X,
} from 'lucide-react';
import { formatINR } from '../data/products';
import {
  LiveReturnInspectionReport,
  Product,
  RefundDestination,
  ReturnRequestType,
  StoreOrder,
} from '../types';
import { LiveReturnInspectionModal } from './LiveReturnInspectionModal';

export interface CustomerReturnSubmission {
  orderId: string;
  requestType: ReturnRequestType;
  reason: string;
  subReason?: string;
  preferredSize?: string;
  note?: string;
  photoDataUrl: string;
  liveInspection?: LiveReturnInspectionReport;
  refundDestination?: RefundDestination;
  refundUpiOrBankDetails?: string;
}

interface ReturnExchangeModalProps {
  order: StoreOrder | null;
  products?: Product[];
  hoursRemaining: number;
  triggeredBy?: 'customer' | 'admin_invite' | 'seller_invite';
  onClose: () => void;
  onMismatchAlert?: (info: {
    orderId: string;
    reason: string;
    observedHindi: string;
    livePhoto: string;
  }) => void;
  onSubmit: (payload: CustomerReturnSubmission) => void;
}

const DISLIKE_REASON_VALUE = "सामान पसंद नहीं आया (Didn't like the item)";
const OTHER_REASON_VALUE = 'अन्य (Other)';
const DISLIKE_CUSTOM_SUB_REASON = 'अन्य कारण (लिखकर बताएं)';

const RETURN_REASONS = [
  'सामान खराब / टूटा मिला (Defective / Damaged)',
  'सामान कटा / फटा है (Torn / Cut)',
  DISLIKE_REASON_VALUE,
  'साइज़ छोटा/बड़ा है (Size Issue)',
  'गलत / दूसरा सामान आया है (Wrong Item Received)',
  'कीमत ज़्यादा लगी (Price Too High)',
  OTHER_REASON_VALUE,
] as const;

const DISLIKE_SUB_REASONS = [
  'रंग उम्मीद के मुताबिक नहीं है (Color not as expected)',
  'कपड़ा / मटेरियल / क्वालिटी पसंद नहीं आई (Quality / Material not good)',
  'डिज़ाइन / लुक फ़ोटो से अलग लगा (Design / Look different from photo)',
  'फ़िटिंग / साइज़ सही नहीं बैठ रहा (Fitting / Size not comfortable)',
  'ज़्यादा महंगा लगा / अब ज़रूरत नहीं है (Too expensive / No longer needed)',
  DISLIKE_CUSTOM_SUB_REASON,
] as const;

const APPAREL_SIZES = ['S', 'M', 'L', 'XL', 'XXL'];
const FOOTWEAR_SIZES = ['UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10', 'UK 11'];
const DEFAULT_EXCHANGE_COLORS = ['Black', 'White', 'Blue', 'Red', 'Pink', 'Green'];

export const ReturnExchangeModal: React.FC<ReturnExchangeModalProps> = ({
  order,
  products = [],
  hoursRemaining,
  triggeredBy = 'customer',
  onClose,
  onMismatchAlert,
  onSubmit,
}) => {
  const [requestType, setRequestType] = useState<ReturnRequestType>('exchange');
  const [reason, setReason] = useState<string>(RETURN_REASONS[3]);
  const [subReason, setSubReason] = useState<string>('');
  const [customSubReason, setCustomSubReason] = useState<string>('');
  const [reasonManuallySelected, setReasonManuallySelected] = useState<boolean>(false);
  const [preferredSize, setPreferredSize] = useState<string>('');
  const [preferredColor, setPreferredColor] = useState<string>('');
  const [refundDestination, setRefundDestination] =
    useState<RefundDestination>('bank_upi');
  const [refundUpiOrBankDetails, setRefundUpiOrBankDetails] =
    useState<string>('');
  const [note, setNote] = useState<string>(
    order?.liveInspectionInvite?.reasonNote || ''
  );
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [isLiveCameraOpen, setIsLiveCameraOpen] = useState<boolean>(false);

  if (!order) return null;

  const isDislikeSelected = reason === DISLIKE_REASON_VALUE;
  const resolvedSubReason = isDislikeSelected
    ? subReason === DISLIKE_CUSTOM_SUB_REASON
      ? customSubReason.trim()
        ? `${DISLIKE_CUSTOM_SUB_REASON}: ${customSubReason.trim()}`
        : DISLIKE_CUSTOM_SUB_REASON
      : subReason.trim()
    : '';

  const handleOpenLiveInspection = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) {
      setErrorMsg('कृपया वापसी / बदलने का कारण चुनें।');
      return;
    }
    if (isDislikeSelected && !subReason.trim()) {
      setErrorMsg('कृपया "सामान पसंद नहीं आया" के नीचे सटीक कारण चुनें।');
      return;
    }
    if (reason === OTHER_REASON_VALUE && !note.trim()) {
      setErrorMsg('कृपया समस्या संक्षेप में लिखें (Please describe your issue).');
      return;
    }
    setErrorMsg('');
    setIsLiveCameraOpen(true);
  };

  const primaryItem = order.items[0];
  const extraCount = Math.max(0, order.items.length - 1);
  const matchedProduct = primaryItem
    ? products.find((p) => p.id === primaryItem.productId)
    : undefined;
  const orderedProductImage =
    primaryItem?.image ||
    matchedProduct?.colors?.find(
      (c) =>
        c.name.trim().toLowerCase() ===
        (primaryItem?.selectedColor || '').trim().toLowerCase()
    )?.image ||
    matchedProduct?.image ||
    matchedProduct?.images?.[0] ||
    matchedProduct?.colors?.[0]?.image ||
    '';

  const isFootwearItem = /shoe|sneaker|loafer|boot|sandal|slipper|chappal|footwear|जूते|चप्पल/i.test(
    `${primaryItem?.title || ''} ${matchedProduct?.primaryCategory || ''} ${matchedProduct?.subCategory || ''}`
  );
  const smartSizeOptions =
    matchedProduct?.sizes && matchedProduct.sizes.length > 0
      ? matchedProduct.sizes
      : isFootwearItem
        ? FOOTWEAR_SIZES
        : APPAREL_SIZES;

  const productCategoryLabel =
    matchedProduct?.primaryCategory ||
    matchedProduct?.subCategory ||
    matchedProduct?.categories?.[0] ||
    '';
  const resolvedProductBrand =
    primaryItem?.brand || matchedProduct?.brand || '';
  const resolvedOrderedUnitPrice =
    Number(primaryItem?.unitPrice) ||
    Math.round(
      (Number(primaryItem?.lineTotal) || Number(order.grandTotal) || 0) /
        Math.max(1, primaryItem?.quantity || 1)
    );
  const smartColorOptions =
    matchedProduct?.colors && matchedProduct.colors.length > 0
      ? matchedProduct.colors.map((c) => c.name).filter(Boolean)
      : DEFAULT_EXCHANGE_COLORS;
  const isSizeChangeSelected = /साइज़|size|छोटा|बड़ा/i.test(reason);
  const isWrongItemSelected = /गलत|wrong/i.test(reason);

  if (isLiveCameraOpen) {
    return (
      <LiveReturnInspectionModal
        order={order}
        orderedProductImage={orderedProductImage}
        productCategory={productCategoryLabel}
        productBrand={resolvedProductBrand}
        orderedPrice={resolvedOrderedUnitPrice}
        sizeOptions={smartSizeOptions}
        colorOptions={smartColorOptions}
        requestType={requestType}
        reason={resolvedSubReason ? `${reason} — ${resolvedSubReason}` : reason}
        preferredSize={
          requestType === 'exchange'
            ? preferredSize.trim() || undefined
            : undefined
        }
        preferredColor={
          requestType === 'exchange'
            ? preferredColor.trim() || undefined
            : undefined
        }
        customerNote={note.trim() || undefined}
        triggeredBy={triggeredBy}
        onClose={() => setIsLiveCameraOpen(false)}
        onChangeReason={() => setIsLiveCameraOpen(false)}
        onMismatchAlert={onMismatchAlert}
        onCompleteInspection={(report) => {
          setIsLiveCameraOpen(false);
          const chosenSize = (
            report.selectedNewSize || preferredSize
          ).trim();
          const chosenColor = (
            report.selectedNewColor || preferredColor
          ).trim();
          const combinedSwapChoice = [chosenSize, chosenColor]
            .filter(Boolean)
            .join(' · ');
          const resolvedPreferredSize =
            requestType === 'exchange'
              ? combinedSwapChoice || undefined
              : undefined;
          onSubmit({
            orderId: order.orderId,
            requestType,
            reason,
            subReason: resolvedSubReason || undefined,
            preferredSize: resolvedPreferredSize,
            note: note.trim() || undefined,
            photoDataUrl: report.fullItemPhotoUrl,
            liveInspection: report,
            ...(requestType === 'refund'
              ? {
                  refundDestination,
                  refundUpiOrBankDetails:
                    refundDestination === 'bank_upi'
                      ? refundUpiOrBankDetails.trim() || undefined
                      : undefined,
                }
              : {}),
          });
        }}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Return or Exchange Request"
      className="fixed inset-0 z-[95] bg-slate-950/70 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[94vh] bg-[#FFFDF9] rounded-t-3xl sm:rounded-2xl shadow-2xl border border-[#E7DFD6] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#3E2723] text-white flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="font-display font-extrabold text-sm sm:text-base flex items-center gap-2">
              <RefreshCw className="w-4 h-4 text-[#FACC15] shrink-0" />
              <span className="truncate">
                ZivkoShop Live Quality Check (लाइव जाँच)
              </span>
            </h2>
            <p className="text-[11px] text-[#FACC15] font-semibold mt-0.5 truncate">
              Order {order.orderId} · 3-Day Window ({hoursRemaining} घंटे बाकी)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Return Modal"
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form
          onSubmit={handleOpenLiveInspection}
          className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4"
        >
          {triggeredBy !== 'customer' && order.liveInspectionInvite && (
            <div className="p-3 rounded-xl bg-indigo-50 border-2 border-indigo-300 text-xs text-indigo-950 space-y-1">
              <p className="font-extrabold flex items-center gap-1.5">
                <Video className="w-4 h-4 text-indigo-700 shrink-0" />
                <span>
                  📹 {order.liveInspectionInvite.requestedByName} ने लाइव एक्सचेंज जाँच का अनुरोध भेजा है
                </span>
              </p>
              {order.liveInspectionInvite.reasonNote && (
                <p className="text-[11px] font-semibold text-indigo-800">
                  संदेश: {order.liveInspectionInvite.reasonNote}
                </p>
              )}
            </div>
          )}

          {/* Order Summary Strip with Original Item Thumbnail */}
          <div className="p-3 rounded-xl bg-[#F7F3EE] border border-[#E7DFD6] flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              {orderedProductImage && (
                <img
                  src={orderedProductImage}
                  alt={primaryItem?.title || 'Ordered product'}
                  className="w-12 h-12 rounded-lg object-cover border border-[#D6C9BC] shrink-0 bg-white"
                  loading="lazy"
                  decoding="async"
                />
              )}
              <div className="min-w-0">
                <p className="text-xs font-extrabold text-[#231713] break-words leading-snug">
                  {primaryItem?.title || 'Ordered Item'}
                  {extraCount > 0 ? ` + ${extraCount} more` : ''}
                </p>
                <p className="text-[11px] text-[#5D4037] mt-0.5">
                  {primaryItem?.selectedSize
                    ? `Size: ${primaryItem.selectedSize}`
                    : ''}
                  {primaryItem?.selectedColor
                    ? ` · Color: ${primaryItem.selectedColor}`
                    : ''}
                  {` · Qty: ${order.items.reduce((s, i) => s + i.quantity, 0)}`}
                </p>
              </div>
            </div>
            <span className="font-display font-extrabold text-sm text-[#231713] tabular-nums shrink-0">
              {formatINR(order.grandTotal)}
            </span>
          </div>

          {/* 1. Request Type */}
          <div className="space-y-2">
            <label className="block text-xs font-extrabold text-[#3E2723]">
              1. आप क्या चाहते हैं? (Request Type) *
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setRequestType('exchange');
                  if (!reasonManuallySelected) {
                    setReason(RETURN_REASONS[3]);
                  }
                }}
                className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer touch-manipulation ${
                  requestType === 'exchange'
                    ? 'bg-blue-50 border-blue-600 shadow-xs'
                    : 'bg-white border-[#E7DFD6] hover:border-[#D6C9BC]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    🔄 बदलना है (Exchange)
                  </span>
                  {requestType === 'exchange' && (
                    <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] font-bold text-blue-900 mt-0.5">
                  साइज़ / रंग बदलें व नया पीस लें
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setRequestType('refund');
                  if (!reasonManuallySelected) {
                    setReason(RETURN_REASONS[0]);
                  }
                }}
                className={`p-3 rounded-xl border-2 text-left transition-all cursor-pointer touch-manipulation ${
                  requestType === 'refund'
                    ? 'bg-rose-50 border-rose-600 shadow-xs'
                    : 'bg-white border-[#E7DFD6] hover:border-[#D6C9BC]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    💸 Return &amp; Refund (0–3 दिन)
                  </span>
                  {requestType === 'refund' && (
                    <CheckCircle2 className="w-4 h-4 text-rose-600 shrink-0" />
                  )}
                </div>
                <p className="text-[11px] font-bold text-rose-900 mt-0.5">
                  सामान वापसी व 0–3 दिन में रिफंड
                </p>
              </button>
            </div>
          </div>

          {/* 0–3 Days Refund Policy & Destination Selection (when Refund selected) */}
          {requestType === 'refund' && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
              <div className="space-y-0.5">
                <p className="text-xs font-extrabold text-emerald-950 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>0 से 3 दिन में रिफंड की पक्की गारंटी</span>
                </p>
                <p className="text-[11px] font-semibold text-emerald-900 leading-snug">
                  रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा। कृपया अपना रिफंड विकल्प चुनें:
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRefundDestination('bank_upi')}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer touch-manipulation ${
                    refundDestination === 'bank_upi'
                      ? 'bg-white border-emerald-600 shadow-xs'
                      : 'bg-white/70 border-emerald-200 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-extrabold text-slate-900">
                      🏦 सीधे बैंक / UPI खाते में रिफंड
                    </span>
                    {refundDestination === 'bank_upi' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <p className="text-[10px] font-semibold text-slate-600 mt-0.5">
                    0–3 दिन में आपके UPI / बैंक खाते में
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setRefundDestination('wallet')}
                  className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer touch-manipulation ${
                    refundDestination === 'wallet'
                      ? 'bg-white border-emerald-600 shadow-xs'
                      : 'bg-white/70 border-emerald-200 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-xs font-extrabold text-slate-900">
                      ⚡ ऐप वॉलेट में तुरंत रिफंड
                    </span>
                    {refundDestination === 'wallet' && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <p className="text-[10px] font-semibold text-slate-600 mt-0.5 leading-snug">
                    वॉलेट में जमा रिफंड पैसे का इस्तेमाल आप ZivkoShop पर अगली किसी भी खरीदारी में तुरंत कर सकते हैं।
                  </p>
                </button>
              </div>

              {refundDestination === 'bank_upi' && (
                <div>
                  <label
                    htmlFor="return-refund-upi"
                    className="block text-[11px] font-bold text-emerald-950 mb-1"
                  >
                    आपका UPI ID या बैंक विवरण (वैकल्पिक — तेज़ ट्रांसफ़र के लिए)
                  </label>
                  <input
                    id="return-refund-upi"
                    type="text"
                    value={refundUpiOrBankDetails}
                    onChange={(e) => setRefundUpiOrBankDetails(e.target.value)}
                    placeholder="उदा. 9876543210@ybl / PhonePe / Google Pay नंबर"
                    className="w-full h-10 px-3 rounded-xl bg-white border border-emerald-300 text-xs font-semibold text-[#231713]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Optional Preferred Size & Color (only when Exchange selected) */}
          {requestType === 'exchange' && (
            <div className="space-y-2.5 p-3 rounded-xl bg-blue-50/70 border border-blue-200">
              <div className="space-y-1.5">
                <label className="block text-xs font-extrabold text-[#3E2723]">
                  नया साइज / रंग चुनें (Select New Size / Color)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {smartSizeOptions.map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() =>
                        setPreferredSize((prev) => (prev === sz ? '' : sz))
                      }
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer touch-manipulation ${
                        preferredSize === sz
                          ? 'bg-blue-600 border-blue-700 text-white'
                          : 'bg-white border-[#D6C9BC] text-[#3E2723] hover:bg-[#F7F3EE]'
                      }`}
                    >
                      {sz}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-extrabold text-[#5D4037]">
                  नया रंग चुनें (Optional New Color):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {smartColorOptions.map((col) => (
                    <button
                      key={col}
                      type="button"
                      onClick={() =>
                        setPreferredColor((prev) => (prev === col ? '' : col))
                      }
                      className={`px-2.5 py-1 rounded-lg text-xs font-bold border cursor-pointer touch-manipulation ${
                        preferredColor === col
                          ? 'bg-[#880E4F] border-[#560027] text-white'
                          : 'bg-white border-[#D6C9BC] text-[#3E2723] hover:bg-[#F7F3EE]'
                      }`}
                    >
                      {col}
                    </button>
                  ))}
                </div>
              </div>

              <input
                type="text"
                value={preferredSize}
                onChange={(e) => setPreferredSize(e.target.value)}
                placeholder="या अन्य साइज लिखें (e.g. L / UK 8 / Free Size)"
                className="w-full h-10 px-3 rounded-xl bg-white border border-[#D6C9BC] text-xs font-semibold text-[#231713]"
              />
            </div>
          )}

          {/* 2. Reason Dropdown */}
          <div className="space-y-1.5">
            <label
              htmlFor="return-reason-select"
              className="block text-xs font-extrabold text-[#3E2723]"
            >
              2. वापसी / बदलने का कारण चुनें (Reason) *
            </label>
            <select
              id="return-reason-select"
              value={reason}
              onChange={(e) => {
                const nextReason = e.target.value;
                setReason(nextReason);
                if (nextReason !== DISLIKE_REASON_VALUE) {
                  setSubReason('');
                  setCustomSubReason('');
                }
                setReasonManuallySelected(true);
                setErrorMsg('');
              }}
              className="w-full h-11 px-3 rounded-xl bg-white border-2 border-[#D6C9BC] focus:border-[#3E2723] text-xs sm:text-sm font-bold text-[#231713] outline-none"
            >
              {RETURN_REASONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>

          {/* Sub-Reasons when "सामान पसंद नहीं आया (Didn't like the item)" is selected */}
          {isDislikeSelected && (
            <div className="p-3.5 rounded-xl bg-amber-50/80 border-2 border-amber-300 space-y-2.5">
              <p className="text-xs font-extrabold text-[#3E2723]">
                कृपया सही वजह चुनें (Select exact reason) *
              </p>
              <div className="space-y-1.5" role="radiogroup" aria-label="पसंद न आने का कारण">
                {DISLIKE_SUB_REASONS.map((sub) => {
                  const selected = subReason === sub;
                  return (
                    <label
                      key={sub}
                      className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs font-bold cursor-pointer transition-colors touch-manipulation ${
                        selected
                          ? 'bg-white border-[#D81B60] text-[#231713] shadow-xs'
                          : 'bg-white/75 border-[#E7DFD6] text-[#4E342E] hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name="dislike-sub-reason"
                        value={sub}
                        checked={selected}
                        onChange={() => {
                          setSubReason(sub);
                          if (sub !== DISLIKE_CUSTOM_SUB_REASON) {
                            setCustomSubReason('');
                          }
                          setErrorMsg('');
                        }}
                        className="w-4 h-4 accent-[#D81B60] shrink-0"
                      />
                      <span className="leading-snug">{sub}</span>
                    </label>
                  );
                })}
              </div>

              {subReason === DISLIKE_CUSTOM_SUB_REASON && (
                <div>
                  <input
                    type="text"
                    value={customSubReason}
                    onChange={(e) => setCustomSubReason(e.target.value)}
                    placeholder="अपना कारण लिखकर बताएं (वैकल्पिक)..."
                    className="w-full h-10 px-3 rounded-xl bg-white border border-amber-400 text-xs font-semibold text-[#231713] outline-none focus:border-[#D81B60]"
                  />
                </div>
              )}
            </div>
          )}

          {/* Optional Note */}
          <div className="space-y-1">
            <label
              htmlFor="return-extra-note"
              className="block text-xs font-bold text-[#5D4037]"
            >
              {reason === OTHER_REASON_VALUE
                ? 'विवरण लिखें (Describe Issue) *'
                : 'अतिरिक्त जानकारी (Optional Note)'}
            </label>
            <textarea
              id="return-extra-note"
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="उदा. ढक्कन टूटा है / स्क्रीन में दरार है / सिलाई खुली है / गलत रंग आया..."
              className="w-full p-2.5 rounded-xl bg-white border border-[#D6C9BC] text-xs text-[#231713] resize-none"
            />
          </div>

          {/* 3. Live-Only AI Camera Inspection Info (NO Gallery Allowed) */}
          <div className="p-3.5 rounded-xl bg-gradient-to-br from-indigo-50 via-purple-50 to-amber-50 border-2 border-indigo-300 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <p className="text-xs font-extrabold text-indigo-950 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-indigo-700 shrink-0" />
                <span>3. लाइव क्वालिटी चेक कैमरा व वीडियो जाँच (सभी कैटेगरी के लिए)</span>
              </p>
              <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10px] font-black">
                🚫 गैलरी बंद (Live Only)
              </span>
            </div>

            <ul className="text-[11px] font-semibold text-indigo-900 space-y-1">
              <li className="flex items-center gap-1.5">
                <Flashlight className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                <span>कैमरा खुलते ही पीछे की <strong>टॉर्च लाइट</strong> अपने-आप चालू होगी।</span>
              </li>
              <li className="flex items-center gap-1.5">
                <Camera className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
                <span>
                  {isSizeChangeSelected || isDislikeSelected
                    ? 'Step 1: पूरा सामान व ब्रांड टैग · Step 2: लाइव तुलना फ़ोटो/वीडियो · Step 3: पैकिंग व टैग चेक।'
                    : isWrongItemSelected
                      ? 'Step 1: मिला हुआ सामान · Step 2: लेबल/बॉक्स तुलना + वीडियो · Step 3: टैग/पैकिंग।'
                      : 'Step 1: पूरा सामान · Step 2: टूटा/कटा हिस्सा + लाइव वीडियो · Step 3: टैग/बॉक्स।'}
                </span>
              </li>
              <li className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>ZivkoShop Quality Team आपके असली ऑर्डर से लाइव मिलान करके तुरंत हिंदी में सही रिपोर्ट देगी।</span>
              </li>
            </ul>
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-300 text-xs font-extrabold text-red-800 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Action Footer */}
          <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white border border-[#D6C9BC] text-[#5D4037] text-xs sm:text-sm font-bold cursor-pointer touch-manipulation"
            >
              रद्द करें (Cancel)
            </button>
            <button
              type="submit"
              className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#D81B60] via-[#880E4F] to-indigo-700 hover:opacity-95 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-md cursor-pointer touch-manipulation"
            >
              <Camera className="w-4 h-4 text-[#FACC15]" />
              <span>🔦 लाइव क्वालिटी चेक कैमरा व टॉर्च शुरू करें</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
