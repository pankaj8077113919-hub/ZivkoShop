import { z } from 'zod';

export const APP_MODE = "BUYER_ONLY" as const;

/* -------------------------------------------------------------------------- */
/*  1. Localization & Preferences                                              */
/* -------------------------------------------------------------------------- */

export const LocaleSchema = z.enum(['en', 'hi']);
export type Locale = z.infer<typeof LocaleSchema>;

export const BrightnessModeSchema = z.enum(['light', 'dark', 'system']);
export type BrightnessMode = z.infer<typeof BrightnessModeSchema>;

export const ThemeSelectionModeSchema = z.enum(['manual', 'system', 'festival_auto']);
export type ThemeSelectionMode = z.infer<typeof ThemeSelectionModeSchema>;

/* -------------------------------------------------------------------------- */
/*  2. 15-Palette Color Theme Engine Schema                                    */
/* -------------------------------------------------------------------------- */

export const ThemePaletteIdSchema = z.enum([
  'zivko-default',
  'royal-indigo',
  'emerald-mint',
  'crimson-festive',
  'sunset-amber',
  'teal-ocean',
  'berry-plum',
  'slate-pro',
  'saffron-gold',
  'rose-quartz',
  'forest-jade',
  'cobalt-night',
  'coral-breeze',
  'midnight-cyan',
  'warm-terracotta',
]);
export type ThemePaletteId = z.infer<typeof ThemePaletteIdSchema>;

export const ThemeSurfaceTokensSchema = z.object({
  bg: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  surface: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  surfaceAlt: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  border: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  text: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  textMuted: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  primary: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  primaryHover: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  primaryContrast: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  accent: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  accentSoft: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  headerBg: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  headerText: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  cardRing: z.string(),
  success: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  warning: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  danger: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
});
export type ThemeSurfaceTokens = z.infer<typeof ThemeSurfaceTokensSchema>;

export const ThemePaletteSchema = z.object({
  id: ThemePaletteIdSchema,
  name: z.string(),
  nameHi: z.string(),
  description: z.string(),
  swatchPrimary: z.string(),
  swatchAccent: z.string(),
  light: ThemeSurfaceTokensSchema,
  dark: ThemeSurfaceTokensSchema,
});
export type ThemePalette = z.infer<typeof ThemePaletteSchema>;

export const ThemePreferencesSchema = z.object({
  paletteId: ThemePaletteIdSchema.default('zivko-default'),
  selectionMode: ThemeSelectionModeSchema.default('festival_auto'),
  brightnessMode: BrightnessModeSchema.default('light'),
  reduceMotion: z.boolean().default(false),
  useStandardOverride: z.boolean().default(false),
});
export type ThemePreferences = z.infer<typeof ThemePreferencesSchema>;

/* -------------------------------------------------------------------------- */
/*  3. Automatic Festival Screen & Decoration Schema                           */
/* -------------------------------------------------------------------------- */

export const FestivalKeySchema = z.enum([
  'makar_sankranti',
  'republic_day',
  'holi',
  'ram_navami',
  'eid',
  'raksha_bandhan',
  'independence_day',
  'janmashtami',
  'ganesh_chaturthi',
  'navratri',
  'dussehra',
  'karwa_chauth',
  'diwali',
  'christmas',
  'new_year',
  'custom_owner_event',
]);
export type FestivalKey = z.infer<typeof FestivalKeySchema>;

export const DecorationMotifSchema = z.enum([
  'none',
  'kites',
  'tricolor',
  'color_burst',
  'diya',
  'crescent',
  'rakhi',
  'lotus',
  'garba',
  'marigold',
  'snow_star',
  'spark_ribbon',
]);
export type DecorationMotif = z.infer<typeof DecorationMotifSchema>;

export const FestivalThemeDocSchema = z.object({
  id: z.string().min(2).max(64),
  key: FestivalKeySchema,
  title: z.string().min(2).max(80),
  titleHi: z.string().min(2).max(80),
  tagline: z.string().max(160),
  taglineHi: z.string().max(160),
  badgeText: z.string().max(40),
  badgeTextHi: z.string().max(40),
  paletteId: ThemePaletteIdSchema,
  motif: DecorationMotifSchema,
  borderAccentHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  bannerGradientStart: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  bannerGradientEnd: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  startsAt: z.string(),
  endsAt: z.string(),
  priority: z.number().int().min(1).max(100),
  regions: z.array(z.string()).default(['ALL']),
  pincodePrefixes: z.array(z.string()).default([]),
  active: z.boolean(),
  isCustomEvent: z.boolean().default(false),
  updatedBy: z.string().default('zivkoFestivalEngine'),
  festivalDate: z.string().optional(),
  startOffsetDays: z.number().int().min(1).max(30).optional(),
  bannerImageUrl: z.string().max(400).optional(),
  videoAdUrl: z.string().max(400).optional(),
  videoPosterUrl: z.string().max(400).optional(),
  offerBadgeText: z.string().max(60).optional(),
  autoTransitionAfterDate: z.string().optional(),
  killSwitchActive: z.boolean().optional(),
});
export type FestivalThemeDoc = z.infer<typeof FestivalThemeDocSchema>;

/* -------------------------------------------------------------------------- */
/*  4. 20-Day Scheduled Video / Overlay Ad Campaign Schema                     */
/* -------------------------------------------------------------------------- */

export const CampaignDocSchema = z.object({
  id: z.string().min(2).max(64),
  title: z.string().min(2).max(90),
  titleHi: z.string().min(2).max(90),
  subtitle: z.string().max(160),
  subtitleHi: z.string().max(160),
  sponsorLabel: z.string().max(40),
  ctaLabel: z.string().max(32),
  ctaLabelHi: z.string().max(32),
  targetProductId: z.string().optional(),
  targetCategory: z.string().optional(),
  posterImage: z.string(),
  videoUrl: z.string().optional(),
  durationDays: z.number().int().min(1).max(20),
  startsAt: z.string(),
  endsAt: z.string(),
  active: z.boolean(),
  priority: z.number().int().min(1).max(100),
  clickCount: z.number().int().min(0).default(0),
  uniqueImpressionCount: z.number().int().min(0).default(0),
  badgeText: z.string().default('Ad'),
});
export type CampaignDoc = z.infer<typeof CampaignDocSchema>;

/* -------------------------------------------------------------------------- */
/*  5. Product Catalog, Multi-Photo Variant & Category Size Chart Schema       */
/* -------------------------------------------------------------------------- */

export const CategoryKeySchema = z.enum([
  'for_you',
  'fashion',
  'mobiles',
  'electronics',
  'beauty',
  'home',
  'toys',
  'kids',
  'grocery',
  'appliances',
]);
export type CategoryKey = z.infer<typeof CategoryKeySchema>;

export const GallerySlideSchema = z.object({
  index: z.number().int().min(0).max(30),
  kind: z.enum(['photo', 'angle', 'detail', 'fit', 'lifestyle', 'packaging']),
  caption: z.string(),
  captionHi: z.string(),
  imageUrl: z.string().optional(),
  accentTintHex: z.string().optional(),
  patternStyle: z.enum(['solid', 'stripe', 'check', 'motif', 'matte', 'grain']).default('solid'),
});
export type GallerySlide = z.infer<typeof GallerySlideSchema>;

export const ProductVariantSchema = z.object({
  variantId: z.string(),
  sku: z.string(),
  colorName: z.string(),
  colorNameHi: z.string(),
  colorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  designLabel: z.string(),
  designLabelHi: z.string(),
  patternStyle: z.enum(['solid', 'stripe', 'check', 'motif', 'matte', 'grain']).default('solid'),
  price: z.number().positive(),
  mrp: z.number().positive(),
  stock: z.number().int().min(0),
  sizes: z.array(z.string()).default([]),
  gallery: z.array(GallerySlideSchema).min(1).max(30),
  videoDurationSec: z.number().int().positive().default(18),
});
export type ProductVariant = z.infer<typeof ProductVariantSchema>;

