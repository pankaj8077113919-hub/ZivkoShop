export type CategoryId = string;

export type ProductCategory = string;

export type SortOption =
  | 'popular'
  | 'bestsellers'
  | 'newest'
  | 'price-asc'
  | 'price-desc'
  | 'rating'
  | 'discount';

export type ArtworkKind =
  | 'puffer'
  | 'kurti'
  | 'sneakers'
  | 'shirt'
  | 'bedding'
  | 'kids-hoodie'
  | 'cardigan'
  | 'kids-shoes'
  | 'loafers'
  | 'blanket'
  | 'kids-kurta'
  | 'lamp';

export type PhotoAngleLabel =
  | 'Front'
  | 'Back'
  | 'Side'
  | 'Zoom'
  | 'Zoom Stitching'
  | 'Size Chart'
  | 'Extra'
  | `Photo ${number}`
  | (string & {});

export interface ProductAnglePhoto {
  id: string;
  label: PhotoAngleLabel;
  url: string;
}

export interface ProductVideoPart {
  id: string;
  partIndex: number; // 1-based display index (Part 1, Part 2...)
  title: string;
  url: string; // Resumable/chunked storage URL only — never base64
  storageProvider?: 'firebase_storage' | 'server_stream' | 'external_url';
  posterUrl?: string; // Lightweight JPEG poster thumbnail only
  durationSec?: number;
  sizeBytes?: number;
  mimeType?: string;
  colorVariantId?: string;
  colorVariantName?: string;
  status?: 'ready';
  uploadedAt?: number;
}

export interface ProductColorOption {
  id?: string;
  name: string;
  hex: string;
  inStock?: boolean;
  image?: string;
  photos?: ProductAnglePhoto[];
  /** Optional sequential video parts scoped strictly to this color variant */
  videoParts?: ProductVideoPart[];
  sizeStock?: Record<string, number>;
  /** Optional per-size selling price (₹) for this color variant */
  sizePrice?: Record<string, number>;
  /** Optional per-size MRP (₹) for this color variant */
  sizeMrp?: Record<string, number>;
  /** Optional color-level selling price (₹) override */
  price?: number;
  /** Optional color-level MRP (₹) override */
  mrp?: number;
}

export interface ProductSpecifications {
  fabric?: string;
  fit?: string;
  washCare?: string;
  brandName?: string;
}

export type ReplacementOverride = 'default' | 'enabled' | 'disabled';

export interface Product {
  id: string;
  title: string;
  brand: string;
  primaryCategory: ProductCategory;
  subCategory?: string;
  categories: ProductCategory[];
  price: number;
  mrp: number;
  discountPercent: number;
  rating: number;
  reviewCount: number;
  image?: string;
  images?: string[];
  videoUrl?: string;
  /** Sequential 15-20 min product video parts (URLs & lightweight metadata only) */
  videoParts?: ProductVideoPart[];
  artwork: ArtworkKind;
  accentColor: string;
  sizes: string[];
  colors: ProductColorOption[];
  specifications?: ProductSpecifications;
  description: string;
  highlights: string[];
  deliveryDays: string;
  inStock: boolean;
  featuredLabel?: string;
  isBestseller?: boolean;
  isHotDeal?: boolean;
  pairedProductIds?: string[];
  createdAt?: number;
  replacementOverride?: ReplacementOverride;
  replacementDaysOverride?: number;
  replacementBadgeLabel?: string;
  /** Multi-Vendor / Dukaandar attribution & Owner approval workflow */
  sellerId?: string;
  sellerShopName?: string;
  sellerShopAddress?: string;
  sellerOwnerName?: string;
  sellerMobile?: string;
  sellerCommissionPercent?: number;
  /** Seller products stay hidden from Customer Store until Owner sets 'approved' */
  sellerApprovalStatus?: 'pending' | 'approved' | 'rejected';
  sellerRejectionReason?: string;
  sellerSubmittedAt?: string;
  /** Owner can hide a product from the customer storefront without deleting it */
  isHiddenFromStore?: boolean;
  /** Optional external affiliate/partner product link (keeps local checkout intact) */
  affiliateUrl?: string;
  affiliateLabel?: string;
}

export interface ResolvedVariantPricing {
  price: number;
  mrp: number;
  discountPercent: number;
  savings: number;
}

/**
 * Single source of truth for resolving dynamic Color + Size pricing across
 * Product Details, Cart, Checkout, Printable Bill, and Owner Alerts.
 */
