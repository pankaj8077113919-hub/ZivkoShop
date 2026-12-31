import React, { useEffect } from 'react';
import {
  Clock,
  FileText,
  Mail,
  MapPin,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Truck,
  X,
} from 'lucide-react';
import { StoreSettings } from '../types';
import { getAllowedPincodeList, isLocalDeliveryMode } from '../utils/inventory';

export type StorePolicyModalType = 'contact' | 'return' | 'shipping' | 'terms';

interface StorePolicyModalsProps {
  activePolicy: StorePolicyModalType | null;
  storeSettings: StoreSettings;
  onClose: () => void;
}

function normalizeTelHref(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return 'tel:+918077113919';
  if (digits.length === 10) return `tel:+91${digits}`;
  if (digits.startsWith('91') && digits.length === 12) return `tel:+${digits}`;
  return `tel:+${digits}`;
}

function normalizeWhatsappDigits(phone: string): string {
  const digits = (phone || '').replace(/\D/g, '');
  if (!digits) return '918077113919';
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export const StorePolicyModals: React.FC<StorePolicyModalsProps> = ({
  activePolicy,
  storeSettings,
  onClose,
}) => {
  useEffect(() => {
    if (!activePolicy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activePolicy, onClose]);

  if (!activePolicy) return null;

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const shopAddress =
    storeSettings.shopAddress?.trim() || 'Kasganj, Uttar Pradesh - 207123';
  const supportPhone =
    storeSettings.supportPhone?.trim() || '+91 80771 13919';
  const whatsappDigits = normalizeWhatsappDigits(
    storeSettings.whatsappNumber || supportPhone
  );
  const telHref = normalizeTelHref(supportPhone);
  const ownerEmail =
    storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com';
  const supportHours =
    storeSettings.supportHours?.trim() || '10:00 AM - 9:00 PM';
  const replacementDays = storeSettings.replacementDays || 3;
  const localOnly = isLocalDeliveryMode(storeSettings);
  const allowedPins = getAllowedPincodeList(storeSettings);

  const whatsappHref = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
    `Namaste ${shopName}, mujhe product / order ke bare me jankari chahiye.`
  )}`;

  const modalTitle =
    activePolicy === 'contact'
      ? 'Contact Us'
      : activePolicy === 'return'
        ? 'Return & Exchange Policy'
        : activePolicy === 'shipping'
          ? 'Shipping & Delivery Policy'
          : 'Terms, Conditions & Privacy Policy';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={modalTitle}
      className="fixed inset-0 z-[95] bg-black/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg max-h-[88vh] bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="bg-[#C2185B] text-white px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {activePolicy === 'contact' && (
              <PhoneCall className="w-5 h-5 text-pink-100 shrink-0" />
            )}
            {activePolicy === 'return' && (
              <RefreshCw className="w-5 h-5 text-pink-100 shrink-0" />
            )}
            {activePolicy === 'shipping' && (
              <Truck className="w-5 h-5 text-pink-100 shrink-0" />
            )}
            {activePolicy === 'terms' && (
              <FileText className="w-5 h-5 text-pink-100 shrink-0" />
            )}
            <h2 className="font-display font-extrabold text-sm sm:text-base truncate">
              {modalTitle}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close policy dialog"
            className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 text-sm text-slate-700 leading-relaxed">
          {activePolicy === 'contact' && (
            <>
              <div className="p-3.5 rounded-xl bg-pink-50 border border-pink-200 space-y-1">
                <p className="font-display font-extrabold text-base text-[#AD1457]">
                  {shopName}
                </p>
                <p className="text-xs text-slate-700 flex items-start gap-2">
                  <MapPin className="w-4 h-4 text-[#D81B60] shrink-0 mt-0.5" />
                  <span>{shopAddress}</span>
                </p>
                <p className="text-xs text-slate-700 flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#D81B60] shrink-0" />
                  <span>Support Hours: {supportHours} (All Days)</span>
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[48px] px-4 py-3 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-xs"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>Chat on WhatsApp</span>
                </a>
                <a
                  href={telHref}
                  className="min-h-[48px] px-4 py-3 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-xs"
                >
                  <PhoneCall className="w-5 h-5 shrink-0" />
                  <span>Call {supportPhone}</span>
                </a>
              </div>

              <a
                href={`mailto:${ownerEmail}`}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2"
              >
                <Mail className="w-4 h-4 text-[#D81B60] shrink-0" />
                <span>Email: {ownerEmail}</span>
              </a>

              <p className="text-xs text-slate-500">
                For fastest assistance with sizing, delivery timing in Kasganj,
                or exchanges, tap Chat on WhatsApp or call us directly during
                store hours.
              </p>
            </>
          )}

          {activePolicy === 'return' && (
            <>
              <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 flex items-start gap-2.5">
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                <div>
                  <p className="font-extrabold text-emerald-950 text-sm">
                    {replacementDays}-Day Easy Size Exchange &amp; Defective
                    Item Return
                  </p>
                  <p className="text-xs text-emerald-900 mt-1">
                    {storeSettings.returnPolicyDetails ||
                      `For Kasganj local orders, we offer easy ${replacementDays}-day size exchange and defective/wrong item return. Products must be unused with original tags and packaging intact.`}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm">
                <h3 className="font-bold text-slate-900">
                  Eligibility &amp; Conditions
                </h3>
                <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
                  <li>
                    Request a size exchange or defective-item return within{' '}
                    <strong>{replacementDays} days</strong> of delivery.
                  </li>
                  <li>
                    Items must be <strong>unworn, unwashed, unused</strong> and
                    returned with all <strong>original tags, bills, and packaging intact</strong>.
                  </li>
                  <li>
                    For damaged or wrong items received, please share a clear
                    full-item photo via Customer Care or WhatsApp ({supportPhone}).
                  </li>
                  <li>
                    <strong>0–3 Days Refund Guarantee (0 से 3 दिन में रिफंड):</strong>{' '}
                    रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।
                    आप <strong>सीधे बैंक / UPI खाते में रिफंड</strong> या{' '}
                    <strong>ऐप वॉलेट में तुरंत रिफंड (Instant Wallet Refund)</strong>{' '}
                    चुन सकते हैं।
                  </li>
                  <li>
                    Perishable grocery items or items marked &ldquo;No
                    Replacement&rdquo; on the product page are eligible only if
                    delivered damaged or incorrect.
                  </li>
                </ul>
              </div>
            </>
          )}

          {activePolicy === 'shipping' && (
            <>
              <div className="p-3.5 rounded-xl bg-pink-50 border border-pink-200 space-y-1.5">
                <p className="font-extrabold text-[#AD1457] text-sm">
                  Current Service Area:{' '}
                  {localOnly
                    ? `Local Delivery (${allowedPins.join(', ')})`
                    : 'All India Delivery Active'}
                </p>
                <p className="text-xs text-slate-700">
                  {storeSettings.shippingPolicyDetails ||
                    'Same-day or next-day delivery within 24 hours across Kasganj (PIN 207123). Standard courier delivery (3-6 business days) applies when All India Delivery is enabled.'}
                </p>
              </div>

              <div className="space-y-2.5 text-xs sm:text-sm">
                <h3 className="font-bold text-slate-900">
                  Delivery Timelines &amp; Charges
                </h3>
                <ul className="list-disc pl-5 space-y-1.5 text-slate-700">
                  <li>
                    <strong>Kasganj Local (PIN 207123):</strong> Fast doorstep
                    delivery — Same-day or within <strong>24 hours</strong> of
                    order confirmation.
                  </li>
                  <li>
                    <strong>All India Courier (When Enabled):</strong>{' '}
                    Dispatched via trusted courier partners within 24–48 hours;
                    estimated delivery in <strong>3–6 business days</strong>.
                  </li>
                  <li>
                    <strong>Delivery Charges:</strong>{' '}
                    {storeSettings.allDeliveryFree ||
                    (typeof storeSettings.deliveryFee === 'number' &&
                      storeSettings.deliveryFee <= 0) ? (
                      <>
                        <strong>FREE Delivery (₹0)</strong> is currently active
                        on all orders across the entire store!
                      </>
                    ) : (
                      <>
                        Orders of{' '}
                        <strong>
                          ₹{storeSettings.freeDeliveryThreshold ?? 499}
                        </strong>{' '}
                        and above qualify for FREE delivery. Orders below the
                        threshold carry a ₹{storeSettings.deliveryFee ?? 40}{' '}
                        delivery charge.
                      </>
                    )}
                  </li>
                  <li>
                    <strong>COD Confirmation:</strong> Our Kasganj dispatch team
                    may call your registered 10-digit mobile number to confirm
                    Cash on Delivery orders prior to dispatch.
                  </li>
                </ul>
              </div>
            </>
          )}

          {activePolicy === 'terms' && (
            <div className="space-y-3 text-xs sm:text-sm">
              <div>
                <h3 className="font-bold text-slate-900 mb-1">
                  1. Terms &amp; Conditions
                </h3>
                <ul className="list-disc pl-5 space-y-1 text-slate-700">
                  <li>
                    All products listed on <strong>{shopName}</strong> ({shopAddress})
                    are priced in Indian Rupees (INR) inclusive of applicable
                    taxes.
                  </li>
                  <li>
                    Inventory is updated in real time; in rare cases of
                    simultaneous orders or stock discrepancy, our team will
                    notify you promptly for an exchange or full refund.
                  </li>
                  <li>
                    Online payments (UPI, Cards, Netbanking) are processed
                    securely through Razorpay. We never store your card PIN,
                    CVV, or banking passwords.
                  </li>
                  <li>
                    {shopName} reserves the right to verify Cash on Delivery
                    orders by phone call before dispatch.
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="font-bold text-slate-900 mb-1">
                  2. Privacy Policy
                </h3>
                <ul className="list-disc pl-5 space-y-1 text-slate-700">
                  <li>
                    We collect only the information required to fulfill and
                    deliver your order: your name, mobile number, delivery
                    address, pincode, and optional GPS pin.
                  </li>
                  <li>
                    Your contact details are used solely for order confirmation,
                    delivery coordination, invoices, and customer support. We
                    never sell or rent your personal information to third
                    parties.
                  </li>
                  <li>
                    For any privacy or data-removal request, email{' '}
                    <a
                      href={`mailto:${ownerEmail}`}
                      className="text-[#D81B60] font-bold underline"
                    >
                      {ownerEmail}
                    </a>{' '}
                    or call {supportPhone}.
                  </li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Footer Close */}
        <div className="p-3.5 bg-slate-50 border-t border-slate-200 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white font-extrabold text-sm cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