export const KidsSizeRowSchema = z.object({
  ageLabel: z.string(),
  heightCm: z.string(),
  chestInch: z.number(),
  lengthInch: z.number(),
  waistInch: z.number(),
});

export const AdultSizeRowSchema = z.object({
  size: z.string(),
  chestInch: z.number(),
  shoulderInch: z.number(),
  lengthInch: z.number(),
  waistInch: z.number(),
});

export const ToySpecChartSchema = z.object({
  ageGroup: z.string(),
  lengthCm: z.number(),
  widthCm: z.number(),
  heightCm: z.number(),
  weightGrams: z.number(),
  editionTheme: z.string(),
  pieceCount: z.number().int().positive(),
  batterySpec: z.string(),
  safetyCert: z.string(),
});

export const CategoryChartSchema = z.discriminatedUnion('chartType', [
  z.object({
    chartType: z.literal('kids_apparel'),
    rows: z.array(KidsSizeRowSchema).min(1),
    fitNote: z.string(),
    fitNoteHi: z.string(),
  }),
  z.object({
    chartType: z.literal('adult_apparel'),
    menRows: z.array(AdultSizeRowSchema).min(1),
    womenRows: z.array(AdultSizeRowSchema).min(1),
    fitNote: z.string(),
    fitNoteHi: z.string(),
  }),
  z.object({
    chartType: z.literal('toys_games'),
    spec: ToySpecChartSchema,
  }),
  z.object({
    chartType: z.literal('general_specs'),
    specs: z.array(z.object({ label: z.string(), value: z.string() })),
  }),
]);
export type CategoryChart = z.infer<typeof CategoryChartSchema>;

export const SellerInfoSchema = z.object({
  sellerId: z.string(),
  name: z.string(),
  city: z.string(),
  rating: z.number().min(1).max(5),
  reviewCount: z.number().int().min(0),
  responseRatePct: z.number().min(0).max(100),
  dispatchHours: z.number().int().positive(),
});
export type SellerInfo = z.infer<typeof SellerInfoSchema>;

export const ProductVideoSchema = z.object({
  id: z.string(),
  title: z.string(),
  url: z.string(),
  posterUrl: z.string().optional(),
  durationLabel: z.string().optional(),
  kind: z.enum(['demo', 'howto', 'unboxing', 'review']).optional(),
  source: z.enum(['seller', 'admin', 'customer']).optional(),
  author: z.string().optional(),
  uploadedAt: z.string().optional(),
});
export type ProductVideo = z.infer<typeof ProductVideoSchema>;

export const ProductFeatureBannerSchema = z.object({
  id: z.string(),
  title: z.string(),
  subtitle: z.string().optional(),
  imageUrl: z.string(),
});
export type ProductFeatureBanner = z.infer<typeof ProductFeatureBannerSchema>;

export const ProductSpecRowSchema = z.object({
  label: z.string(),
  value: z.string(),
});
export type ProductSpecRow = z.infer<typeof ProductSpecRowSchema>;

export const ProductFaqItemSchema = z.object({
  q: z.string(),
  a: z.string(),
});
export type ProductFaqItem = z.infer<typeof ProductFaqItemSchema>;

export const ProductReviewSchema = z.object({
  id: z.string(),
  author: z.string(),
  rating: z.number().int().min(1).max(5),
  title: z.string(),
  body: z.string(),
  date: z.string(),
  variantLabel: z.string(),
  verifiedPurchase: z.boolean(),
  hasPhoto: z.boolean(),
  photoTintHex: z.string().optional(),
  photos: z.array(z.string()).max(6).optional(),
  videos: z
    .array(
      z.object({
        url: z.string(),
        posterUrl: z.string().optional(),
        title: z.string().optional(),
      })
    )
    .max(3)
    .optional(),
  helpfulCount: z.number().int().min(0).optional(),
});
export type ProductReview = z.infer<typeof ProductReviewSchema>;

export const ProductQuestionSchema = z.object({
  id: z.string(),
  askedBy: z.string(),
  question: z.string(),
  answer: z.string().optional(),
  answeredBy: z.string().optional(),
  date: z.string(),
});
export type ProductQuestion = z.infer<typeof ProductQuestionSchema>;

export const ProductDocSchema = z.object({
  id: z.string(),
  slug: z.string(),
  category: CategoryKeySchema,
  brand: z.string(),
  title: z.string(),
  titleHi: z.string(),
  shortDescription: z.string(),
  shortDescriptionHi: z.string(),
  rating: z.number().min(1).max(5),
  ratingCount: z.number().int().min(0),
  upiEnabled: z.boolean(),
  codEnabled: z.boolean(),
  returnWindowHours: z.number().int().min(0).max(720).default(72),
  deliveryDaysDefault: z.number().int().min(1).max(14),
  featuredSection: z.enum(['deals', 'flash', 'electronics', 'fashion', 'kids', 'toys', 'home', 'beauty', 'budget']),
  tags: z.array(z.string()),
  seller: SellerInfoSchema,
  variants: z.array(ProductVariantSchema).min(1),
  chart: CategoryChartSchema,
  reviews: z.array(ProductReviewSchema).default([]),
  questions: z.array(ProductQuestionSchema).default([]),
  sourceSubmissionId: z.string().optional(),
  walkthroughVideoTitle: z.string().optional(),
  walkthroughVideoDurationMin: z.number().positive().optional(),
  walkthroughVideoPosterUrl: z.string().optional(),
  model3dUrl: z.string().optional(),
  colorSwatches: z.array(z.string()).optional(),
  colorSwatchNames: z.record(z.string(), z.string()).optional(),
  sizeOptions: z
    .array(
      z.object({
        label: z.string(),
        chartType: z.string().optional(),
        stock: z.number().int().min(0).optional(),
        price: z.number().positive().optional(),
        note: z.string().optional(),
      })
    )
    .optional(),
  // Amazon-style Rich PDP & Media Fields
  highlights: z.array(z.string()).optional(),
  hinglishSummary: z.string().optional(),
  specifications: z.array(ProductSpecRowSchema).optional(),
  aboutBrand: z.string().optional(),
  returnPolicyDays: z.number().int().min(0).max(60).optional(),
  deliveryChargeOverride: z.number().min(0).max(5000).nullable().optional(),
  freeDeliveryEligible: z.boolean().optional(),
  boughtPastMonthLabel: z.string().optional(),
  productVideos: z.array(ProductVideoSchema).optional(),
  featureBanners: z.array(ProductFeatureBannerSchema).optional(),
  faqs: z.array(ProductFaqItemSchema).optional(),
});
export type ProductDoc = z.infer<typeof ProductDocSchema>;

/* -------------------------------------------------------------------------- */
/*  6. Cart, Multi-Vendor Order, Stock Reservation & Audit Log Schemas         */
/* -------------------------------------------------------------------------- */

export const CartItemSchema = z.object({
  productId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  size: z.string().default('Standard'),
  quantity: z.number().int().min(1).max(10),
});
export type CartItem = z.infer<typeof CartItemSchema>;

export const OrderStatusSchema = z.enum([
  'pending_payment',
  'confirmed',
  'packed',
  'shipped',
  'out_for_delivery',
  'delivery_failed',
  'delivered',
  'cancelled',
  'return_requested',
  'return_picked_up',
  'refunded',
]);
export type OrderStatus = z.infer<typeof OrderStatusSchema>;