export function resolveVariantPricing(
  product: Pick<Product, 'price' | 'mrp' | 'colors'>,
  colorName?: string,
  size?: string
): ResolvedVariantPricing {
  const colorObj =
    colorName && Array.isArray(product.colors)
      ? product.colors.find(
          (c) => c.name.trim().toLowerCase() === colorName.trim().toLowerCase()
        )
      : undefined;

  const sizePriceVal =
    size && colorObj?.sizePrice && typeof colorObj.sizePrice[size] === 'number'
      ? colorObj.sizePrice[size]
      : undefined;

  const sizeMrpVal =
    size && colorObj?.sizeMrp && typeof colorObj.sizeMrp[size] === 'number'
      ? colorObj.sizeMrp[size]
      : undefined;

  const resolvedPrice =
    typeof sizePriceVal === 'number' && sizePriceVal > 0
      ? Math.round(sizePriceVal)
      : typeof colorObj?.price === 'number' && colorObj.price > 0
        ? Math.round(colorObj.price)
        : Math.max(0, Math.round(product.price || 0));

  const rawMrp =
    typeof sizeMrpVal === 'number' && sizeMrpVal > 0
      ? Math.round(sizeMrpVal)
      : typeof colorObj?.mrp === 'number' && colorObj.mrp > 0
        ? Math.round(colorObj.mrp)
        : Math.max(0, Math.round(product.mrp || 0));

  const resolvedMrp = Math.max(resolvedPrice, rawMrp);
  const savings = Math.max(0, resolvedMrp - resolvedPrice);
  const discountPercent =
    resolvedMrp > resolvedPrice && resolvedMrp > 0
      ? Math.round((savings / resolvedMrp) * 100)
      : 0;

  return {
    price: resolvedPrice,
    mrp: resolvedMrp,
    discountPercent,
    savings,
  };
}

export interface ProductRatingSummary {
  sum: number;
  count: number;
  userRating?: number;
  starCounts?: Record<'1' | '2' | '3' | '4' | '5', number>;
}

export interface CartItem {
  key: string;
  product: Product;
  quantity: number;
  selectedSize: string;
  selectedColor: string;
}

export type PaymentMethod = 'COD' | 'UPI';

export type OrderStatus =
  | 'Order Placed'
  | 'Packed'
  | 'Shipped'
  | 'Out for Delivery'
  | 'Delivered'
  | 'Cancelled'
  | 'Refund Initiated'
  | 'Replacement Ordered';

export interface OrderItem {
  id: string;
  productId: string;
  title: string;
  brand: string;
  image?: string;
  selectedSize: string;
  selectedColor: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  replacementPolicyLabel?: string;
  replacementEligible?: boolean;
  replacementDays?: number;
  /** Multi-Vendor / Dukaandar item attribution for Pickup & Commission Ledger */
  sellerId?: string;
  sellerShopName?: string;
  sellerShopAddress?: string;
  sellerCommissionPercent?: number;
}

export interface RiderLiveTracking {
  lat: number;
  lng: number;
  speedKmh?: number;
  accuracy?: number;
  heading?: number;
  isTracking: boolean;
  updatedAtTimestamp: number;
  updatedAtLabel: string;
}

