import React from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  MessageCircle,
  Navigation,
  Package,
  Printer,
  ShieldCheck,
  ShoppingBag,
  XCircle,
} from 'lucide-react';
import { formatINR } from '../data/products';
import { OrderItem, Product, StoreOrder, StoreSettings } from '../types';
import {
  formatIndianDisplayPhone,
  getWhatsappOrderNumber91,
  normalizeIndianPhone10,
} from '../utils/inventory';
import {
  buildOwnerWhatsappReceiptUrl,
  DEFAULT_OWNER_EMAIL,
  getOwnerEmail,
} from '../utils/ownerNotifications';
import { ProductVisual } from './ProductVisual';

export type InvoiceViewContext = 'checkout' | 'cancelled' | 'history' | 'admin';

interface InvoiceModalProps {
  order: StoreOrder | null;
  products?: Product[];
  storeSettings: StoreSettings;
  context?: InvoiceViewContext;
  onClose: () => void;
  onBackToOrders?: () => void;
  onTrackLiveOrder?: (orderId: string) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Formats a timestamp strictly in Indian DD/MM/YYYY, hh:mm AM/PM format.
 */
function formatIndianDateTime(ts?: number, fallback?: string): string {
  const date =
    typeof ts === 'number' && Number.isFinite(ts) && ts > 0
      ? new Date(ts)
      : fallback
        ? new Date(fallback)
        : null;
  if (!date || Number.isNaN(date.getTime())) {
    return fallback || '—';
  }
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  let hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12;
  if (hours === 0) hours = 12;
  const hh = String(hours).padStart(2, '0');
  return `${dd}/${mm}/${yyyy}, ${hh}:${minutes} ${ampm}`;
}

/**
 * Generates an official sequential Indian Retail Invoice number (e.g., PMM-2026-1004).
 */
function buildOfficialInvoiceNumber(
  order: Pick<StoreOrder, 'orderId' | 'createdTimestamp'>,
  prefixSetting?: string
): string {
  const cleanPrefix =
    (prefixSetting || 'PMM')
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, 6) || 'PMM';
  const date =
    typeof order.createdTimestamp === 'number' && order.createdTimestamp > 0
      ? new Date(order.createdTimestamp)
      : new Date();
  const year = Number.isNaN(date.getTime())
    ? new Date().getFullYear()
    : date.getFullYear();

  const digitGroups = String(order.orderId || '').match(/\d+/g);
  const rawSeq =
    digitGroups && digitGroups.length > 0
      ? digitGroups[digitGroups.length - 1]
      : String((order.createdTimestamp || Date.now()) % 10000);
  const paddedSeq = rawSeq.slice(-6).padStart(4, '0');

  return `${cleanPrefix}-${year}-${paddedSeq}`;
}

const ONES = [
  '',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
  'Ten',
  'Eleven',
  'Twelve',
  'Thirteen',
  'Fourteen',
  'Fifteen',
  'Sixteen',
  'Seventeen',
  'Eighteen',
  'Nineteen',
];

const TENS = [
  '',
  '',
  'Twenty',
  'Thirty',
  'Forty',
  'Fifty',
  'Sixty',
  'Seventy',
  'Eighty',
  'Ninety',
];

function twoDigitWords(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  const ten = Math.floor(n / 10);
  const rem = n % 10;
  return rem > 0 ? `${TENS[ten]}-${ONES[rem]}` : TENS[ten];
}

function threeDigitWords(n: number): string {
  const hundred = Math.floor(n / 100);
  const rem = n % 100;
  const parts: string[] = [];
  if (hundred > 0) parts.push(`${ONES[hundred]} Hundred`);
  if (rem > 0) parts.push(twoDigitWords(rem));
  return parts.join(' ');
}

/**
 * Converts a numeric INR value into official Indian Rupees words
 * (e.g., 499 -> "Rupees Four Hundred Ninety-Nine Only",
 *  125450 -> "Rupees One Lakh Twenty-Five Thousand Four Hundred Fifty Only").
 */
function convertAmountToIndianRupeesWords(rawAmount: number): string {
  if (!Number.isFinite(rawAmount) || rawAmount <= 0) {
    return 'Rupees Zero Only';
  }
  const totalPaise = Math.round(rawAmount * 100);
  const rupees = Math.floor(totalPaise / 100);
  const paise = totalPaise % 100;

  const parts: string[] = [];
  let remaining = rupees;

  const crore = Math.floor(remaining / 10000000);
  remaining %= 10000000;
  if (crore > 0) {
    parts.push(`${threeDigitWords(crore)} Crore`);
  }

  const lakh = Math.floor(remaining / 100000);
  remaining %= 100000;
  if (lakh > 0) {
    parts.push(`${twoDigitWords(lakh)} Lakh`);
  }

  const thousand = Math.floor(remaining / 1000);
  remaining %= 1000;
  if (thousand > 0) {
    parts.push(`${twoDigitWords(thousand)} Thousand`);
  }

  if (remaining > 0) {
    parts.push(threeDigitWords(remaining));
  }

  const rupeeText = parts.length > 0 ? parts.join(' ') : 'Zero';
  if (paise > 0) {
    return `Rupees ${rupeeText} and ${twoDigitWords(paise)} Paise Only`;
  }
  return `Rupees ${rupeeText} Only`;
}