export const PaymentMethodSchema = z.enum(['UPI', 'CARD', 'NETBANKING', 'COD', 'WALLET']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

export const WalletTxnTypeSchema = z.enum(['credit', 'debit', 'refund', 'hold']);
export type WalletTxnType = z.infer<typeof WalletTxnTypeSchema>;

export const WalletTxnStatusSchema = z.enum(['completed', 'pending', 'released', 'failed']);
export type WalletTxnStatus = z.infer<typeof WalletTxnStatusSchema>;

export const WalletTransactionSchema = z.object({
  id: z.string(), // Unique ledger ID: WLT-TOP-..., WLT-PAY-..., WLT-REF-..., WLT-HLD-...
  ownerKey: z.string(),
  userId: z.string().optional(),
  email: z.string().optional(),
  type: WalletTxnTypeSchema,
  amount: z.number().min(0),
  status: WalletTxnStatusSchema,
  source: z.enum(['topup', 'order_payment', 'return_refund', 'return_hold', 'admin_adjustment']),
  method: z.string().optional(),
  referenceId: z.string().optional(),
  orderId: z.string().optional(),
  returnId: z.string().optional(),
  note: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string().optional(),
  idempotencyKey: z.string().optional(),
});
export type WalletTransaction = z.infer<typeof WalletTransactionSchema>;

export const WalletSummarySchema = z.object({
  ownerKey: z.string(),
  balance: z.number().min(0),
  heldAmount: z.number().min(0),
  totalCredited: z.number().min(0),
  totalDebited: z.number().min(0),
  totalRefunded: z.number().min(0),
  transactions: z.array(WalletTransactionSchema),
  updatedAt: z.string(),
});
export type WalletSummary = z.infer<typeof WalletSummarySchema>;

export const PaymentCollectionMethodSchema = z.enum(['cash', 'upi', 'bank_transfer', 'prepaid']);
export type PaymentCollectionMethod = z.infer<typeof PaymentCollectionMethodSchema>;

export const DeliveryCollectionRecordSchema = z.object({
  collectedVia: PaymentCollectionMethodSchema,
  amountCollected: z.number().min(0),
  referenceId: z.string().optional(),
  paymentProofUrl: z.string().optional(),
  collectedAt: z.string(),
  collectedByRiderId: z.string().optional(),
  collectedByRiderName: z.string().optional(),
});
export type DeliveryCollectionRecord = z.infer<typeof DeliveryCollectionRecordSchema>;

export const DeliveryFailureRecordSchema = z.object({
  reason: z.string(),
  note: z.string().optional(),
  photoUrl: z.string().optional(),
  failedAt: z.string(),
  riderId: z.string(),
  riderName: z.string(),
  location: z
    .object({
      lat: z.number().optional(),
      lng: z.number().optional(),
      accuracyMeters: z.number().optional(),
      capturedAt: z.string(),
      source: z.enum(['gps', 'unavailable']),
      note: z.string().optional(),
    })
    .optional(),
});
export type DeliveryFailureRecord = z.infer<typeof DeliveryFailureRecordSchema>;

export const OrderItemSchema = z.object({
  productId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  colorName: z.string(),
  size: z.string(),
  quantity: z.number().int().min(1),
  unitPrice: z.number().positive(),
  lineTotal: z.number().positive(),
  image: z.string().optional(),
  thumbnail: z.string().optional(),
  imageUrl: z.string().optional(),
  images: z.array(z.string()).optional(),
});
export type OrderItem = z.infer<typeof OrderItemSchema>;

export const SellerOrderSchema = z.object({
  sellerOrderId: z.string(),
  masterOrderId: z.string(),
  sellerId: z.string(),
  sellerName: z.string(),
  sellerCity: z.string(),
  status: OrderStatusSchema,
  items: z.array(OrderItemSchema),
  subtotal: z.number().min(0),
  trackingCode: z.string(),
});
export type SellerOrder = z.infer<typeof SellerOrderSchema>;

export const OrderTimelineEventSchema = z.object({
  step: z.number().int().min(1).max(9),
  label: z.string(),
  labelHi: z.string(),
  timestamp: z.string().optional(),
  completed: z.boolean(),
});
export type OrderTimelineEvent = z.infer<typeof OrderTimelineEventSchema>;

export const ReturnPickupConditionSchema = z.enum([
  'OK',
  'Damaged',
  'Defective',
  'Used/Missing',
  'Wrong Item',
]);
export type ReturnPickupCondition = z.infer<typeof ReturnPickupConditionSchema>;

export const ReturnPickupFailureReasonSchema = z.enum([
  'No Answer',
  'Door Locked',
  'Refused',
  'Customer Refused Return',
  'Wrong Address',
  'Other',
]);
export type ReturnPickupFailureReason = z.infer<typeof ReturnPickupFailureReasonSchema>;

const ReturnPickupLocationSchema = z.object({
  lat: z.number().optional(),
  lng: z.number().optional(),
  accuracyMeters: z.number().optional(),
  capturedAt: z.string(),
  source: z.enum(['gps', 'unavailable']),
  note: z.string().optional(),
});

export const DeliveryLocationSourceSchema = z.enum(['gps', 'map_pin', 'manual']);
export type DeliveryLocationSource = z.infer<typeof DeliveryLocationSourceSchema>;

export const DeliveryLocationRecordSchema = z.object({
  lat: z.number().min(-90).max(90).nullable(),
  lng: z.number().min(-180).max(180).nullable(),
  source: DeliveryLocationSourceSchema,
  pincode: z.string(),
  city: z.string(),
  addressText: z.string(),
  updatedAt: z.string().optional(),
});
export type DeliveryLocationRecord = z.infer<typeof DeliveryLocationRecordSchema>;

export const RiderLiveLocationSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracyMeters: z.number().min(0).optional(),
  updatedAt: z.string(),
});
export type RiderLiveLocation = z.infer<typeof RiderLiveLocationSchema>;

export const ReturnTypeSchema = z.enum([
  'return',
  'exchange',
  'refund',
  'replacement',
  'partial_return',
]);
export type ReturnType = z.infer<typeof ReturnTypeSchema>;

export const ReturnLifecycleStageSchema = z.enum([
  'return_requested',
  'admin_review',
  'seller_review',
  'pickup_assigned',
  'out_for_pickup',
  'pickup_verified',
  'item_mismatch',
  'rejected',
  'refund_initiated',
  'replacement_dispatched',
  'completed',
  'closed',
]);
export type ReturnLifecycleStage = z.infer<typeof ReturnLifecycleStageSchema>;

export const ReturnItemSelectionSchema = z.object({
  productId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  title: z.string(),
  colorName: z.string(),
  size: z.string(),
  orderedQty: z.number().int().min(1),
  returnQty: z.number().int().min(1),
  unitPrice: z.number().min(0),
  refundableAmount: z.number().min(0),
  image: z.string().optional(),
  thumbnail: z.string().optional(),
  imageUrl: z.string().optional(),
  images: z.array(z.string()).optional(),
});
export type ReturnItemSelection = z.infer<typeof ReturnItemSelectionSchema>;

export const RefundMethodSchema = z.enum([
  'original_payment',
  'upi_manual',
  'wallet',
  'replacement',
]);
export type RefundMethod = z.infer<typeof RefundMethodSchema>;

export const RefundLedgerStatusSchema = z.enum([
  'pending_pickup',
  'eligible',
  'initiated',
  'completed',
  'failed',
  'held',
]);
export type RefundLedgerStatus = z.infer<typeof RefundLedgerStatusSchema>;

export const RefundLedgerRecordSchema = z.object({
  method: RefundMethodSchema,
  amount: z.number().min(0),
  status: RefundLedgerStatusSchema,
  reference_id: z.string().optional(),
  walletTxnId: z.string().optional(),
  upiId: z.string().optional(),
  accountHolder: z.string().optional(),
  note: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  initiatedAt: z.string().optional(),
  completedAt: z.string().optional(),
});
export type RefundLedgerRecord = z.infer<typeof RefundLedgerRecordSchema>;