export interface StoreOrder {
  orderId: string;
  createdAt: string;
  createdTimestamp: number;
  customerName: string;
  customerMobile: string;
  address: string;
  landmark?: string;
  cityState: string;
  pincode: string;
  paymentMethod: PaymentMethod;
  paymentSubMethod?: 'UPI' | 'Card' | 'Net Banking' | 'COD' | 'Wallet';
  paymentStatus?: 'Paid' | 'Pending' | 'COD';
  razorpayPaymentId?: string;
  razorpayOrderId?: string;
  utrNumber: string;
  paymentProofUrl?: string;
  items: OrderItem[];
  totalMrp?: number;
  totalSavings?: number;
  subtotal: number;
  couponCode: string;
  couponDiscount: number;
  deliveryCharge: number;
  codFee?: number;
  walletUsedAmount?: number;
  grandTotal: number;
  status: OrderStatus;
  updatedAt: string;
  whatsappMessage: string;
  cancellationReason?: string;
  cancelledBy?: 'customer' | 'admin';
  cancelledAt?: string;
  policySnapshot?: string;
  replacementEligible?: boolean;
  replacementDays?: number;
  trackingLocationNote?: string;
  stageTimestamps?: Partial<Record<OrderStatus, string>>;
  deliveryTargetTimestamp?: number;
  deliveryDurationLabel?: string;
  riderLiveTracking?: RiderLiveTracking;
  customerLat?: number;
  customerLng?: number;
  orderLocationLabel?: string;
  deliveredAt?: number;
  cancelledTimestamp?: number;
  archived?: boolean;
  archivedAt?: number;
  /** Rider-screen-only archive flag (Admin, COD/UPI settlement, and audit logs remain 100% intact) */
  riderArchived?: boolean;
  riderArchivedAt?: number;
  riderArchivedReason?: string;
  riderArchivedBy?: string;
  /** Zero-cost 4-digit numeric Delivery OTP shown to customer & owner, verified by Delivery Boy */
  deliveryOtp?: string;
  deliveryOtpVerified?: boolean;
  deliveryOtpVerifiedAt?: string;
  /** Rider step-by-step doorstep arrival & payment collection tracking */
  reachedCustomerAt?: string;
  deliveryPaymentCollectionMode?: 'COD Cash' | 'UPI / QR' | 'Prepaid';
  /** Delivery Boy attempt-failed log */
  deliveryAttemptFailedCount?: number;
  lastDeliveryAttemptReason?: string;
  lastDeliveryAttemptAt?: string;
  lastDeliveryAttemptPhotoUrl?: string;
  /** Today's COD Cash settlement status in Owner Admin Panel */
  codCashSettled?: boolean;
  codCashSettledAt?: string;
  /** Individual Rider attribution for delivery & COD cash accountability */
  assignedRiderId?: string;
  assignedRiderName?: string;
  assignedDeliveryBoyId?: string;
  assignedDeliveryBoyName?: string;
  deliveryStatus?: DeliveryAssignmentStatus;
  deliveryConfirmedAt?: string;
  deliveryTransferNote?: string;
  deliveredByRiderId?: string;
  deliveredByRiderName?: string;
  deliveredByRiderMobile?: string;
  codCollectedByRiderId?: string;
  codCollectedByRiderName?: string;
  /** Fraud-proof 3-Day Return, Exchange & Reverse Pickup workflow */
  returnRequest?: OrderReturnRequest;
  /** Live Exchange / Inspection request sent by Admin or Seller to Customer */
  liveInspectionInvite?: LiveInspectionInvite;
  /** Per-seller pickup readiness keyed by sellerId (visible to Owner & Delivery Boy) */
  sellerPickupReady?: Record<
    string,
    {
      accepted?: boolean;
      acceptedAt?: string;
      ready: boolean;
      readyAt: string;
      shopName: string;
      shopAddress?: string;
      sellerMobile?: string;
    }
  >;
  /** AI Master Engine packing SLA deadline (ms), auto-assignment timestamp, and crisis reassignment count */
  packingSlaDeadline?: number;
  autoAssignedAt?: string;
  reassignedCount?: number;
  aiDuplicateFlagged?: boolean;
}

export type DeliveryAssignmentStatus =
  | 'Assigned'
  | 'Confirmed'
  | 'Picked Up'
  | 'Delivered'
  | 'Transfer Requested';

export type ReturnRequestType = 'exchange' | 'refund';

export type RefundDestination = 'bank_upi' | 'wallet';

export type RefundProcessStatus =
  | 'pending'
  | 'approved'
  | 'processing'
  | 'completed';

export type ReturnPickupStatus =
  | 'Return Requested'
  | 'Pickup Scheduled'
  | 'Picked Up'
  | 'Completed'
  | 'Rejected';

export type LiveInspectionConditionStatus =
  | 'torn_damaged'
  | 'wrong_item'
  | 'no_defect_found'
  | 'tag_missing'
  | 'needs_clarification';

export interface LiveInspectionChatMessage {
  role: 'ai' | 'customer';
  text: string;
  timestamp: string;
}

export interface LiveReturnInspectionReport {
  mode: 'live_camera_only';
  /** Step 1: Full Item live camera capture */
  fullItemPhotoUrl: string;
  /** Step 2: Close-up damaged/torn/wrong part live capture */
  defectCloseUpPhotoUrl: string;
  /** Step 3: Original tag / packaging live capture */
  tagPackagingPhotoUrl: string;
  /** Step 2: 10–15s live video capture (data URL or Firebase Storage URL) */
  liveVideoDataUrl?: string;
  videoDurationSec?: number;
  conditionStatus: LiveInspectionConditionStatus;
  conditionLabelHindi: string;
  aiRecommendation: 'approve' | 'reject' | 'manual_review';
  /** Thorough Gemini Vision breakdown fields */
  detectedCategoryHindi?: string;
  productMatchStatus?: 'matched' | 'mismatched';
  hasDefectOrDamage?: boolean;
  defectDetailsHindi?: string;
  aiVerdictOption?: 'Return Approve' | 'Size-Color Exchange' | 'Exchange Only' | 'Reject';
  verdictHeadlineHindi?: string;
  visibleItemObservedHindi?: string;
  reasonAlignmentHindi?: string;
  orderedProductImageUrl?: string;
  orderedItemSummaryHindi?: string;
  isWrongItemConfirmed?: boolean;
  requiresPhysicalPickupCheck?: boolean;
  selectedNewSize?: string;
  selectedNewColor?: string;
  confidenceScore: number;
  tagAndPackagingVisible: boolean;
  damageObservedHindi: string;
  adminSummaryHindi: string;
  chatLog: LiveInspectionChatMessage[];
  inspectedAt: string;
  triggeredBy?: 'customer' | 'admin_invite' | 'seller_invite';
}

