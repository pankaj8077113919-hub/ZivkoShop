import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BadgeCheck,
  Check,
  Copy,
  CreditCard,
  FileText,
  Lock,
  Mail,
  MapPin,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { StoreSettings } from '../types';

export type LegalPageTab = 'privacy' | 'terms' | 'refund';

interface LegalPolicyPageProps {
  activeTab: LegalPageTab;
  storeSettings: StoreSettings;
  isOverlay?: boolean;
  onChangeTab: (tab: LegalPageTab) => void;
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

export const LegalPolicyPage: React.FC<LegalPolicyPageProps> = ({
  activeTab,
  storeSettings,
  isOverlay = false,
  onChangeTab,
  onClose,
}) => {
  const [copiedUrl, setCopiedUrl] = useState(false);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    if (!isOverlay) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [activeTab, isOverlay]);

  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const rawAddress = storeSettings.shopAddress?.trim();
  const storeLocation =
    rawAddress && rawAddress.toLowerCase().includes('kasganj')
      ? rawAddress
      : 'Kasganj, Uttar Pradesh - 207123, India';
  const supportPhone =
    storeSettings.supportPhone?.trim() || '+91 80771 13919';
  const telHref = normalizeTelHref(supportPhone);
  const whatsappDigits = normalizeWhatsappDigits(
    storeSettings.whatsappNumber || supportPhone
  );
  const ownerEmail =
    storeSettings.ownerEmail?.trim() || 'pankaj8077113919@gmail.com';
  const supportHours =
    storeSettings.supportHours?.trim() || '10:00 AM - 9:00 PM';
  const replacementDays = storeSettings.replacementDays || 3;