export const ReturnPickupHistoryEntrySchema = z.object({
  riderId: z.string().optional(),
  riderName: z.string().optional(),
  event: z.enum(['assigned', 'out_for_pickup', 'verified', 'item_mismatch', 'failed', 'released']),
  condition: z.string().optional(),
  note: z.string().optional(),
  proofCount: z.number().int().min(0).optional(),
  at: z.string(),
});
export type ReturnPickupHistoryEntry = z.infer<typeof ReturnPickupHistoryEntrySchema>;

export const ReturnRequestSchema = z.object({
  returnId: z.string(),
  type: z.enum(['return', 'exchange']),
  return_type: ReturnTypeSchema.optional(),
  lifecycleStage: ReturnLifecycleStageSchema.optional(),
  reason: z.string().min(4).max(200),
  requestedAt: z.string(),
  status: z.enum(['requested', 'approved', 'pickup_scheduled', 'picked_up', 'pickup_failed', 'refunded']),
  hoursSinceDelivery: z.number().min(0),
  returnWindowExpiresAt: z.string().optional(),
  proofUrl: z.string().optional(),
  proofUrls: z.array(z.string()).optional(),
  proofNote: z.string().optional(),
  selectedItems: z.array(ReturnItemSelectionSchema).optional(),
  refundableAmount: z.number().min(0).optional(),
  pickupRiderId: z.string().optional(),
  pickupRiderName: z.string().optional(),
  pickupAssignedAt: z.string().optional(),
  pickupCompletedAt: z.string().optional(),
  pickupCondition: ReturnPickupConditionSchema.optional(),
  pickupNote: z.string().optional(),
  pickupLocation: ReturnPickupLocationSchema.optional(),
  pickupAttempts: z.number().int().min(0).optional(),
  pickupAutoClosed: z.boolean().optional(),
  pickupHeldByAdmin: z.boolean().optional(),
  lastPickupFailedRiderId: z.string().optional(),
  pickupFailureReason: ReturnPickupFailureReasonSchema.optional(),
  pickupFailureNote: z.string().optional(),
  pickupFailurePhotoUrl: z.string().optional(),
  pickupFailedAt: z.string().optional(),
  pickupFailureRiderId: z.string().optional(),
  pickupFailureRiderName: z.string().optional(),
  pickupFailureLocation: ReturnPickupLocationSchema.optional(),
  pickupLockReleasedAt: z.string().optional(),
  pickupProofCount: z.number().int().min(0).optional(),
  pickupProofAuditWarning: z.string().optional(),
  pickupGpsAuditWarning: z.string().optional(),
  verificationStatus: z.enum(['pending', 'verified', 'item_mismatch', 'rejected']).optional(),
  verificationNote: z.string().optional(),
  verifiedAt: z.string().optional(),
  verifiedByRiderId: z.string().optional(),
  verifiedByRiderName: z.string().optional(),
  adminDecision: z.enum(['approved_refund', 'approved_replacement', 'hold_qc', 'rejected']).optional(),
  adminDecisionNote: z.string().optional(),
  adminDecisionAt: z.string().optional(),
  sellerReviewStatus: z.enum(['pending', 'recommended_approve', 'hold_qc', 'recommended_reject']).optional(),
  sellerReviewNote: z.string().optional(),
  sellerReviewAt: z.string().optional(),
  replacementOrderRef: z.string().optional(),
  refundStatus: z.enum(['approved_processed', 'flagged_for_audit']).optional(),
  refundProcessedAt: z.string().optional(),
  refund_ledger: RefundLedgerRecordSchema.optional(),
  refund_account: RefundLedgerRecordSchema.optional(),
  pickupHistory: z.array(ReturnPickupHistoryEntrySchema).optional(),
  qcAuditFlag: z.boolean().optional(),
  qcAuditReason: z.string().optional(),
  delivery_location: DeliveryLocationRecordSchema.optional(),
});
export type ReturnRequest = z.infer<typeof ReturnRequestSchema>;

export type ReturnFinalDecision =
  | 'qc_hold'
  | 'refunded'
  | 'refund_initiated'
  | 'replacement'
  | 'rejected'
  | 'in_progress'
  | 'closed';

export interface OrderReturnSyncState {
  hasReturn: boolean;
  decision: ReturnFinalDecision;
  decisionLabel: string;
  isRefundCompleted: boolean;
  isRefundInitiated: boolean;
  isReplacement: boolean;
  isQcHold: boolean;
  isRejected: boolean;
  effectiveMethod: RefundMethod | 'unset';
  grossPaid: number;
  refundedAmount: number;
  heldRefundAmount: number;
  expectedRefundAmount: number;
  netPaidAmount: number;
  balanceAmount: number;
  referenceId?: string;
  upiId?: string;
  replacementOrderRef?: string;
  isCodMissingProof: boolean;
  isMissingUtr: boolean;
}

/**
 * Single source of truth for Customer Order Card, Admin Ledger, Live Order Dispatch,
 * Rider Return Reversals, and Audit Log final decision badges.
 * Strictly enforces mutual exclusivity between Refund, Replacement, QC Hold, and Rejected.
 */