export interface LiveInspectionInvite {
  requestedBy: 'admin' | 'seller';
  requestedByName: string;
  reasonNote?: string;
  requestedAt: string;
  requestedTimestamp: number;
  status: 'pending' | 'completed';
  completedAt?: string;
}

export interface OrderReturnRequest {
  requestType: ReturnRequestType;
  reason: string;
  subReason?: string;
  preferredSize?: string;
  note?: string;
  /** Mandatory live photo proof of full item (Step 1) */
  photoDataUrl: string;
  /** Rich multi-step live camera/video + Gemini AI Inspector report */
  liveInspection?: LiveReturnInspectionReport;
  status: ReturnPickupStatus;
  /** Customer's preferred refund mode & optional UPI/Bank detail + 4-stage refund tracker */
  refundDestination?: RefundDestination;
  refundUpiOrBankDetails?: string;
  refundStatus?: RefundProcessStatus;
  refundPaidAt?: string;
  walletCreditedAt?: string;
  walletCreditAmount?: number;
  /** Unique 4-digit Pickup OTP shown to customer (after approval) & owner, hidden from Delivery Boy */
  pickupOtp: string;
  pickupOtpVerified?: boolean;
  pickupOtpVerifiedAt?: string;
  requestedAt: string;
  requestedTimestamp: number;
  approvedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
  pickedUpAt?: string;
  pickedUpTimestamp?: number;
  pickedUpByRiderId?: string;
  pickedUpByRiderName?: string;
  pickedUpByRiderMobile?: string;
  assignedDeliveryBoyId?: string;
  assignedDeliveryBoyName?: string;
  deliveryStatus?: DeliveryAssignmentStatus;
  deliveryConfirmedAt?: string;
  deliveryTransferNote?: string;
  completedAt?: string;
  completedTimestamp?: number;
  restocked?: boolean;
  restockedAt?: string;
  /** Return stock routing decided by Admin on completion */
  stockRouting?: 'restock' | 'damaged_scrap';
  /** Reverse shipping / handling deduction applied on seller settlement */
  reverseShippingFee?: number;
  /** Optional guidance note from Admin visible inside Seller Panel */
  adminSellerNote?: string;
  /** Dual-Rider Audit: Original delivering rider (Rider A) preserved even if pickup transfers */
  deliveryRiderId?: string;
  deliveryRiderName?: string;
  /** Dual-Rider Audit: Assigned return pickup rider (Rider B) */
  pickupRiderId?: string;
  pickupRiderName?: string;
  /** Return drop destination (seller shop or ZivkoShop hub) */
  dropDestination?: string;
  /** Explicit cash/refund instruction shown on rider pickup card */
  cashInstruction?: string;
  /** True ONLY for Damaged/Torn/Wrong Item claims; normal size/preference returns stay false */
  defectClaimLogged?: boolean;
  /** Immutable audit trail of return-pickup transfers (Rider A -> Rider B) */
  transferHistory?: Array<{
    fromRiderId?: string;
    fromRiderName?: string;
    toRiderId: string;
    toRiderName: string;
    reason: string;
    at: string;
  }>;
}

export interface CommissionConfig {
  globalPercent: number;
  categoryPercents: Record<string, number>;
  sellerOverrides: Record<string, number>;
  reverseShippingFee: number;
}

export interface DamagedScrapEntry {
  id: string;
  orderId: string;
  productId: string;
  title: string;
  sellerId?: string;
  qty: number;
  reason: string;
  note?: string;
  routedAt: string;
}

export const DAY_MS = 24 * 60 * 60 * 1000;
export const THREE_DAYS_MS = 3 * DAY_MS;
export const SEVEN_DAYS_MS = 7 * DAY_MS;