  const whatsappHelpUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(
    `Namaste ${shopName}, I need assistance regarding Privacy / Account Data / Order Policy.`
  )}`;

  const deletionMailtoUrl = `mailto:${ownerEmail}?subject=${encodeURIComponent(
    `Account & Data Deletion Request — ${shopName}`
  )}&body=${encodeURIComponent(
    `Hello ${shopName} Support Team,\n\nI would like to request deletion of my account and associated personal data.\n\nRegistered Name:\nRegistered 10-Digit Mobile Number:\nRole (Customer / Seller / Delivery Partner):\n\nThank you.`
  )}`;

  const publicTabUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?page=${activeTab}`
      : `/?page=${activeTab}`;

  const handleCopyPolicyUrl = async () => {
    try {
      await navigator.clipboard.writeText(publicTabUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const tabs: Array<{
    id: LegalPageTab;
    label: string;
    hindiLabel: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'privacy',
      label: 'Privacy Policy',
      hindiLabel: 'गोपनीयता नीति',
      icon: ShieldCheck,
    },
    {
      id: 'terms',
      label: 'Terms & Conditions',
      hindiLabel: 'नियम व शर्तें',
      icon: FileText,
    },
    {
      id: 'refund',
      label: 'Cancellation & Refund',
      hindiLabel: 'रद्दीकरण व रिफंड',
      icon: RefreshCw,
    },
  ];

  return (
    <div
      role={isOverlay ? 'dialog' : 'main'}
      aria-modal={isOverlay ? 'true' : undefined}
      aria-label={`${shopName} Legal & Privacy Center`}
      className={
        isOverlay
          ? 'fixed inset-0 z-[115] bg-black/75 backdrop-blur-xs overflow-y-auto'
          : 'min-h-screen w-full bg-slate-50 text-slate-900 flex flex-col'
      }
    >
      <div
        className={
          isOverlay
            ? 'min-h-screen w-full bg-slate-50 text-slate-900 flex flex-col'
            : 'flex-1 flex flex-col'
        }
      >
        {/* Top Store-Branded Legal Header */}
        <header className="sticky top-0 z-30 bg-[#C2185B] text-white border-b border-white/20 shadow-md">
          <div className="max-w-4xl mx-auto px-3 sm:px-6 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onClose}
                aria-label="Back to Store"
                className="min-h-[38px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>स्टोर पर वापस</span>
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  {storeSettings.shopLogoUrl ? (
                    <img
                      src={storeSettings.shopLogoUrl}
                      alt={shopName}
                      className="w-6 h-6 rounded-md object-cover border border-white/30 shrink-0"
                      loading="lazy"
                      decoding="async"
                    />
                  ) : (
                    <Store className="w-4 h-4 text-[#FFE500] shrink-0" />
                  )}
                  <h1 className="font-display font-extrabold text-sm sm:text-base truncate">
                    {shopName} — Legal &amp; Privacy
                  </h1>
                  <BadgeCheck className="w-4 h-4 text-[#FFE500] shrink-0" />
                </div>
                <p className="text-[11px] text-pink-100 truncate">
                  Kasganj, Uttar Pradesh, India · Official Store Policies
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopyPolicyUrl()}
                title="Copy public policy URL"
                className="min-h-[36px] px-2.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer touch-manipulation"
              >
                {copiedUrl ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#FFE500]" />
                    <span className="hidden sm:inline">लिंक कॉपी हुआ</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-[#FFE500]" />
                    <span className="hidden sm:inline">Copy Link</span>
                  </>
                )}
              </button>
              {isOverlay && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close legal page"
                  className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 inline-flex items-center justify-center text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>

          {/* 3-Tab Switcher: Privacy Policy / Terms & Conditions / Cancellation & Refund */}
          <div className="max-w-4xl mx-auto px-3 sm:px-6 pb-2.5 flex items-center gap-2 overflow-x-auto no-scrollbar">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onChangeTab(tab.id)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors touch-manipulation ${
                    isActive
                      ? 'bg-white text-[#AD1457] shadow-sm'
                      : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{tab.label}</span>
                  <span
                    className={`text-[10px] font-bold ${
                      isActive ? 'text-pink-700' : 'text-pink-100'
                    }`}
                  >
                    ({tab.hindiLabel})
                  </span>
                </button>
              );
            })}
          </div>
        </header>

        {/* Main Content */}
        <div className="flex-1 max-w-4xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-7 space-y-5">
          {/* Verified Store Identity Card */}
          <div className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-extrabold">
                  ✓ Verified Store Policy
                </span>
                <span className="text-[11px] font-semibold text-slate-500">
                  Last Updated: December 2026
                </span>
              </div>
              <h2 className="font-display font-black text-lg sm:text-xl text-slate-900">
                {shopName}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 flex items-start gap-1.5">
                <MapPin className="w-4 h-4 text-[#D81B60] shrink-0 mt-0.5" />
                <span>{storeLocation}</span>
              </p>
            </div>

            <div className="flex flex-wrap gap-2 text-xs">
              <a
                href={`mailto:${ownerEmail}`}
                className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-900 font-bold inline-flex items-center gap-1.5"
              >
                <Mail className="w-3.5 h-3.5 text-[#D81B60]" />
                <span>{ownerEmail}</span>
              </a>
              <a
                href={telHref}
                className="px-3 py-2 rounded-xl bg-pink-50 hover:bg-pink-100 border border-pink-200 text-[#AD1457] font-bold inline-flex items-center gap-1.5"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                <span>{supportPhone}</span>
              </a>
            </div>
          </div>

          {/* TAB 1: PRIVACY POLICY (/?page=privacy) */}
          {activeTab === 'privacy' && (
            <article className="space-y-4">
              <div className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
                <div className="border-b border-slate-100 pb-4">
                  <h3 className="font-display font-black text-xl text-slate-900">
                    Privacy Policy (गोपनीयता नीति)
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 mt-1.5">
                    This Privacy Policy describes how <strong>{shopName}</strong>{' '}
                    (operating from <strong>Kasganj, Uttar Pradesh, India</strong>)
                    collects, uses, protects, and handles personal information across
                    our Customer Storefront, Seller (Dukaandar) App, and Delivery
                    Partner App. By using our platform, you agree to the practices
                    described below.
                  </p>
                </div>

                {/* Section 1: Information Collected */}
                <section className="space-y-2">
                  <h4 className="font-display font-extrabold text-base text-slate-900 flex items-center gap-2">
                    <UserCheck className="w-4 h-4 text-[#D81B60] shrink-0" />
                    <span>1. Information We Collect (एकत्र की जाने वाली जानकारी)</span>
                  </h4>
                  <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-slate-700">
                    <li>
                      <strong>Account &amp; Order Details:</strong> Your full name,
                      10-digit mobile number, delivery street address, landmark,
                      PIN code, and order history so we can confirm, pack, invoice,
                      and deliver your orders.
                    </li>
                    <li>
                      <strong>Real-Time GPS Location:</strong> When permitted by you,
                      we collect GPS coordinates during checkout, Seller shop
                      verification, and active Delivery Partner shifts. Location data
                      is used <strong>solely for accurate doorstep delivery, pincode
                      service verification, and live rider tracking</strong>.
                    </li>
                    <li>
                      <strong>Camera &amp; Microphone (Feature-Specific Only):</strong>{' '}
                      Camera access is used only when you choose to upload a product
                      search photo, return/defect proof photo, or live KYC selfie/shop
                      photo. Microphone access is used strictly during active In-App
                      Voice Calls or Hindi voice search—never in the background.
                    </li>
                    <li>
                      <strong>Seller &amp; Delivery Partner Verification:</strong>{' '}
                      Registered sellers and delivery riders provide shop/vehicle
                      photos, GPS coordinates, and personal access PINs solely for
                      marketplace onboarding and order fulfillment.
                    </li>
                  </ul>
                </section>

                {/* Section 2: Number Masking & Data Security */}
                <section className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-2">
                  <h4 className="font-display font-extrabold text-base text-emerald-950 flex items-center gap-2">
                    <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
                    <span>
                      2. Number Masking &amp; Data Security (नंबर मास्किंग और सुरक्षा)
                    </span>
                  </h4>
                  <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-emerald-950/90">
                    <li>
                      <strong>Phone Number Masking:</strong> Customer and delivery
                      partner phone numbers are masked (for example,{' '}
                      <code className="px-1.5 py-0.5 rounded bg-white/80 font-mono font-bold">
                        +91 ••••••XXXX
                      </code>
                      ) on Delivery and Seller order cards as well as during In-App
                      Voice Calls, which display only the store brand name and Order
                      ID.
                    </li>
                    <li>
                      <strong>Zero Data Selling:</strong> We{' '}
                      <strong>never sell, rent, or trade</strong> your mobile number,
                      address, order history, or GPS coordinates to third-party
                      marketers, advertisers, or data brokers.
                    </li>
                    <li>
                      <strong>Encrypted Storage &amp; Access Controls:</strong> All
                      app traffic runs over encrypted HTTPS/TLS, and sensitive admin,
                      seller, and rider routes are protected by server-verified PIN
                      sessions and Firestore security rules.
                    </li>
                  </ul>
                </section>

                {/* Section 3: Payment Security */}
                <section className="p-4 rounded-2xl bg-blue-50 border border-blue-200 space-y-2">
                  <h4 className="font-display font-extrabold text-base text-blue-950 flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-blue-700 shrink-0" />
                    <span>3. Payment Security (पेमेंट सुरक्षा)</span>
                  </h4>
                  <p className="text-xs sm:text-sm text-blue-950/90">
                    Online payments made via UPI, Debit/Credit Cards, Wallets, or
                    Netbanking are processed exclusively through trusted, PCI-DSS
                    compliant payment gateways (such as <strong>Razorpay</strong>).{' '}
                    <strong>
                      {shopName} never collects, views, or stores your Credit/Debit
                      Card number, CVV, bank password, or UPI PIN on our servers.
                    </strong>{' '}
                    For Cash on Delivery (COD) orders, only the payable invoice amount
                    and payment status are recorded.
                  </p>
                </section>

                {/* Section 4: User Rights & Account Deletion */}
                <section className="p-4 rounded-2xl bg-pink-50 border border-pink-200 space-y-2.5">
                  <h4 className="font-display font-extrabold text-base text-[#880E4F] flex items-center gap-2">
                    <Trash2 className="w-4 h-4 text-[#C2185B] shrink-0" />
                    <span>
                      4. User Rights &amp; Account / Data Deletion (डेटा हटाने का अधिकार)
                    </span>
                  </h4>
                  <p className="text-xs sm:text-sm text-slate-800">
                    You have full control over your personal data. At any time, you
                    may request to view, update, or permanently delete your account,
                    saved addresses, KYC profile, or order contact details from{' '}
                    <strong>{shopName}</strong> (excluding records legally required
                    for completed tax invoices). Deletion requests are processed
                    within <strong>7 business days</strong>.
                  </p>
                  <div className="flex flex-wrap gap-2.5 pt-1">
                    <a
                      href={deletionMailtoUrl}
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <Mail className="w-4 h-4 shrink-0" />
                      <span>Request Account / Data Deletion ({ownerEmail})</span>
                    </a>
                    <a
                      href={whatsappHelpUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-h-[42px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>WhatsApp Privacy Support</span>
                    </a>
                  </div>
                </section>

                {/* Section 5: Contact & Grievance Redressal */}
                <section className="space-y-1.5 border-t border-slate-100 pt-4 text-xs sm:text-sm">
                  <h4 className="font-display font-extrabold text-base text-slate-900">
                    5. Official Contact &amp; Grievance Support
                  </h4>
                  <p>
                    <strong>Store / Entity:</strong> {shopName}
                  </p>
                  <p>
                    <strong>Location:</strong> {storeLocation}
                  </p>
                  <p>
                    <strong>Official Email:</strong>{' '}
                    <a
                      href={`mailto:${ownerEmail}`}
                      className="text-[#D81B60] font-bold underline"
                    >
                      {ownerEmail}
                    </a>
                  </p>
                  <p>
                    <strong>Customer Care Helpline:</strong>{' '}
                    <a href={telHref} className="text-[#D81B60] font-bold underline">
                      {supportPhone}
                    </a>{' '}
                    ({supportHours})
                  </p>
                </section>
              </div>
            </article>
          )}

          {/* TAB 2: TERMS & CONDITIONS (/?page=terms) */}
          {activeTab === 'terms' && (
            <article className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
              <div className="border-b border-slate-100 pb-4">
                <h3 className="font-display font-black text-xl text-slate-900">
                  Terms &amp; Conditions (नियम व शर्तें)
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-1.5">
                  Please read these Terms &amp; Conditions carefully before placing an
                  order or registering as a Seller or Delivery Partner on{' '}
                  <strong>{shopName}</strong> ({storeLocation}).
                </p>
              </div>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  1. Eligibility &amp; Authentic Information
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    Customers must provide a valid 10-digit Indian mobile number,
                    accurate delivery address, and correct PIN code when placing
                    orders.
                  </li>
                  <li>
                    Fake/invalid phone numbers, repeated OTP failures, abusive
                    behavior, or fraudulent order cancellations may result in
                    account restriction by store administration.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  2. Product Pricing, Availability &amp; Invoices
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    All prices are listed in Indian Rupees (INR) inclusive of
                    applicable taxes unless otherwise noted. Delivery fees, if any,
                    are displayed transparently at checkout before payment.
                  </li>
                  <li>
                    While stock is updated in real time, in rare cases of
                    simultaneous orders or inventory mismatch, {shopName} will
                    notify you promptly for an alternative or a full refund.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  3. Payments, Cash on Delivery (COD) &amp; OTP Delivery
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    Online payments (UPI, Cards, Netbanking) are handled securely by
                    authorized payment gateways.
                  </li>
                  <li>
                    {shopName} may verify COD orders via phone call prior to
                    dispatch. Delivery riders verify handover using your 4-digit
                    Delivery OTP.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  4. Marketplace Sellers &amp; Delivery Partners
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    Independent sellers onboarded on {shopName} are responsible for
                    authentic product descriptions, accurate stock, pricing, and
                    timely order packing.
                  </li>
                  <li>
                    Delivery Partners must protect customer privacy, use the
                    in-app masked calling system responsibly, and deliver items
                    safely within the promised window.
                  </li>
                </ul>
              </section>

              <section className="space-y-1.5 border-t border-slate-100 pt-4 text-xs sm:text-sm">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  5. Governing Law &amp; Jurisdiction
                </h4>
                <p>
                  These terms are governed by the laws of India, with local
                  jurisdiction in <strong>Kasganj, Uttar Pradesh, India</strong>.
                </p>
              </section>
            </article>
          )}

          {/* TAB 3: CANCELLATION & REFUND POLICY (/?page=refund) */}
          {activeTab === 'refund' && (
            <article className="rounded-2xl bg-white border border-slate-200 shadow-xs p-4 sm:p-6 space-y-5 text-sm text-slate-700 leading-relaxed">
              <div className="border-b border-slate-100 pb-4">
                <h3 className="font-display font-black text-xl text-slate-900">
                  Cancellation &amp; Refund Policy (रद्दीकरण व रिफंड नीति)
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 mt-1.5">
                  At <strong>{shopName}</strong> (Kasganj, Uttar Pradesh, India), we
                  aim to provide a fair, transparent cancellation, exchange, and
                  refund experience for every customer.
                </p>
              </div>

              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 space-y-1.5">
                <p className="font-display font-extrabold text-base text-emerald-950">
                  {replacementDays}-Day Easy Size Exchange &amp; Defective Return
                </p>
                <p className="text-xs sm:text-sm text-emerald-900">
                  {storeSettings.returnPolicyDetails ||
                    `You can request a size exchange or return for damaged, defective, or wrong items within ${replacementDays} days of delivery. Items must be unused, unwashed, and include original tags and packaging.`}
                </p>
              </div>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  1. Order Cancellation Policy (ऑर्डर कैंसिल करने के नियम)
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    <strong>Before Dispatch:</strong> You can cancel any order free
                    of charge directly from the <strong>My Orders / Track Order</strong>{' '}
                    screen before it is marked &ldquo;Out for Delivery&rdquo;.
                  </li>
                  <li>
                    <strong>Prepaid Cancellations:</strong> If you paid online via
                    UPI/Card/Razorpay and cancel before dispatch, a{' '}
                    <strong>100% refund</strong> is automatically initiated.
                  </li>
                  <li>
                    <strong>After Dispatch:</strong> Once an order is Out for
                    Delivery, cancellation may not be available in-app; please
                    contact Customer Care ({supportPhone}) for immediate assistance.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h4 className="font-display font-extrabold text-base text-slate-900">
                  2. Return &amp; Replacement Eligibility
                </h4>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm">
                  <li>
                    Size exchanges and return requests must be submitted within{' '}
                    <strong>{replacementDays} days</strong> of delivery via Track
                    Order or ZivkoShop Support.
                  </li>
                  <li>
                    If you receive a damaged, expired, or incorrect product, upload
                    a clear full-item photo inside the Return/Refund form or share
                    it on WhatsApp ({supportPhone}) for rapid approval.
                  </li>
                  <li>
                    Perishable grocery items or products marked &ldquo;No
                    Replacement&rdquo; are eligible for refund/replacement only if
                    delivered damaged, spoiled, or incorrect.
                  </li>
                </ul>
              </section>

              <section className="p-4 rounded-2xl bg-blue-50 border border-blue-200 space-y-2">
                <h4 className="font-display font-extrabold text-base text-blue-950">
                  3. Refund Processing Timeline (0 से 3 दिन में रिफंड नियम)
                </h4>
                <p className="text-xs sm:text-sm font-extrabold text-blue-950">
                  रिटर्न मंज़ूर होने पर 0 से 3 दिन के अंदर पैसा वापस (Refund) कर दिया जाएगा।
                </p>
                <ul className="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-blue-950/90">
                  <li>
                    <strong>सीधे बैंक / UPI खाते में रिफंड (0–3 Days Bank / UPI):</strong>{' '}
                    Prepaid (UPI / Card / Netbanking) और Cash on Delivery (COD) दोनों
                    ऑर्डर का मंज़ूर रिफंड <strong>0 से 3 दिन</strong> के अंदर आपके बैंक खाते,
                    मूल भुगतान माध्यम या दिए गए UPI ID पर भेज दिया जाता है।
                  </li>
                  <li>
                    <strong>ऐप वॉलेट में तुरंत रिफंड (Instant Wallet Refund):</strong>{' '}
                    ग्राहक चाहें तो रिफंड को ऐप वॉलेट में तुरंत प्राप्त कर सकते हैं और अगले ऑर्डर
                    में इस्तेमाल कर सकते हैं।
                  </li>
                </ul>
              </section>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <a
                  href={whatsappHelpUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>WhatsApp Refund / Return Desk</span>
                </a>
                <a
                  href={telHref}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <PhoneCall className="w-4 h-4 shrink-0" />
                  <span>Call {supportPhone}</span>
                </a>
              </div>
            </article>
          )}

          {/* Bottom Legal Footer Strip */}
          <div className="rounded-2xl bg-slate-100 border border-slate-200 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
            <p className="font-semibold">
              © {new Date().getFullYear()} {shopName} · Kasganj, Uttar Pradesh,
              India. All rights reserved.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-[#D81B60] hover:bg-[#C2185B] text-white font-extrabold text-xs cursor-pointer"
            >
              ← Return to {shopName}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