export function resolveOrderReturnSyncState(order: {
  totalAmount: number;
  paymentMethod: string;
  paymentStatus: string;
  status: string;
  walletUsedAmount?: number;
  returnRequest?: ReturnRequest | null;
}): OrderReturnSyncState {
  const totalAmount = Math.max(0, Math.round(Number(order.totalAmount) || 0));
  const walletUsed = Math.min(totalAmount, Math.max(0, Math.round(Number(order.walletUsedAmount) || 0)));
  const rr = order.returnRequest ?? null;
  const ledger = rr?.refund_ledger ?? rr?.refund_account ?? null;
  const grossPaid =
    order.paymentStatus === 'paid' || order.paymentStatus === 'refunded' || order.status === 'refunded'
      ? totalAmount
      : walletUsed;

  if (!rr) {
    const isLegacyOrderRefunded = order.status === 'refunded';
    const refundedAmount = isLegacyOrderRefunded ? totalAmount : 0;
    const netPaidAmount = Math.max(0, grossPaid - refundedAmount);
    const balanceAmount =
      order.paymentMethod === 'COD' &&
      order.paymentStatus !== 'paid' &&
      order.paymentStatus !== 'refunded' &&
      order.status !== 'cancelled'
        ? Math.max(0, totalAmount - walletUsed)
        : 0;
    return {
      hasReturn: false,
      decision: isLegacyOrderRefunded ? 'refunded' : 'closed',
      decisionLabel: isLegacyOrderRefunded ? 'REFUNDED' : 'NO RETURN',
      isRefundCompleted: isLegacyOrderRefunded,
      isRefundInitiated: false,
      isReplacement: false,
      isQcHold: false,
      isRejected: false,
      effectiveMethod: 'unset',
      grossPaid,
      refundedAmount,
      heldRefundAmount: 0,
      expectedRefundAmount: 0,
      netPaidAmount,
      balanceAmount,
      isCodMissingProof: false,
      isMissingUtr: false,
    };
  }

  // Strict mutually-exclusive decision precedence (latest explicit admin decision wins!)
  let decision: ReturnFinalDecision = 'in_progress';
  if (rr.adminDecision === 'rejected' || rr.lifecycleStage === 'rejected') {
    decision = 'rejected';
  } else if (
    rr.adminDecision === 'hold_qc' ||
    rr.lifecycleStage === 'item_mismatch' ||
    ledger?.status === 'held'
  ) {
    decision = 'qc_hold';
  } else if (
    rr.adminDecision === 'approved_replacement' ||
    rr.lifecycleStage === 'replacement_dispatched' ||
    (ledger?.method === 'replacement' && rr.adminDecision !== 'approved_refund')
  ) {
    decision = 'replacement';
  } else if (
    rr.adminDecision === 'approved_refund' &&
    ledger?.status === 'initiated' &&
    order.status !== 'refunded' &&
    rr.status !== 'refunded'
  ) {
    decision = 'refund_initiated';
  } else if (
    rr.adminDecision === 'approved_refund' ||
    rr.refundStatus === 'approved_processed' ||
    order.status === 'refunded' ||
    rr.status === 'refunded' ||
    ledger?.status === 'completed'
  ) {
    decision = 'refunded';
  } else if (ledger?.status === 'initiated' || rr.lifecycleStage === 'refund_initiated') {
    decision = 'refund_initiated';
  } else if (rr.pickupAutoClosed || rr.lifecycleStage === 'closed') {
    decision = 'closed';
  } else {
    decision = 'in_progress';
  }

  const labelMap: Record<ReturnFinalDecision, string> = {
    qc_hold: 'QC HOLD',
    refunded: 'REFUNDED',
    refund_initiated: 'REFUND INITIATED',
    replacement: 'REPLACEMENT',
    rejected: 'REJECTED',
    in_progress: 'IN PROGRESS',
    closed: 'CLOSED',
  };

  const isRefundCompleted = decision === 'refunded';
  const isRefundInitiated = decision === 'refund_initiated';
  const isReplacement = decision === 'replacement';
  const isQcHold = decision === 'qc_hold';
  const isRejected = decision === 'rejected';

  const rawPositiveLedgerAmt =
    ledger && typeof ledger.amount === 'number' && ledger.amount > 0 ? Math.round(ledger.amount) : 0;
  const fallbackAmt = Math.min(
    totalAmount,
    Math.max(0, Math.round(rr.refundableAmount ?? totalAmount))
  );
  const expectedRefundAmount = isReplacement || isRejected ? 0 : Math.min(totalAmount, rawPositiveLedgerAmt || fallbackAmt);
  const refundedAmount = isRefundCompleted ? expectedRefundAmount : 0;
  const heldRefundAmount = isQcHold || isRefundInitiated ? expectedRefundAmount : 0;

  let effectiveMethod: RefundMethod | 'unset' = 'unset';
  if (isReplacement) {
    effectiveMethod = 'replacement';
  } else if (ledger?.method && ledger.method !== 'replacement') {
    effectiveMethod = ledger.method;
  } else {
    effectiveMethod = 'unset';
  }

  const referenceId =
    isReplacement
      ? rr.replacementOrderRef || ledger?.reference_id
      : ledger?.method === 'replacement'
      ? undefined
      : ledger?.reference_id;
  const upiId = isReplacement || effectiveMethod !== 'upi_manual' ? undefined : ledger?.upiId;

  const isCodUnsetOrInvalid =
    order.paymentMethod === 'COD' &&
    isRefundCompleted &&
    (effectiveMethod === 'unset' ||
      effectiveMethod === 'original_payment' ||
      effectiveMethod === 'replacement' ||
      (effectiveMethod === 'upi_manual' && !upiId?.trim()));
  const isMissingUtr = isRefundCompleted && !referenceId?.trim();
  const netPaidAmount = Math.max(0, grossPaid - refundedAmount);
  const balanceAmount =
    order.paymentMethod === 'COD' &&
    order.paymentStatus !== 'paid' &&
    order.paymentStatus !== 'refunded' &&
    order.status !== 'cancelled'
      ? totalAmount
      : netPaidAmount;

  return {
    hasReturn: true,
    decision,
    decisionLabel: labelMap[decision],
    isRefundCompleted,
    isRefundInitiated,
    isReplacement,
    isQcHold,
    isRejected,
    effectiveMethod,
    grossPaid,
    refundedAmount,
    heldRefundAmount,
    expectedRefundAmount,
    netPaidAmount,
    balanceAmount,
    referenceId: referenceId?.trim() || undefined,
    upiId: upiId?.trim() || undefined,
    replacementOrderRef: isReplacement ? rr.replacementOrderRef || referenceId : undefined,
    isCodMissingProof: isCodUnsetOrInvalid,
    isMissingUtr,
  };
}

export const BuyerProfileSchema = z.object({
  userId: z.string(),
  email: z.string().email(),
  name: z.string(),
  createdAt: z.string(),
});
export type BuyerProfile = z.infer<typeof BuyerProfileSchema>;

export const SavedAddressSchema = z.object({
  id: z.string(),
  userId: z.string(),
  label: z.string(),
  line: z.string(),
  city: z.string().optional(),
  pincode: z.string().regex(/^\d{6}$/),
  createdAt: z.string(),
});
export type SavedAddress = z.infer<typeof SavedAddressSchema>;

export const MasterOrderSchema = z.object({
  masterOrderId: z.string(),
  idempotencyKey: z.string(),
  userId: z.string(),
  customerEmail: z.string().email(),
  customerPhone: z.string(),
  customerName: z.string(),
  addressLine: z.string(),
  pincode: z.string().regex(/^\d{6}$/),
  city: z.string(),
  paymentMethod: PaymentMethodSchema,
  paymentStatus: z.enum(['pending', 'authorized', 'paid', 'failed', 'cod_due', 'refunded']),
  paymentReference: z.string().optional(),
  webhookVerifiedAt: z.string().optional(),
  status: OrderStatusSchema,
  subtotal: z.number().min(0),
  discountAmount: z.number().min(0),
  deliveryFee: z.number().min(0),
  totalAmount: z.number().min(0),
  walletUsedAmount: z.number().min(0).optional(),
  walletTxnId: z.string().optional(),
  remainingPayableAmount: z.number().min(0).optional(),
  walletRefundTxnId: z.string().optional(),
  couponCode: z.string().optional(),
  createdAt: z.string(),
  deliveredAt: z.string().optional(),
  returnWindowExpiresAt: z.string().optional(),
  deliveryNote: z.string().optional(),
  deliveryLocation: z
    .object({
      lat: z.number().optional(),
      lng: z.number().optional(),
      accuracyMeters: z.number().optional(),
      capturedAt: z.string(),
      source: z.enum(['gps', 'unavailable']),
      note: z.string().optional(),
    })
    .optional(),
  deliveryCollection: DeliveryCollectionRecordSchema.optional(),
  deliveryFailure: DeliveryFailureRecordSchema.optional(),
  deliveryAttempts: z.number().int().min(0).optional(),
  lastFailedRiderId: z.string().optional(),
  autoClosedReason: z.string().optional(),
  cancelledAt: z.string().optional(),
  cancelledBy: z.string().optional(),
  cancelReason: z.string().optional(),
  codCollectionWaived: z.boolean().optional(),
  refundReviewRequired: z.boolean().optional(),
  refundReviewNote: z.string().optional(),
  sellerOrders: z.array(SellerOrderSchema),
  timeline: z.array(OrderTimelineEventSchema),
  trackingConsent: z.boolean().default(false),
  riderInfo: z
    .object({
      name: z.string(),
      vehicle: z.string(),
      etaMinutes: z.number().int().positive(),
      handoverOtpMask: z.string(),
      lastUpdated: z.string(),
      progressPct: z.number().min(0).max(100),
    })
    .optional(),
  returnRequest: ReturnRequestSchema.optional(),
  delivery_location: DeliveryLocationRecordSchema.optional(),
  riderLiveLocation: RiderLiveLocationSchema.nullable().optional(),
  approxDistanceMeters: z.number().min(0).nullable().optional(),
});
export type MasterOrder = z.infer<typeof MasterOrderSchema>;

export const StockReservationSchema = z.object({
  reservationId: z.string(),
  masterOrderId: z.string(),
  productId: z.string(),
  variantId: z.string(),
  sku: z.string(),
  quantity: z.number().int().min(1),
  expiresAt: z.string(),
  status: z.enum(['held', 'committed', 'released']),
});
export type StockReservation = z.infer<typeof StockReservationSchema>;