export function getReturnWindowStatus(
  order: Pick<StoreOrder, 'status' | 'deliveredAt' | 'createdTimestamp'>,
  now: number = Date.now()
): {
  isDelivered: boolean;
  withinWindow: boolean;
  expired: boolean;
  hoursRemaining: number;
} {
  if (order.status !== 'Delivered') {
    return {
      isDelivered: false,
      withinWindow: false,
      expired: false,
      hoursRemaining: 0,
    };
  }
  const deliveredTs = order.deliveredAt || order.createdTimestamp || 0;
  if (!deliveredTs) {
    return {
      isDelivered: true,
      withinWindow: true,
      expired: false,
      hoursRemaining: 72,
    };
  }
  const elapsedMs = Math.max(0, now - deliveredTs);
  const remainingMs = THREE_DAYS_MS - elapsedMs;
  if (remainingMs <= 0) {
    return {
      isDelivered: true,
      withinWindow: false,
      expired: true,
      hoursRemaining: 0,
    };
  }
  return {
    isDelivered: true,
    withinWindow: true,
    expired: false,
    hoursRemaining: Math.max(1, Math.ceil(remainingMs / (60 * 60 * 1000))),
  };
}

export function isDeliveredOrderExpired7Days(
  order: Pick<StoreOrder, 'status' | 'deliveredAt' | 'createdTimestamp'>,
  now: number = Date.now()
): boolean {
  if (order.status !== 'Delivered') return false;
  const deliveredTs = order.deliveredAt || order.createdTimestamp || 0;
  if (!deliveredTs) return false;
  return now - deliveredTs >= SEVEN_DAYS_MS;
}

export function isOrderAutoArchiveEligible(
  order: Pick<
    StoreOrder,
    'status' | 'deliveredAt' | 'cancelledTimestamp' | 'createdTimestamp' | 'archived'
  >,
  archiveDays: number = 7,
  now: number = Date.now()
): boolean {
  if (order.archived) return true;
  if (order.status !== 'Delivered' && order.status !== 'Cancelled') {
    return false;
  }
  const refTs =
    order.status === 'Delivered'
      ? order.deliveredAt || order.createdTimestamp || 0
      : order.cancelledTimestamp || order.createdTimestamp || 0;
  if (!refTs) return false;
  const cleanDays = Math.max(1, archiveDays || 7);
  return now - refTs >= cleanDays * DAY_MS;
}

export type ReplacementRequestStatus = 'Pending' | 'Approved' | 'Rejected';

export interface ReplacementRequest {
  id: string;
  orderId: string;
  customerName: string;
  customerMobile: string;
  itemTitle: string;
  requestedReason: string;
  requestedSize?: string;
  status: ReplacementRequestStatus;
  createdAt: string;
  createdTimestamp: number;
  adminNote?: string;
}

export type ComplaintStatus = 'Open' | 'Resolved' | 'Auto-Resolved by AI';

export interface StoreComplaint {
  complaintId: string;
  customerName: string;
  customerMobile: string;
  customerEmail?: string;
  orderId?: string;
  issue: string;
  channel: 'ai-chat' | 'ai-voice' | 'customer';
  status: ComplaintStatus;
  adminNote?: string;
  aiReply?: string;
  autoResolvedAt?: string;
  createdAt: string;
  createdTimestamp: number;
  resolvedAt?: string;
}

export interface ProductReview {
  id: string;
  productId: string;
  productTitle: string;
  customerName: string;
  rating: number;
  comment: string;
  photoUrl?: string;
  approved: boolean;
  adminReply?: string;
  createdAt: string;
  createdTimestamp: number;
}

export interface ProductQuestion {
  id: string;
  productId: string;
  productTitle: string;
  customerName: string;
  question: string;
  answer?: string;
  visible: boolean;
  createdAt: string;
  createdTimestamp: number;
}

export interface ServiceablePincode {
  pincode: string;
  city: string;
  deliveryDays: string;
  codAvailable?: boolean;
}

export interface SavedAddress {
  id: string;
  label: string;
  customerName: string;
  customerMobile: string;
  address: string;
  landmark: string;
  pincode: string;
  cityState: string;
}

export interface HeroBanner {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  ctaLabel: string;
  targetCategory: CategoryId;
  linkedProductId?: string;
  image?: string;
  theme: 'espresso' | 'walnut' | 'gold-dark';
  active?: boolean;
  createdAt?: number;
}

export interface VideoAd {
  id: string;
  title: string;
  caption: string;
  badge?: string;
  /** Direct video URL (mp4/webm/mov), data URL, IndexedDB ref ('idb://...'), or built-in animated reel ('reel://...') */
  videoUrl: string;
  posterImage?: string;
  linkedProductId?: string;
  linkedProductIds?: string[];
  targetCategory?: CategoryId;
  active: boolean;
  createdAt?: number;
}

export interface CategoryConfig {
  id: string;
  label: string;
  visible: boolean;
  subCategories: string[];
}

export interface CouponCodeDef {
  id?: string;
  code: string;
  label: string;
  type: 'percent' | 'flat';
  value: number;
  minOrder: number;
  maxDiscount?: number;
  enabled?: boolean;
}

export type StoreThemeMode = 'wood' | 'white' | 'dark';