function resolveItemVisual(
  item: OrderItem,
  catalogProducts: Product[]
): { url?: string; matchedProduct?: Product } {
  const matchedProduct = catalogProducts.find(
    (p) =>
      p.id === item.productId ||
      p.title.trim().toLowerCase() === item.title.trim().toLowerCase()
  );

  if (item.image && item.image.trim()) {
    return { url: item.image.trim(), matchedProduct };
  }

  if (matchedProduct) {
    const colorMatch = matchedProduct.colors?.find(
      (c) =>
        c.name.trim().toLowerCase() ===
        (item.selectedColor || '').trim().toLowerCase()
    );
    const url =
      colorMatch?.photos?.[0]?.url ||
      colorMatch?.image ||
      matchedProduct.colors?.[0]?.photos?.[0]?.url ||
      matchedProduct.colors?.[0]?.image ||
      matchedProduct.image ||
      matchedProduct.images?.[0];
    return { url, matchedProduct };
  }

  return {};
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  order,
  products = [],
  storeSettings,
  context = 'history',
  onClose,
  onBackToOrders,
  onTrackLiveOrder,
}) => {
  if (!order) return null;

  const isCancelled = order.status === 'Cancelled';
  const shopName = storeSettings.shopName?.trim() || 'ZivkoShop';
  const shopAddress =
    storeSettings.shopAddress?.trim() || 'Kasganj, Uttar Pradesh - 207123';
  const storeGstin = (storeSettings.gstin || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 15);
  const hasGstin = Boolean(storeGstin);
  const officialInvoiceTitle = hasGstin
    ? 'TAX INVOICE'
    : 'RETAIL INVOICE / BILL OF SUPPLY';

  const supportPhone =
    storeSettings.supportPhone?.trim() || '+91 80771 13919';
  const whatsappDisplay = formatIndianDisplayPhone(
    normalizeIndianPhone10(getWhatsappOrderNumber91(storeSettings), '8077113919')
  );
  const supportHours =
    storeSettings.supportHours?.trim() || '10:00 AM - 9:00 PM';
  const ownerEmail = getOwnerEmail(storeSettings) || DEFAULT_OWNER_EMAIL;

  const officialInvoiceNo = buildOfficialInvoiceNumber(
    order,
    storeSettings.orderIdPrefix
  );
  const formattedOrderDateTime = formatIndianDateTime(
    order.createdTimestamp,
    order.createdAt
  );
  const formattedCancelledDateTime = isCancelled
    ? formatIndianDateTime(
        order.cancelledTimestamp,
        order.cancelledAt ||
          order.stageTimestamps?.Cancelled ||
          order.updatedAt ||
          order.createdAt
      )
    : '';

  const isRazorpayPaid = Boolean(order.razorpayPaymentId);
  const isOnlinePaid =
    order.paymentStatus === 'Paid' ||
    isRazorpayPaid ||
    order.paymentMethod === 'UPI';

  const paymentStatusLabel =
    order.grandTotal === 0 && (order.walletUsedAmount || 0) > 0
      ? 'Paid via App Wallet'
      : order.paymentStatus === 'Paid' || isRazorpayPaid
        ? 'Paid (Verified)'
        : order.paymentMethod === 'COD'
          ? 'Cash on Delivery (COD)'
          : 'Online Payment (Pending Verification)';

  const paymentModeLabel =
    order.grandTotal === 0 && (order.walletUsedAmount || 0) > 0
      ? 'In-App Wallet Balance (100%)'
      : order.paymentMethod === 'COD'
        ? 'Cash on Delivery - COD'
        : isRazorpayPaid
          ? 'Online Paid via Razorpay'
          : 'Online Payment (UPI)';

  const paymentTxnId =
    order.utrNumber === 'WALLET'
      ? ''
      : order.razorpayPaymentId || order.utrNumber || '';
  const paymentTxnLabel = order.razorpayPaymentId
    ? 'Razorpay Payment / Txn ID'
    : order.utrNumber
      ? 'UPI UTR / Reference ID'
      : '';

  const grandTotalInWords = convertAmountToIndianRupeesWords(order.grandTotal);
  const totalItemQty = order.items.reduce(
    (sum, it) => sum + Math.max(1, it.quantity || 1),
    0
  );

  const refundNote =
    isOnlinePaid && order.paymentMethod !== 'COD'
      ? 'Online payment refund will be credited within 5–7 working days to your original payment method.'
      : 'Cash on Delivery (COD) Order — No online amount was charged.';

  const fullAddress = `${order.address}${
    order.landmark ? `, Near ${order.landmark}` : ''
  }, ${order.cityState} - ${order.pincode}`;

  const ownerWhatsappReceiptHref = buildOwnerWhatsappReceiptUrl(
    isCancelled ? 'order_cancelled' : 'new_order',
    order,
    storeSettings
  );

  const handleDownloadHtml = () => {
    const itemRows = order.items
      .map(
        (item, idx) => `
      <tr>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:center;font-weight:700;color:#475569;">${idx + 1}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;">
          <strong style="color:#0f172a;">${escapeHtml(item.title)}</strong>
          <div style="font-size:11px;color:#475569;margin-top:2px;">Size/Variant: ${escapeHtml(item.selectedSize || 'Standard')}${item.selectedColor ? ` · ${escapeHtml(item.selectedColor)}` : ''}</div>
        </td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:center;font-weight:700;">${item.quantity}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;white-space:nowrap;">${formatINR(item.unitPrice)}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;text-align:right;font-weight:800;white-space:nowrap;">${formatINR(item.lineTotal)}</td>
      </tr>`
      )
      .join('');

    const htmlDoc = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapeHtml(officialInvoiceTitle)} ${escapeHtml(officialInvoiceNo)} - ${escapeHtml(shopName)}</title>
<style>
  body { font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 720px; margin: 18px auto; padding: 24px; background: #fff; border: 2px solid #cbd5e1; border-radius: 12px; }
  .inv-type { text-align:center; font-size:12px; font-weight:900; letter-spacing:1.4px; color:#fff; background:${isCancelled ? '#dc2626' : '#0f172a'}; padding:6px 12px; border-radius:6px; text-transform:uppercase; margin-bottom:14px; }
  .head { text-align:center; border-bottom:2px solid #0f172a; padding-bottom:14px; margin-bottom:14px; }
  .gstin-pill { display:inline-block; margin-top:6px; padding:4px 12px; background:#eff6ff; border:1px solid #93c5fd; border-radius:6px; font-family:monospace; font-size:13px; font-weight:800; color:#1e3a8a; letter-spacing:1px; }
  .meta-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px; padding:12px; font-size:12px; margin-bottom:12px; }
  .meta-label { font-size:10px; font-weight:700; text-transform:uppercase; color:#64748b; margin-bottom:2px; }
  .meta-val { font-weight:800; color:#0f172a; }
  table { width:100%; border-collapse:collapse; margin-top:10px; font-size:12.5px; border:1px solid #cbd5e1; }
  th { background:#f1f5f9; text-align:left; padding:8px 6px; border-bottom:2px solid #94a3b8; font-size:11px; text-transform:uppercase; color:#1e293b; }
  .totals { margin-top:12px; font-size:13px; border:1px solid #cbd5e1; border-radius:8px; padding:12px; background:#f8fafc; }
  .row { display:flex; justify-content:space-between; padding:4px 0; }
  .grand { border-top:2px solid #0f172a; margin-top:6px; padding-top:8px; font-size:16px; font-weight:900; }
  .words { margin-top:8px; padding:8px 10px; background:#fff; border:1px dashed #94a3b8; border-radius:6px; font-size:12px; font-weight:700; color:#1e293b; }
  .terms { margin-top:14px; padding-top:10px; border-top:1px solid #cbd5e1; font-size:11px; color:#334155; line-height:1.55; }
  .sig-row { display:flex; justify-content:space-between; align-items:flex-end; margin-top:16px; padding-top:10px; border-top:1px dashed #cbd5e1; }
  .footer-cert { text-align:center; margin-top:14px; padding-top:8px; border-top:1px solid #e2e8f0; font-size:11px; font-weight:800; color:#475569; text-transform:uppercase; letter-spacing:0.5px; }
</style>
</head>
<body>
  <div class="inv-type">${isCancelled ? `CANCELLED — ${escapeHtml(officialInvoiceTitle)}` : escapeHtml(officialInvoiceTitle)}</div>
  <div class="head">
    <h1 style="margin:0;font-size:22px;letter-spacing:0.5px;">${escapeHtml(shopName.toUpperCase())}</h1>
    <p style="margin:4px 0 0;font-size:12.5px;font-weight:600;color:#334155;">${escapeHtml(shopAddress)}</p>
    <p style="margin:3px 0 0;font-size:12px;color:#475569;">Customer Care: <strong>${escapeHtml(supportPhone)}</strong> (${escapeHtml(supportHours)}) • WhatsApp: <strong>${escapeHtml(whatsappDisplay)}</strong></p>
    <p style="margin:2px 0 0;font-size:12px;color:#475569;">Support Email: <strong>${escapeHtml(ownerEmail)}</strong></p>
    ${hasGstin ? `<div class="gstin-pill">GSTIN: ${escapeHtml(storeGstin)}</div>` : ''}
  </div>

  <div class="meta-grid">
    <div>
      <div class="meta-label">Invoice Number</div>
      <div class="meta-val" style="font-family:monospace;font-size:14px;">${escapeHtml(officialInvoiceNo)}</div>
      <div class="meta-label" style="margin-top:6px;">Order Reference ID</div>
      <div class="meta-val">${escapeHtml(order.orderId)}</div>
    </div>
    <div style="text-align:right;">
      <div class="meta-label">Order Date &amp; Time</div>
      <div class="meta-val">${escapeHtml(formattedOrderDateTime)}</div>
      <div class="meta-label" style="margin-top:6px;">Payment Mode &amp; Status</div>
      <div class="meta-val">${escapeHtml(paymentModeLabel)} (${escapeHtml(paymentStatusLabel)})</div>
      ${paymentTxnId ? `<div style="margin-top:4px;font-family:monospace;font-size:11px;color:#047857;font-weight:800;">${escapeHtml(paymentTxnLabel)}: ${escapeHtml(paymentTxnId)}</div>` : ''}
    </div>
  </div>

  ${!isCancelled && order.deliveryOtp ? `<div style="margin:10px 0;padding:12px 14px;background:#ecfdf5;border:2px solid #16a34a;border-radius:10px;text-align:center;"><div style="font-size:12px;font-weight:800;color:#166534;">🔐 Customer Delivery OTP (डिलीवरी OTP)</div><div style="font-size:28px;font-weight:900;letter-spacing:6px;color:#14532d;margin:4px 0;font-family:monospace;">${escapeHtml(order.deliveryOtp)}</div><div style="font-size:11px;font-weight:700;color:#166534;">सामान लेते समय डिलीवरी बॉय को यह 4-अंकों का OTP बताएं${order.deliveryOtpVerified ? ' · ✅ Verified at Delivery' : ''}</div></div>` : ''}

  ${isCancelled ? `<div style="margin:10px 0;padding:10px 12px;background:#fef2f2;border:1.5px solid #fca5a5;border-radius:8px;font-size:12px;color:#991b1b;"><strong>❌ ORDER CANCELLED ON:</strong> ${escapeHtml(formattedCancelledDateTime)}<br/><strong>Reason:</strong> ${escapeHtml(order.cancellationReason || 'Customer cancelled')}<br/><strong>Refund Status:</strong> ${escapeHtml(refundNote)}</div>` : ''}

  <div style="margin:10px 0;padding:10px 12px;background:#fff;border:1px solid #cbd5e1;border-radius:8px;font-size:12.5px;">
    <div class="meta-label">Bill To / Ship To (Customer Details)</div>
    <div style="font-weight:800;color:#0f172a;font-size:13.5px;">${escapeHtml(order.customerName)} · +91 ${escapeHtml(order.customerMobile)}</div>
    <div style="color:#334155;margin-top:2px;">${escapeHtml(fullAddress)}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th style="width:44px;text-align:center;">S.No.</th>
        <th>Product Name &amp; Size/Variant</th>
        <th style="width:52px;text-align:center;">Qty</th>
        <th style="width:92px;text-align:right;">Unit Price (₹)</th>
        <th style="width:105px;text-align:right;">Total Amount (₹)</th>
      </tr>
    </thead>
    <tbody>${itemRows}</tbody>
  </table>

  <div class="totals">
    <div class="row"><span>Subtotal (${totalItemQty} item${totalItemQty === 1 ? '' : 's'})</span><strong>${formatINR(order.subtotal)}</strong></div>
    ${order.couponDiscount > 0 ? `<div class="row" style="color:#15803d;"><span>Coupon Discount (${escapeHtml(order.couponCode)})</span><strong>-${formatINR(order.couponDiscount)}</strong></div>` : ''}
    <div class="row"><span>Delivery Charge</span><strong style="color:${order.deliveryCharge === 0 ? '#15803d' : '#0f172a'};">${order.deliveryCharge === 0 ? 'FREE ₹0' : formatINR(order.deliveryCharge)}</strong></div>
    ${(order.codFee || 0) > 0 ? `<div class="row"><span>COD Handling Fee</span><strong>${formatINR(order.codFee || 0)}</strong></div>` : ''}
    ${(order.walletUsedAmount || 0) > 0 ? `<div class="row" style="color:#15803d;"><span>Wallet Balance Used</span><strong>-${formatINR(order.walletUsedAmount || 0)}</strong></div>` : ''}
    <div class="row grand"><span>${isCancelled ? 'Cancelled Order Total' : 'Grand Total'}</span><span>${formatINR(order.grandTotal)}</span></div>
    <div class="words"><strong>Amount in Words:</strong> ${escapeHtml(grandTotalInWords)}</div>
  </div>

  <div class="terms">
    <strong>Terms &amp; Conditions (Official Indian Retail Policy):</strong>
    <ol style="margin:4px 0 0 18px;padding:0;">
      <li><strong>3-Day Size Exchange / Defective Return (Kasganj):</strong> Within Kasganj (PIN 207123), size exchange or return of damaged/defective items is accepted within 3 days of delivery, provided the item is unused with original tags, packaging, and this invoice intact.</li>
      <li><strong>Online Payment Refunds:</strong> Approved refunds for online payments (Razorpay / UPI / Card) are processed within 5–7 working days to the original payment source.</li>
      ${hasGstin ? '<li>All prices shown above are inclusive of applicable GST.</li>' : '<li>No GST is charged separately on this Retail Invoice / Bill of Supply.</li>'}
      <li>All disputes are subject to Kasganj (Uttar Pradesh) jurisdiction.</li>
    </ol>
  </div>

  <div class="sig-row">
    <div style="font-size:11px;color:#475569;">
      Thank you for shopping with <strong>${escapeHtml(shopName)}</strong>!<br/>
      Need help? Call ${escapeHtml(supportPhone)} or WhatsApp ${escapeHtml(whatsappDisplay)}
    </div>
    <div style="text-align:right;">
      <div style="font-size:12px;font-weight:800;color:#0f172a;">For ${escapeHtml(shopName)}</div>
      <div style="margin-top:18px;border-top:1px solid #94a3b8;padding-top:4px;font-size:10.5px;font-weight:700;color:#475569;">Authorized Signatory</div>
    </div>
  </div>

  <div class="footer-cert">Computer Generated Official Invoice — Valid Without Physical Signature</div>
</body>
</html>`;

    const blob = new Blob([htmlDoc], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const safeInv = officialInvoiceNo.replace(/[^A-Za-z0-9_-]/g, '');
    link.download = `${isCancelled ? 'Cancelled-Invoice' : hasGstin ? 'Tax-Invoice' : 'Retail-Invoice'}-${safeInv || 'PMM'}.html`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div
      role="region"
      aria-label={
        isCancelled
          ? `Order Cancellation Invoice for ${order.orderId}`
          : `${officialInvoiceTitle} ${officialInvoiceNo}`
      }
      className="w-full max-w-full min-h-screen bg-slate-100 text-slate-900 relative z-20 flex flex-col box-border overflow-x-hidden"
    >
      {/* Top Bar (Hidden on Print) */}
      <div
        className={`print-hide sticky top-0 z-30 w-full max-w-full px-2.5 sm:px-5 py-2 text-white flex items-center justify-between gap-2 box-border shadow-sm ${
          isCancelled
            ? 'bg-gradient-to-r from-red-700 via-rose-600 to-red-600'
            : 'bg-gradient-to-r from-[#F43397] to-[#FB641B]'
        }`}
      >
        <button
          type="button"
          onClick={isCancelled && onBackToOrders ? onBackToOrders : onClose}
          aria-label="वापस जाएं / Go Back"
          className="pointer-events-auto relative z-30 min-h-[44px] h-11 px-3 rounded-xl bg-white/15 active:bg-white/25 text-white font-extrabold text-sm inline-flex items-center gap-1.5 shrink-0 cursor-pointer touch-manipulation"
        >
          <ArrowLeft className="w-5 h-5 shrink-0" />
          <span>वापस जाएं</span>
        </button>

        <p className="font-display font-extrabold text-xs sm:text-sm truncate text-center flex-1">
          {isCancelled
            ? 'कैंसिल बिल (Cancelled Invoice)'
            : officialInvoiceTitle}
        </p>

        <button
          type="button"
          onClick={handleDownloadHtml}
          aria-label="Download Official Invoice"
          className="pointer-events-auto relative z-30 min-w-[44px] min-h-[44px] h-11 px-2.5 rounded-xl bg-white/15 active:bg-white/25 text-white text-xs font-bold inline-flex items-center justify-center gap-1 shrink-0 cursor-pointer touch-manipulation"
        >
          <Download className="w-4 h-4 shrink-0" />
          <span className="hidden sm:inline">Download</span>
        </button>
      </div>

      {/* Printable Official Indian Retail / Tax Invoice Container */}
      <div className="flex-1 w-full max-w-2xl mx-auto px-3 py-4 pb-8 space-y-4 box-border">
        <div
          id="pmm-printable-invoice"
          className={`bg-white rounded-2xl border-2 p-4 sm:p-6 space-y-4 shadow-sm ${
            isCancelled ? 'border-red-400' : 'border-slate-300'
          }`}
        >
          {/* Official Document Type Strip */}
          <div
            className={`px-3 py-2 rounded-xl text-center font-display font-black text-xs sm:text-sm tracking-[0.12em] uppercase text-white ${
              isCancelled ? 'bg-red-600' : 'bg-slate-900'
            }`}
          >
            {isCancelled
              ? `CANCELLED — ${officialInvoiceTitle}`
              : officialInvoiceTitle}
          </div>

          {/* Official Store Header */}
          <div className="text-center pb-3.5 border-b-2 border-slate-900 space-y-1.5">
            <div className="flex items-center justify-center gap-2.5">
              {storeSettings.shopLogoUrl ? (
                <img
                  src={storeSettings.shopLogoUrl}
                  alt={shopName}
                  className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                  loading="lazy"
                  decoding="async"
                />
              ) : (
                <span className="w-10 h-10 rounded-lg bg-gradient-to-br from-[#F43397] to-[#FB641B] text-[#FFE500] font-display font-black text-lg flex items-center justify-center shrink-0">
                  {shopName.charAt(0).toUpperCase()}
                </span>
              )}
              <h1 className="font-display font-black text-xl sm:text-2xl tracking-tight text-slate-900 uppercase">
                {shopName}
              </h1>
            </div>

            <p className="text-xs font-bold text-slate-800 leading-snug">
              {shopAddress}
            </p>

            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-0.5 text-[11px] font-semibold text-slate-600">
              <span>
                Customer Care:{' '}
                <strong className="text-slate-900 tabular-nums">
                  {supportPhone}
                </strong>{' '}
                ({supportHours})
              </span>
              <span>•</span>
              <span>
                WhatsApp:{' '}
                <strong className="text-slate-900 tabular-nums">
                  {whatsappDisplay}
                </strong>
              </span>
            </div>

            <p className="text-[11px] font-semibold text-slate-600">
              Support Email:{' '}
              <strong className="text-slate-900">{ownerEmail}</strong>
            </p>

            {/* Optional GSTIN Banner — Printed ONLY when GSTIN is configured */}
            {hasGstin && (
              <div className="pt-1">
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-lg bg-indigo-50 border border-indigo-300 font-mono font-extrabold text-xs sm:text-sm text-indigo-950 tracking-wider">
                  GSTIN: {storeGstin}
                </span>
              </div>
            )}

            {/* Status Stamp */}
            <div className="pt-1.5">
              {isCancelled ? (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-red-600 text-white font-display font-black text-[11px] tracking-wider uppercase shadow-2xs">
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>ORDER CANCELLED</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-emerald-600 text-white font-display font-black text-[11px] tracking-wider uppercase shadow-2xs">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {order.status === 'Order Placed'
                      ? 'ORDER CONFIRMED'
                      : order.status.toUpperCase()}
                  </span>
                </span>
              )}
            </div>
          </div>

          {/* Official Invoice Metadata & Payment Proof Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 rounded-xl p-3.5 border border-slate-200">
            <div className="space-y-2">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Invoice Number
                </p>
                <p className="font-mono font-black text-sm sm:text-base text-slate-900 tabular-nums">
                  {officialInvoiceNo}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Order Reference ID
                </p>
                <p className="font-bold text-slate-800 tabular-nums">
                  {order.orderId}
                </p>
              </div>
            </div>

            <div className="space-y-2 sm:text-right">
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Order Date &amp; Time (IST)
                </p>
                <p className="font-extrabold text-slate-900 tabular-nums">
                  {formattedOrderDateTime}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  Payment Mode
                </p>
                <p
                  className={`font-extrabold ${
                    isRazorpayPaid || order.paymentStatus === 'Paid'
                      ? 'text-emerald-700'
                      : 'text-slate-900'
                  }`}
                >
                  {paymentModeLabel}
                </p>
                <p className="text-[11px] font-semibold text-slate-600">
                  Status: {paymentStatusLabel}
                </p>
              </div>
            </div>

            {paymentTxnId && (
              <div className="sm:col-span-2 bg-emerald-50 border border-emerald-300 rounded-lg px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-800">
                  {paymentTxnLabel}
                </span>
                <span className="font-mono font-extrabold text-xs text-emerald-950 break-all">
                  {paymentTxnId}
                </span>
              </div>
            )}

            {isCancelled && (
              <div className="sm:col-span-2 bg-red-50 border border-red-200 rounded-lg px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[10px] font-extrabold uppercase text-red-700">
                  Cancelled Date &amp; Time
                </span>
                <span className="font-extrabold text-red-800 tabular-nums">
                  {formattedCancelledDateTime}
                </span>
              </div>
            )}
          </div>

          {/* 4-Digit Customer Delivery OTP Badge */}
          {!isCancelled && order.deliveryOtp && (
            <div className="rounded-xl bg-emerald-50 border-2 border-emerald-500 p-3.5 text-center space-y-1.5 shadow-2xs">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800">
                🔐 आपका डिलीवरी OTP (Customer Delivery OTP)
              </p>
              <div className="inline-flex items-center justify-center px-5 py-1.5 rounded-xl bg-emerald-600 text-white font-mono font-black text-2xl sm:text-3xl tracking-[0.28em] shadow-xs tabular-nums">
                {order.deliveryOtp}
              </div>
              <p className="text-xs font-extrabold text-emerald-950 leading-snug">
                आपका डिलीवरी OTP: {order.deliveryOtp} — सामान लेते समय डिलीवरी बॉय को बताएं
              </p>
              {order.deliveryOtpVerified && (
                <p className="text-[11px] font-bold text-emerald-700">
                  ✅ OTP सत्यापित हो चुका है (Verified at Delivery)
                </p>
              )}
            </div>
          )}

          {/* Cancellation Reason & Refund Box (Only for Cancelled Orders) */}
          {isCancelled && (
            <div className="rounded-xl bg-red-50 border-2 border-red-200 p-3 space-y-2 text-xs">
              <div>
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-red-700">
                  Cancellation Reason / कैंसिल करने का कारण
                </p>
                <p className="font-extrabold text-sm text-red-950 mt-0.5">
                  {order.cancellationReason || 'Customer requested cancellation'}
                </p>
              </div>
              <div className="pt-2 border-t border-red-200 flex items-center gap-1.5 font-extrabold text-red-900">
                <ShieldCheck className="w-4 h-4 text-red-700 shrink-0" />
                <span>{refundNote}</span>
              </div>
            </div>
          )}

          {/* Bill To / Ship To Customer Details */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 text-xs space-y-1">
            <p className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500">
              Bill To / Delivery Address (ग्राहक विवरण)
            </p>
            <p className="font-extrabold text-sm text-slate-900">
              {order.customerName}{' '}
              <span className="font-bold text-slate-700 tabular-nums">
                · +91 {order.customerMobile}
              </span>
            </p>
            <p className="text-slate-700 leading-relaxed">{fullAddress}</p>
          </div>

          {/* Official 5-Column Itemized Breakdown Table */}
          <div className="rounded-xl border border-slate-300 overflow-x-auto">
            <table className="w-full text-xs border-collapse min-w-[340px]">
              <thead>
                <tr className="border-b-2 border-slate-300 bg-slate-100 text-[10px] uppercase tracking-wider text-slate-800">
                  <th className="py-2.5 px-2 text-center font-extrabold w-10">
                    S.No.
                  </th>
                  <th className="py-2.5 px-2 text-left font-extrabold">
                    Product Name &amp; Size/Variant
                  </th>
                  <th className="py-2.5 px-1.5 text-center font-extrabold w-11">
                    Qty
                  </th>
                  <th className="py-2.5 px-2 text-right font-extrabold whitespace-nowrap">
                    Unit Price (₹)
                  </th>
                  <th className="py-2.5 px-2 text-right font-extrabold whitespace-nowrap">
                    Total Amount (₹)
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 bg-white">
                {order.items.map((item, idx) => {
                  const { url, matchedProduct } = resolveItemVisual(
                    item,
                    products
                  );
                  return (
                    <tr key={item.id || idx}>
                      <td className="py-2.5 px-2 text-center font-bold text-slate-500 tabular-nums align-middle">
                        {idx + 1}
                      </td>
                      <td className="py-2.5 px-2 align-middle">
                        <div className="flex items-center gap-2 min-w-0">
                          <div className="w-9 h-9 rounded-md overflow-hidden bg-slate-100 border border-slate-200 shrink-0 flex items-center justify-center print-hide">
                            {url ? (
                              <img
                                src={url}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                className="w-full h-full object-cover"
                                loading="lazy"
                                decoding="async"
                              />
                            ) : matchedProduct ? (
                              <ProductVisual
                                product={matchedProduct}
                                className="w-full h-full"
                              />
                            ) : (
                              <Package className="w-4 h-4 text-slate-400" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 leading-tight line-clamp-2">
                              {item.title}
                            </p>
                            <p className="text-[10px] text-slate-600 mt-0.5">
                              Size: {item.selectedSize || 'Standard'}
                              {item.selectedColor
                                ? ` · ${item.selectedColor}`
                                : ''}
                            </p>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-1.5 text-center font-extrabold text-slate-900 tabular-nums align-middle">
                        {item.quantity}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-700 font-semibold tabular-nums align-middle whitespace-nowrap">
                        {formatINR(item.unitPrice)}
                      </td>
                      <td className="py-2.5 px-2 text-right font-extrabold text-slate-900 tabular-nums align-middle whitespace-nowrap">
                        {formatINR(item.lineTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totals & Amount in Indian Rupees Words */}
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-1.5 text-xs tabular-nums">
            <div className="flex justify-between text-slate-700">
              <span>
                Subtotal ({totalItemQty} item{totalItemQty === 1 ? '' : 's'})
              </span>
              <span className="font-bold text-slate-900">
                {formatINR(order.subtotal)}
              </span>
            </div>
            {order.couponDiscount > 0 && (
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>Coupon Discount ({order.couponCode})</span>
                <span>-{formatINR(order.couponDiscount)}</span>
              </div>
            )}
            <div className="flex justify-between text-slate-700">
              <span>Delivery Charge</span>
              <span
                className={`font-extrabold ${
                  order.deliveryCharge === 0
                    ? 'text-emerald-700'
                    : 'text-slate-900'
                }`}
              >
                {order.deliveryCharge === 0
                  ? 'FREE ₹0'
                  : formatINR(order.deliveryCharge)}
              </span>
            </div>
            {(order.codFee || 0) > 0 && (
              <div className="flex justify-between text-slate-700">
                <span>COD Handling Fee</span>
                <span className="font-bold text-slate-900">
                  {formatINR(order.codFee || 0)}
                </span>
              </div>
            )}
            {(order.walletUsedAmount || 0) > 0 && (
              <div className="flex justify-between text-emerald-700 font-bold">
                <span>👛 वॉलेट बैलेंस उपयोग (Wallet Used)</span>
                <span>-{formatINR(order.walletUsedAmount || 0)}</span>
              </div>
            )}

            <div className="flex justify-between items-center pt-2.5 mt-1 border-t-2 border-slate-900 text-base sm:text-lg font-black text-slate-900">
              <span>{isCancelled ? 'Cancelled Total' : 'Grand Total'}</span>
              <span className={isCancelled ? 'text-red-700' : 'text-slate-950'}>
                {formatINR(order.grandTotal)}
              </span>
            </div>

            <div className="mt-2 p-2.5 rounded-lg bg-white border border-dashed border-slate-300 text-[11px] sm:text-xs font-bold text-slate-800">
              <span className="text-slate-500 uppercase text-[10px] font-extrabold mr-1.5">
                Amount in Words:
              </span>
              <span className="text-slate-950">{grandTotalInWords}</span>
            </div>
          </div>

          {/* Official Indian E-Commerce Terms & Authorized Signatory */}
          <div className="pt-3 border-t border-slate-300 space-y-3 text-left">
            <div className="space-y-1">
              <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>Terms &amp; Conditions (Official Store Policy)</span>
              </p>
              <ul className="text-[10.5px] sm:text-[11px] text-slate-600 leading-relaxed space-y-1 list-disc pl-4">
                <li>
                  <strong className="text-slate-800">
                    3-Day Exchange / Defective Return (Kasganj):
                  </strong>{' '}
                  Within Kasganj (PIN 207123), size exchange or defective item
                  return is accepted within 3 days of delivery, provided the
                  item is unused with original tags, packaging, and this invoice
                  intact.
                </li>
                <li>
                  <strong className="text-slate-800">
                    Online Payment Refund Timeline:
                  </strong>{' '}
                  Approved refunds for online payments (Razorpay / UPI / Card)
                  are credited within 5–7 working days to the original payment
                  method.
                </li>
                {hasGstin ? (
                  <li>
                    All prices are inclusive of applicable GST under Store GSTIN{' '}
                    <span className="font-mono font-bold text-slate-800">
                      {storeGstin}
                    </span>
                    .
                  </li>
                ) : (
                  <li>
                    This is a Retail Invoice / Bill of Supply; no separate GST
                    or extra tax is charged.
                  </li>
                )}
              </ul>
            </div>

            {/* Authorized Signatory Block */}
            <div className="pt-3 border-t border-dashed border-slate-300 flex flex-wrap items-end justify-between gap-4">
              <div className="text-[10.5px] text-slate-500 max-w-xs leading-snug">
                Thank you for shopping with{' '}
                <strong className="text-slate-800">{shopName}</strong>. For
                support, call{' '}
                <strong className="text-slate-700">{supportPhone}</strong> or
                email <strong className="text-slate-700">{ownerEmail}</strong>.
              </div>
              <div className="text-right ml-auto">
                <p className="text-xs font-extrabold text-slate-900">
                  For {shopName}
                </p>
                <div className="mt-5 pt-1 border-t border-slate-400 text-[10px] font-bold text-slate-600 uppercase tracking-wider">
                  Authorized Signatory
                </div>
              </div>
            </div>

            <p className="pt-2.5 border-t border-slate-200 text-center text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wide text-slate-600">
              Computer Generated Official Invoice — Valid Without Physical
              Signature
            </p>
          </div>
        </div>

        {/* Bottom Action Buttons (Hidden During Print / PDF Export) */}
        <div className="print-hide space-y-2.5">
          {isCancelled ? (
            <>
              <a
                href={ownerWhatsappReceiptHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] h-12 px-3 rounded-xl bg-[#16A34A] active:bg-[#15803D] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Send Cancellation Receipt on WhatsApp
                </span>
              </a>
              <button
                type="button"
                onClick={() => window.print()}
                className="w-full min-h-[48px] h-12 rounded-xl bg-red-600 active:bg-red-700 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>Print / Save Cancellation Invoice</span>
              </button>
              <button
                type="button"
                onClick={onBackToOrders || onClose}
                className="w-full min-h-[48px] h-12 rounded-xl bg-slate-900 active:bg-slate-800 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                <ArrowLeft className="w-4 h-4 shrink-0" />
                <span>Back to My Orders</span>
              </button>
            </>
          ) : (
            <>
              <a
                href={ownerWhatsappReceiptHref}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full min-h-[48px] h-12 px-3 rounded-xl bg-[#16A34A] active:bg-[#15803D] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  Send Order Receipt on WhatsApp
                </span>
              </a>

              <button
                type="button"
                onClick={() => window.print()}
                className="w-full min-h-[48px] h-12 rounded-xl bg-[#F43397] active:bg-[#D91B7E] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
              >
                <Printer className="w-4 h-4 shrink-0" />
                <span>Print / Save PDF Invoice</span>
              </button>

              {onTrackLiveOrder && context === 'checkout' && (
                <button
                  type="button"
                  onClick={() => onTrackLiveOrder(order.orderId)}
                  className="w-full min-h-[48px] h-12 rounded-xl bg-[#FB641B] active:bg-[#EA580C] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer touch-manipulation"
                >
                  <Navigation className="w-4 h-4 text-[#FFE500] shrink-0" />
                  <span>Track Live Order</span>
                </button>
              )}

              <button
                type="button"
                onClick={
                  context === 'history' && onBackToOrders
                    ? onBackToOrders
                    : onClose
                }
                className="w-full min-h-[48px] h-12 rounded-xl bg-slate-900 active:bg-slate-800 text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
              >
                <ShoppingBag className="w-4 h-4 text-[#FFE500] shrink-0" />
                <span>
                  {context === 'history'
                    ? 'Back to My Orders'
                    : context === 'admin'
                      ? 'Back to Admin Panel'
                      : 'Continue Shopping'}
                </span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