export const InventoryMovementSchema = z.object({
  movementId: z.string(),
  sku: z.string(),
  delta: z.number().int(),
  reason: z.enum(['reserve', 'commit', 'release', 'return_restock']),
  referenceId: z.string(),
  createdAt: z.string(),
});
export type InventoryMovement = z.infer<typeof InventoryMovementSchema>;

export const AuditLogSchema = z.object({
  id: z.string(),
  actor: z.string(),
  module: z.enum([
    'zivkoThemeEngine',
    'zivkoFestivalEngine',
    'zivkoCampaignScheduler',
    'zivkoOrderEngine',
    'zivkoRiskGuard',
    'zivkoCatalogEngine',
    'zivkoSearchRanker',
    'zivkoVideoEngine',
  ]),
  action: z.string(),
  entityId: z.string(),
  summary: z.string(),
  createdAt: z.string(),
  immutable: z.literal(true),
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

/* -------------------------------------------------------------------------- */
/*  7. Zivko Reels / Video Finds & Batch Upload Queue Contracts                */
/* -------------------------------------------------------------------------- */

export const VideoModerationStatusSchema = z.enum([
  'draft',
  'queued',
  'pending_review',
  'approved',
  'rejected',
  'expired',
]);
export type VideoModerationStatus = z.infer<typeof VideoModerationStatusSchema>;

export const VideoReelDocSchema = z.object({
  videoId: z.string().min(2).max(64),
  productId: z.string().min(2).max(64),
  colorDesignId: z.string().min(2).max(64),
  sellerId: z.string().min(2).max(64),
  sellerName: z.string().min(2).max(80),
  title: z.string().min(2).max(90),
  titleHi: z.string().min(2).max(90),
  caption: z.string().max(160),
  captionHi: z.string().max(160),
  posterImage: z.string(),
  videoUrl: z.string().optional(),
  durationSec: z.number().int().min(5).max(120),
  durationDays: z.number().int().min(1).max(20),
  startsAt: z.string(),
  endsAt: z.string(),
  priority: z.number().int().min(1).max(100),
  isAd: z.boolean(),
  adBadgeText: z.string().default('Ad'),
  overlayHeadline: z.string().max(80).optional(),
  overlayHeadlineHi: z.string().max(80).optional(),
  overlayCta: z.string().max(32).default('Shop Now'),
  overlayCtaHi: z.string().max(32).default('अभी खरीदें'),
  moderationStatus: VideoModerationStatusSchema,
  clickCount: z.number().int().min(0).default(0),
  viewCount: z.number().int().min(0).default(0),
  likesCount: z.number().int().min(0).default(0),
});
export type VideoReelDoc = z.infer<typeof VideoReelDocSchema>;

export const VideoUploadQueueItemSchema = z.object({
  queueId: z.string().min(2).max(64),
  batchId: z.string().min(2).max(64),
  sellerId: z.string().min(2).max(64),
  sellerName: z.string().min(2).max(80),
  productId: z.string().min(2).max(64),
  colorDesignId: z.string().min(2).max(64),
  title: z.string().min(2).max(90),
  durationDays: z.number().int().min(1).max(20),
  priority: z.number().int().min(1).max(100),
  moderationStatus: VideoModerationStatusSchema,
  submittedAt: z.string(),
  reviewedBy: z.string().optional(),
  reviewedAt: z.string().optional(),
  rejectionReason: z.string().max(180).optional(),
});
export type VideoUploadQueueItem = z.infer<typeof VideoUploadQueueItemSchema>;

/* -------------------------------------------------------------------------- */
/*  8. Zivko Master Admin Panel Contracts (Isolated /admin workspace)          */
/* -------------------------------------------------------------------------- */

export interface SellerColorVariantPhotoGroup {
  colorName: string;
  hex: string;
  photos: string[];
}

export interface SellerSizeOption {
  label: string;
  chartType?: string;
  stock?: number;
  price?: number;
  note?: string;
}

export interface AdminSellerSubmission {
  id: string;
  sellerId: string;
  sellerName: string;
  title: string;
  category: string;
  mrp?: number;
  grossPrice: number;
  photos: string[];
  videoTitle: string;
  videoDurationMin: number;
  videoPosterUrl: string;
  model3dUrl?: string;
  colorSwatches: string[];
  colorSwatchNames?: Record<string, string>;
  primaryColorHex?: string;
  variantPhotos?: SellerColorVariantPhotoGroup[];
  sizeOptions?: SellerSizeOption[];
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: string;
  rejectionReasons?: string[];
  rejectedAt?: string;
  mediaFlag?: {
    severity: 'warning' | 'blocked';
    reason: string;
    issues: string[];
    replacementReasons?: string[];
    verifiedByAdmin?: boolean;
    verifiedAt?: string;
  };
  // Amazon-style Rich Media & Details
  highlights?: string[];
  hinglishSummary?: string;
  specifications?: ProductSpecRow[];
  aboutBrand?: string;
  returnPolicyDays?: number;
  deliveryChargeOverride?: number | null;
  freeDeliveryEligible?: boolean;
  stockQty?: number;
  boughtPastMonthLabel?: string;
  productVideos?: ProductVideo[];
  featureBanners?: ProductFeatureBanner[];
  faqs?: ProductFaqItem[];
}

export interface CommissionAuditEntry {
  id: string;
  previousPct: number;
  newPct: number;
  changedAt: string;
  note: string;
}

export type DispatchAssignmentMode = 'fifo' | 'manual';

export interface DispatchOverrideConflict {
  id: string;
  kind: 'delivery' | 'return_pickup';
  orderId: string;
  requestedRiderId: string;
  requestedRiderName: string;
  requestedRiderStatus: 'FREE' | 'BUSY' | 'BLOCKED' | 'MISSING';
  reason: string;
  createdAt: string;
  resolved?: boolean;
}

export interface DeliverySandboxSimulationStep {
  step: number;
  phase: 'order_lease' | 'delivered' | 'return_requested' | 'auto_closed_72h' | 'lease_released';
  title: string;
  detail: string;
  amountImpact?: string;
}

export interface DeliverySandboxSimulation {
  simulationId: string;
  isolated: true;
  simulatedOrderAmount: number;
  commissionPctUsed: number;
  commissionEarned: number;
  reversePickupCost: number;
  commissionReversedIfRefunded: number;
  commissionReversedOnNonRefundClose: number;
  riderIdUsed: string;
  leaseKey: string;
  executedAt: string;
  assignmentMode?: DispatchAssignmentMode;
  requestedRiderId?: string | null;
  requestedRiderName?: string | null;
  assignedRiderId?: string | null;
  assignedRiderName?: string | null;
  fallbackUsed?: boolean;
  conflictReason?: string | null;
  outcomeStatus?: 'assigned_fifo' | 'assigned_manual' | 'fallback_fifo' | 'conflict_held';
  steps: DeliverySandboxSimulationStep[];
}

export interface AdminOfferRule {
  id: string;
  label: string;
  description: string;
  enabled: boolean;
  value: string;
  marginImpactNote?: string;
}

export interface DeliveryGpsLocation {
  lat?: number;
  lng?: number;
  accuracyMeters?: number;
  capturedAt: string;
  source: 'gps' | 'unavailable';
  note?: string;
}

export interface AdminDeliveryProof {
  orderId: string;
  kind: 'photo' | 'video' | 'payment_proof' | 'failure_proof' | 'return_pickup_proof';
  url: string;
  capturedAt: string;
  note: string;
  location?: DeliveryGpsLocation;
}

export interface RiderPayoutConfig {
  perDeliveryRate: number;
  returnPickupRate: number;
  surgeTipsIncentives: number;
  fuelEvDeduction: number;
  tdsDeduction: number;
  penaltiesDeduction: number;
  returnReversalDeduction: number;
  bankSettledAmount?: number;
  bankSettlementRef?: string;
  bankSettledAt?: string;
}

export interface RiderSettlementSummary {
  deliveredCount: number;
  failedCount: number;
  returnPickupsCompleted?: number;
  pendingReturnPickupsCount?: number;
  cashInHandTotal: number;
  upiCollectedTotal: number;
  bankCollectedTotal: number;
  bankSettledTotal?: number;
  bankPendingTotal?: number;
  bankSettlementRef?: string;
  bankSettledAt?: string;
  prepaidCount: number;
  totalCollected: number;
  perDeliveryRate?: number;
  returnPickupRate?: number;
  baseDeliveryEarnings?: number;
  returnPickupEarnings?: number;
  surgeTipsIncentives?: number;
  fuelEvDeduction?: number;
  tdsDeduction?: number;
  penaltiesDeduction?: number;
  returnReversalDeduction?: number;
  returnReversalPending?: number;
  returnReversalApplied?: boolean;
  actualReversedRefundTotal?: number;
  actualReversedRefundCount?: number;
  actualReversedMissingProofCount?: number;
  pendingRefundReversalTotal?: number;
  actualReversedItems?: Array<{
    orderId: string;
    returnId: string;
    amount: number;
    proofCount: number;
    destination?: string;
    referenceId?: string;
    auditWarning?: string;
  }>;
  totalDeductions?: number;
  netEarnings?: number;
}

export type StaffPinStatus = 'PENDING_PIN' | 'ACTIVE' | 'REVOKED';

export interface AdminRider {
  riderId: string;
  name: string;
  phone: string;
  googleEmail?: string | null;
  city: string | null;
  pincode?: string | null;
  address?: string | null;
  vehicle: string;
  available: boolean;
  dutyStatus?: 'FREE' | 'BUSY';
  blocked: boolean;
  hasPin: boolean;
  pinStatus?: StaffPinStatus;
  mustChangePin?: boolean;
  pinUpdatedAt?: string;
  activeTaskCount?: number;
  maxBatchSize?: number;
  batchTripStarted?: boolean;
  activeBatchLabel?: string;
  baseLat?: number;
  baseLng?: number;
  baseCoordSource?: 'google_maps' | 'nominatim' | 'fallback' | 'gps';
  baseGeocodedAt?: string;
  settlement?: RiderSettlementSummary;
}

export interface AdminUserRecord {
  userId: string;
  role: 'seller' | 'delivery' | 'customer';
  name: string;
  contact: string;
  googleEmail?: string;
  city?: string | null;
  address?: string | null;
  blocked: boolean;
  deleted: boolean;
  archived?: boolean;
  flaggedReason?: string;
  hasPin: boolean;
  pinStatus?: StaffPinStatus;
  mustChangePin?: boolean;
  pinUpdatedAt?: string;
  createdAt: string;
}

export type LinkedAppKey = 'master_admin' | 'seller_app' | 'delivery_app' | 'customer_app';

export interface AdminLinkedApp {
  appKey: LinkedAppKey;
  label: string;
  description: string;
  launchUrl: string;
  tokenPreview: string;
  revoked: boolean;
  lastRotatedAt: string;
  lastHeartbeatAt?: string;
  heartbeatStatus?: 'live' | 'idle' | 'revoked';
  appVersion?: string;
  migrationVersion?: number;
}

export interface AdminSupportLog {
  id: string;
  channel: 'chat' | 'voice' | 'call' | 'order_alert' | 'privacy';
  subject: string;
  contact: string;
  status: 'open' | 'sent' | 'logged' | 'resolved';
  createdAt: string;
}

export interface AutonomousEngineState {
  active: boolean;
  autoDispatch: boolean;
  autoRelease: boolean;
  autoRetry: boolean;
  autoReconcile: boolean;
  selfHealing: boolean;
  fallbackAssignNoPin: boolean;
  lastSyncAt: string;
  queueCount: number;
  activeTaskCount: number;
  freeRiderCount: number;
  freeWithPinCount: number;
  freeNoPinNames: string[];
  exceptionCount: number;
  healedCountTotal: number;
  linkedAppsHealthy: number;
  linkedAppsTotal: number;
  linkedAppsConfigured?: number;
  linkedAppsLive?: number;
  linkedAppsIdle?: number;
  linkedAppsRevoked?: number;
}

export interface ServiceablePincodeEntry {
  pincode: string;
  city: string;
  addedAt: string;
}

export interface AdminDashboardPayload {
  commissionPct: number;
  deliveredPlatformCommission?: number;
  commissionAuditLog?: CommissionAuditEntry[];
  sandboxSimulationRuns?: DeliverySandboxSimulation[];
  submissions: AdminSellerSubmission[];
  offerRules: AdminOfferRule[];
  serviceablePincodes?: ServiceablePincodeEntry[];
  autoDispatch: boolean;
  autoDispatchSummary?: {
    enabled: boolean;
    lastRunAt: string | null;
    eligibleFreeCount: number;
    busyCount: number;
    pendingOrRevokedCount: number;
    waitingOrdersCount: number;
    waitingNoAreaMatchCount: number;
    lastDispatchedCount: number;
    lastRunNote?: string;
    maxBatchSize?: number;
    batchRadiusKm?: number;
    activeBatchesCount?: number;
    batchedStopsCount?: number;
    googleMapsConfigured?: boolean;
    distanceMode?: 'google_routes' | 'haversine';
  };
  riders: AdminRider[];
  orders: Array<{
    masterOrderId: string;
    customerName: string;
    customerEmail: string;
    addressLine: string;
    city: string;
    pincode: string;
    paymentMethod: PaymentMethod;
    paymentStatus: MasterOrder['paymentStatus'];
    status: OrderStatus;
    totalAmount: number;
    commissionAmount?: number;
    assignedRiderId?: string;
    assignedRiderName?: string;
    pickupRiderId?: string;
    pickupRiderName?: string;
    lockKey?: string;
    deliveredAt?: string;
    returnWindowExpiresAt?: string;
    returnWindowHoursLeft: number;
    returnEligible: boolean;
    deliveryNote?: string;
    deliveryLocation?: DeliveryGpsLocation;
    deliveryCollection?: DeliveryCollectionRecord;
    deliveryFailure?: DeliveryFailureRecord;
    returnRequest?: ReturnRequest;
    dispatchMatchBadge?: string;
    dispatchMatchReason?: string;
    dispatchMatchTier?: 'pin' | 'zone' | 'city' | 'area' | 'fifo' | 'unmatched';
    dispatchEligibleCount?: number;
    batchId?: string;
    batchLabel?: string;
    batchStopNumber?: number;
    batchStopCount?: number;
    batchClusterReason?: string;
    batchMaxSpreadKm?: number;
    batchDistanceSource?: 'google_routes' | 'haversine';
    batchTripStarted?: boolean;
    cancelledAt?: string;
    cancelledBy?: string;
    cancelReason?: string;
    codCollectionWaived?: boolean;
    refundReviewRequired?: boolean;
    refundReviewNote?: string;
    createdAt: string;
    items?: OrderItem[];
    netPaidAmount?: number;
    refundedAmount?: number;
    heldRefundAmount?: number;
    balanceAmount?: number;
    walletUsedAmount?: number;
    walletTxnId?: string;
    remainingPayableAmount?: number;
    walletRefundTxnId?: string;
    returnDecision?: ReturnFinalDecision;
    returnDecisionLabel?: string;
    replacementOrderRef?: string;
    proofs: AdminDeliveryProof[];
  }>;
  users: AdminUserRecord[];
  linkedApps: AdminLinkedApp[];
  orderAlertRecipient: string;
  orderAlertProviderConfigured: boolean;
  orderAlertSentCount: number;
  festivals: FestivalThemeDoc[];
  videos: VideoReelDoc[];
  supportLogs: AdminSupportLog[];
  returnsEligibleCount: number;
  returnsClosedCount: number;
  dispatchLocks: Array<{
    lockKey: string;
    kind: 'delivery' | 'return_pickup';
    entityId: string;
    orderId: string;
    riderId: string;
    riderName: string;
    assignedAt: string;
    leaseExpiresAt?: string;
  }>;
  dispatchConflicts?: DispatchOverrideConflict[];
  dispatchAuditFeed: Array<{
    id: string;
    event: 'LOCK_ACQUIRED' | 'LOCK_RELEASED' | 'LOCK_TIMEOUT' | 'RECONCILE_DELTA' | 'RETURN_AUTO_CLOSED';
    lockKey?: string;
    kind?: 'delivery' | 'return_pickup';
    entityId?: string;
    riderId?: string;
    riderName?: string;
    summary: string;
    createdAt: string;
  }>;
  closedReturnAudits: Array<{
    masterOrderId: string;
    returnId?: string;
    customerName: string;
    status: string;
    condition?: string;
    refundStatus?: string;
    pickupRiderId?: string;
    pickupRiderName?: string;
    closedAt?: string;
    riderPickupPayout?: number;
    reversePickupCost?: number;
    commissionReversed?: number;
    pickupProofCount?: number;
    pickupProofAuditWarning?: string;
    pickupGpsAuditWarning?: string;
    pickupLockReleasedAt?: string;
    auditNote: string;
  }>;
  sellerSettlements: Array<{
    sellerId: string;
    sellerName: string;
    blocked: boolean;
    orderCount: number;
    deliveredCount: number;
    grossTotal: number;
    commissionTotal: number;
    commissionReversedTotal?: number;
    reversePickupCostTotal?: number;
    netPayoutTotal: number;
    refundedCount: number;
    failedCount: number;
  }>;
  refundLedgerSummary?: {
    totalPendingPickup: number;
    totalEligible: number;
    totalInitiated: number;
    totalCompleted: number;
    totalHeld: number;
    prepaidRefunded: number;
    codRefunded: number;
    replacementCount: number;
    openCount: number;
    missingProofCount?: number;
    missingUtrCount?: number;
    entries?: Array<{
      masterOrderId: string;
      returnId: string;
      paymentMethod: PaymentMethod;
      refund_amount: number;
      destination: string;
      destinationMethod: RefundMethod | 'unset';
      upiId?: string;
      reference_id?: string;
      walletTxnId?: string;
      status: string;
      proofCount: number;
      auditWarning?: string;
      pickupRiderName?: string;
      processedAt?: string;
      decision?: ReturnFinalDecision;
      decisionLabel?: string;
    }>;
  };
  entityFinalDecisions?: Record<
    string,
    {
      decision: ReturnFinalDecision;
      label: string;
      returnId?: string;
      updatedAt?: string;
    }
  >;
  adminActionLogs?: AuditLog[];
  festivalKillSwitch?: boolean;
  appVersion?: string;
  migrationVersion?: number;
  engine: AutonomousEngineState;
}

/* -------------------------------------------------------------------------- */
/*  9. Connected Seller & Delivery Boy Portal Contracts                        */
/* -------------------------------------------------------------------------- */

export interface SellerPortalAccountOption {
  userId: string;
  name: string;
  blocked: boolean;
  hasPin: boolean;
}

export interface SellerScopedOrder {
  masterOrderId: string;
  sellerOrderId: string;
  customerCity: string;
  customerPincode: string;
  paymentMethod: PaymentMethod;
  paymentStatus: MasterOrder['paymentStatus'];
  collectedVia?: PaymentCollectionMethod;
  referenceId?: string;
  status: OrderStatus;
  subtotal: number;
  commissionAmount: number;
  netPayout: number;
  createdAt: string;
  deliveredAt?: string;
  returnEligible: boolean;
  returnWindowHoursLeft: number;
  returnClosed: boolean;
  returnStatus?: string;
  returnCondition?: ReturnPickupCondition;
  refundStatus?: ReturnRequest['refundStatus'];
  qcAuditFlag?: boolean;
  returnRequest?: ReturnRequest;
  netPaidAmount?: number;
  refundedAmount?: number;
  items: SellerOrder['items'];
}

export interface SellerSettlementSummary {
  cashTotal: number;
  upiTotal: number;
  bankTotal: number;
  prepaidTotal: number;
  deliveredCount: number;
  refundedCount: number;
  failedCount: number;
}

export interface SellerPortalDashboard {
  seller: {
    userId: string;
    name: string;
    contact: string;
  };
  mustChangePin?: boolean;
  commissionPct: number;
  settlement: SellerSettlementSummary;
  submissions: AdminSellerSubmission[];
  orders: SellerScopedOrder[];
}

export interface DeliveryPortalAccountOption {
  riderId: string;
  name: string;
  city: string;
  vehicle: string;
  blocked: boolean;
  hasPin: boolean;
}

export interface DeliveryPortalOrder {
  masterOrderId: string;
  customerName: string;
  customerPhone: string;
  addressLine: string;
  city: string;
  pincode: string;
  paymentMethod: PaymentMethod;
  paymentStatus: MasterOrder['paymentStatus'];
  status: OrderStatus;
  totalAmount: number;
  codAmountToCollect: number;
  createdAt: string;
  deliveredAt?: string;
  returnWindowEndsAt?: string;
  returnWindowExpiresAt?: string;
  returnEligible: boolean;
  returnWindowHoursLeft: number;
  deliveryNote?: string;
  deliveryLocation?: DeliveryGpsLocation;
  delivery_location?: DeliveryLocationRecord;
  riderLiveLocation?: RiderLiveLocation | null;
  approxDistanceMeters?: number | null;
  deliveryCollection?: DeliveryCollectionRecord;
  deliveryFailure?: DeliveryFailureRecord;
  returnRequest?: ReturnRequest;
  assignedRiderId?: string;
  pickupRiderId?: string;
  lockKey?: string;
  batchId?: string;
  batchLabel?: string;
  batchStopNumber?: number;
  batchStopCount?: number;
  batchClusterReason?: string;
  batchMaxSpreadKm?: number;
  batchDistanceSource?: 'google_routes' | 'haversine';
  batchTripStarted?: boolean;
  items?: OrderItem[];
  proofs: AdminDeliveryProof[];
}

export interface DispatchBatchRouteStop {
  stopNumber: number;
  kind: 'delivery' | 'return_pickup';
  orderId: string;
  returnId?: string;
  customerName: string;
  addressLine: string;
  city: string;
  pincode: string;
  lat?: number;
  lng?: number;
  approxDistanceKmFromPrev?: number;
  mapsUrl: string;
}

export interface DispatchBatchTrip {
  batchId: string;
  batchNumber: number;
  label: string;
  clusterReason: string;
  riderId: string;
  riderName: string;
  stopCount: number;
  maxBatchSize: number;
  deliveryCount: number;
  returnPickupCount: number;
  tripStarted: boolean;
  maxSpreadKm?: number;
  distanceSource?: 'google_routes' | 'haversine';
  googleMapsRouteUrl: string;
  stops: DispatchBatchRouteStop[];
}

export interface DeliveryPortalDashboard {
  rider: AdminRider;
  mustChangePin?: boolean;
  autoDispatch: boolean;
  settlement: RiderSettlementSummary;
  activeBatch?: DispatchBatchTrip | null;
  activeOrders: DeliveryPortalOrder[];
  deliveredOrders: DeliveryPortalOrder[];
  failedOrders: DeliveryPortalOrder[];
  activeReturnPickups: DeliveryPortalOrder[];
  completedReturnPickups: DeliveryPortalOrder[];
  failedReturnPickups: DeliveryPortalOrder[];
  riderLiveLocation?: RiderLiveLocation | null;
}