export type ScreenThemePalette =
  | 'deep-pink'
  | 'royal-berry'
  | 'midnight-dark'
  | 'wood-luxury';

export interface SizeChartRow {
  size: string;
  chestIn: string;
  lengthIn: string;
  waistIn: string;
}

export interface FilterConfig {
  showColorFilter: boolean;
  showSizeFilter: boolean;
  showPriceFilter: boolean;
  showDiscountFilter: boolean;
  showRatingFilter?: boolean;
  maxPriceCap: number;
  discountSteps: number[];
}

export interface DealOfTheDayConfig {
  enabled: boolean;
  title: string;
  endTimeIso: string;
  productIds: string[];
}

export interface FeatureFlags {
  heroSlider: boolean;
  productVideoPlayer: boolean;
  specificationsTable: boolean;
  colorWiseGallery: boolean;
  couponsEnabled: boolean;
  lowStockWarning: boolean;
  searchAnalytics: boolean;
  festivalBanner: boolean;
  smartSearchSuggestions: boolean;
  voiceSearch: boolean;
  multiFilterSystem: boolean;
  recentlyViewed: boolean;
  similarProducts: boolean;
  frequentlyBoughtTogether: boolean;
  wishlistEnabled: boolean;
  dealOfTheDay: boolean;
  productBadges: boolean;
  sizeGuidePopup: boolean;
  whatsappShareCard: boolean;
  pincodeChecker: boolean;
  directUpiApps: boolean;
  paymentProofUpload: boolean;
  orderCancellation: boolean;
  replacementRequests: boolean;
  photoReviews: boolean;
  customerQA: boolean;
  customerHelpButtons: boolean;
  pwaInstallPrompt: boolean;
  invoiceDownload: boolean;
}

export type RiderDutyStatus = 'online' | 'offline' | 'blocked';

export interface RiderDispatchProfile {
  dutyStatus: RiderDutyStatus;
  allowNewOrders: boolean;
  zones: string[];
  maxActiveLoad: number;
  maxCashLimit: number;
  maxReturnLimit: number;
}

export interface StoreSettings {
  shopName: string;
  shopLogoUrl: string;
  themeMode: StoreThemeMode;
  festivalBannerText: string;
  offerTicker: string;
  showOfferTicker: boolean;
  codEnabled: boolean;
  codMinOrder: number;
  codFee: number;
  upiEnabled: boolean;
  freeDeliveryThreshold: number;
  deliveryFee: number;
  /** 1-tap owner override to make delivery FREE (₹0) across the entire store */
  allDeliveryFree?: boolean;
  whatsappNumber: string;
  supportPhone: string;
  /** Master Primary Owner Call Number (default 8077113919) */
  ownerCallNumber?: string;
  /** Optional Delivery Boy / Delivery Support Phone Number */
  deliverySupportNumber?: string;
  ownerEmail?: string;
  /** Require 4-digit customer Delivery OTP in Delivery Boy Panel before marking Delivered (default ON) */
  requireDeliveryOtp?: boolean;
  telegramBotToken?: string;
  telegramChatId?: string;
  emailjsServiceId?: string;
  emailjsTemplateId?: string;
  emailjsPublicKey?: string;
  autoTriggerAdminWhatsapp?: boolean;
  shopAddress: string;
  /** Optional 15-character Indian GSTIN; when empty bills print as Retail Invoice / Bill of Supply, when entered as Tax Invoice */
  gstin?: string;
  invoiceGstNote: string;
  orderIdPrefix: string;
  upiId: string;
  returnPolicy: string;
  replacementEnabled: boolean;
  replacementDays: number;
  noReplacementLabel: string;
  replacementLabelTemplate: string;
  cancellationReasons: string[];
  lowStockThreshold: number;
  defaultSort: SortOption;
  categories: CategoryConfig[];
  coupons: CouponCodeDef[];
  featureFlags: FeatureFlags;
  filterConfig: FilterConfig;
  dealOfTheDay: DealOfTheDayConfig;
  sizeGuideRows: SizeChartRow[];
  sizeGuideNote: string;
  whatsappShareTemplate: string;
  serviceablePincodes: ServiceablePincode[];
  restrictToServiceablePincodes: boolean;
  /** 'local' = Local Pincodes Only (Kasganj 207123 default), 'all-india' = All India Delivery */
  deliveryMode?: 'local' | 'all-india';
  /** Comma-separated allowed pincodes (e.g. "207123" or "207123, 207403") */
  allowedPincodesText?: string;
  supportHours?: string;
  returnPolicyDetails?: string;
  shippingPolicyDetails?: string;
  autoArchiveDays?: 3 | 7 | 15;
  deliveryPin?: string;
  /** Incremented on PIN rotation so open Delivery Boy phones lock immediately */
  deliveryPinVersion?: number;
  deliveryPinUpdatedAt?: string;
  /** Non-secret live rider status/version list for instant per-rider revocation in DeliveryBoyApp */
  deliveryRidersSync?: Array<{
    id: string;
    name: string;
    mobileMasked?: string;
    active: boolean;
    pinVersion: number;
    pinLength: number;
  }>;
  /** Non-secret live seller status/version list for instant per-seller revocation in SellerApp */
  sellersSync?: Array<{
    id: string;
    shopName: string;
    ownerName: string;
    shopAddress: string;
    commissionPercent: number;
    active: boolean;
    pinVersion: number;
    pinLength: number;
    gstNumber?: string;
    bankAccountHolder?: string;
    bankAccountNumber?: string;
    bankIfsc?: string;
    bankName?: string;
    sellerUpiId?: string;
  }>;
  /** Admin payment settlement records per sellerId */
  sellerSettlements?: Record<
    string,
    {
      settledAt: string;
      settledTimestamp: number;
      settledAmount: number;
      note?: string;
    }
  >;
  /** Individually blocked Customer 10-digit mobile numbers managed manually by Owner */
  blockedCustomerMobiles?: string[];
  /** AI Alert-Only security flags across Customer, Seller, and Delivery Boy roles (never auto-blocks) */
  aiSecurityFlags?: AiSecurityFlag[];
  /** AI Auto-Pilot Store Manager Mode (ON = auto-publish & auto-generate banners/video reels) */
  aiAutopilotEnabled?: boolean;
  aiAutoGenerateBannerOnAdd?: boolean;
  aiAutoGenerateVideoOnAdd?: boolean;
  aiAutopilotLastRunAt?: string;
  /** Screen background theme controlled manually in Admin (defaults to 'deep-pink' #D81B60) */
  screenThemePalette?: ScreenThemePalette;
  /** Custom shop photo/banner uploaded by each Seller from Gallery, 3D/poster, or Camera */
  sellerShopPhotos?: Record<string, string>;
  /** Global, per-category, and per-seller commission configuration persisted in Firestore */
  commissionConfig?: CommissionConfig;
  /** Damaged / scrap return inventory ledger (excluded from sellable stock) */
  damagedScrapLedger?: DamagedScrapEntry[];
  /** Per-rider dispatch routing profile (duty status, zones/pincodes, load/cash/return limits) */
  riderDispatchProfiles?: Record<string, RiderDispatchProfile>;
  /** Permanent end-of-day settlement batches logged when a rider closes a shift */
  dailySettlementBatches?: DailySettlementBatch[];
  /** Audit log for Admin inspecting or updating any Seller shop panel */
  adminSellerAuditLogs?: Array<{
    id: string;
    sellerId: string;
    shopName: string;
    action: string;
    details?: string;
    at: string;
  }>;
}

export interface DailySettlementBatch {
  id: string;
  dateLabel: string;
  dateIso: string;
  riderId: string;
  riderName: string;
  deliveredCount: number;
  codCash: number;
  upiQr: number;
  returnsCount: number;
  orderIds: string[];
  approvedAt: string;
  closedAtMs: number;
  settledBy: string;
  alertSent?: boolean;
}

export type SecurityFlagRole = 'customer' | 'seller' | 'delivery';

export interface AiSecurityFlag {
  id: string;
  role: SecurityFlagRole;
  userId?: string;
  name: string;
  mobile: string;
  reason: string;
  details?: string;
  severity?: 'warning' | 'high';
  timestampLabel: string;
  timestampMs: number;
  resolved?: boolean;
}

export interface SearchAnalyticsEntry {
  term: string;
  count: number;
  lastSearchedAt: number;
}

export interface AbandonedCartItem {
  productId: string;
  title: string;
  image?: string;
  selectedColor: string;
  selectedSize: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface AbandonedCartRecord {
  id: string;
  customerName: string;
  customerMobile: string;
  items: AbandonedCartItem[];
  cartTotal: number;
  updatedAt: string;
  updatedTimestamp: number;
  status: 'Pending' | 'Recovered';
  lastRemindedAt?: string;
}

export type AdminAlertEventType =
  | 'new_order'
  | 'cancelled'
  | 'refund'
  | 'replacement'
  | 'customer_chat';

export type AdminAiDecisionLabel =
  | 'Approved — Refund'
  | 'Approved — Replacement'
  | 'Rejected';

export interface AdminAlertEvent {
  id: string;
  eventType: AdminAlertEventType;
  ticketOrOrderId: string;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  productDetails: string;
  amount: number;
  paymentMode?: string;
  reason?: string;
  photoUrl?: string;
  aiDecision?: AdminAiDecisionLabel;
  aiDecisionReason?: string;
  aiApproved?: boolean;
  source: 'checkout' | 'order-tracking' | 'customer-care' | 'admin';
  read: boolean;
  createdAt: string;
  createdTimestamp: number;
  telegramSent?: boolean;
  emailSent?: boolean;
  archived?: boolean;
}

export type SellerKycStatus =
  | 'pending_kyc'
  | 'pending_review'
  | 'approved'
  | 'active'
  | 'rejected_kyc';

export interface SellerKycApplication {
  id: string;
  ownerName: string;
  mobile: string;
  shopName: string;
  shopCategory?: string;
  shopAddress: string;
  city: string;
  pincode: string;
  gpsLat: number;
  gpsLng: number;
  gpsAccuracy?: number;
  liveSelfieUrl: string;
  liveShopPhotoUrl: string;
  status: SellerKycStatus;
  aiVerified?: boolean;
  aiConfidenceScore?: number;
  aiSelfieScore?: number;
  aiShopScore?: number;
  aiDecision?: 'auto_approved' | 'pending_review';
  aiSummary?: string;
  aiFlags?: string[];
  rejectionReason?: string;
  commissionPercent?: number;
  gstNumber?: string;
  bankAccountHolder?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  bankName?: string;
  sellerUpiId?: string;
  panNumber?: string;
  payoutHold?: boolean;
  submittedAt: string;
  submittedTimestamp: number;
  reviewedAt?: string;
}

export interface DeliveryPartnerKycApplication {
  id: string;
  fullName: string;
  mobile: string;
  vehicleType: string;
  homeAddress: string;
  city: string;
  pincode: string;
  gpsLat: number;
  gpsLng: number;
  gpsAccuracy?: number;
  liveSelfieUrl: string;
  liveVehiclePhotoUrl: string;
  status: SellerKycStatus;
  aiVerified?: boolean;
  aiConfidenceScore?: number;
  aiSelfieScore?: number;
  aiVehicleScore?: number;
  aiDecision?: 'auto_approved' | 'pending_review';
  aiSummary?: string;
  aiFlags?: string[];
  rejectionReason?: string;
  submittedAt: string;
  submittedTimestamp: number;
  reviewedAt?: string;
}

export type MasterOperatingLogKind =
  | 'order_orchestrated'
  | 'rider_assigned'
  | 'crisis_reassigned'
  | 'seller_nudged'
  | 'inbox_resolved'
  | 'watchdog_healed'
  | 'fraud_shield'
  | 'spam_cleaned';

export interface MasterOperatingLogEntry {
  id: string;
  kind: MasterOperatingLogKind;
  titleHindi: string;
  detailHindi: string;
  refId?: string;
  timestampMs: number;
  timestampLabel: string;
  severity?: 'info' | 'success' | 'warning' | 'emergency';
}

export type MasterInboxCategory =
  | 'customer_complaint'
  | 'seller_delay'
  | 'rider_issue'
  | 'return_inspection'
  | 'fraud_shield';

export interface MasterInboxItem {
  id: string;
  category: MasterInboxCategory;
  refId: string;
  title: string;
  detail: string;
  customerName: string;
  amount: number;
  createdAtLabel: string;
  createdTimestamp: number;
  escalated: boolean;
  priority: 'normal' | 'high' | 'emergency';
  aiResolved?: boolean;
  aiResolutionHindi?: string;
  aiActionTakenHindi?: string;
  escalationReasonHindi?: string;
}

export interface MasterAccountingLedger {
  todayOrdersCount: number;
  todayGrossRevenue: number;
  todaySellerPayoutShare: number;
  todayRiderEarnings: number;
  todayPlatformCommissionNet: number;
  todayRefundsAmount: number;
  todayPendingCodCash: number;
  allTimeGrossRevenue: number;
  allTimeSellerPayoutShare: number;
  allTimeRiderEarnings: number;
  allTimePlatformNetProfit: number;
  allTimeRefundsAmount: number;
  deliveredOrdersCount: number;
  activeInFlightOrdersCount: number;
}

export type WalletTransactionType = 'credit' | 'debit';

export type WalletTransactionActor = 'system_refund' | 'checkout' | 'admin';

export interface WalletTransaction {
  id: string;
  type: WalletTransactionType;
  amount: number;
  label: string;
  reasonNote?: string;
  orderId?: string;
  createdAt: string;
  createdTimestamp: number;
  idempotencyKey?: string;
  actor?: WalletTransactionActor;
}

export interface CustomerWallet {
  mobile: string;
  customerName?: string;
  balance: number;
  transactions: WalletTransaction[];
  updatedAt: string;
  updatedTimestamp: number;
}

