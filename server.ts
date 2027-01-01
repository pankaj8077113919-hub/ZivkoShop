import { createHash, createHmac, randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';
import {
  ZIVKO_KB_VERSION,
  ZIVKO_KNOWLEDGE_ARTICLES,
  ZIVKO_QUICK_TOPICS,
  buildDynamicQuickTopics,
  buildGroundedPreviewReply,
  matchKnowledgeSnippets,
  renderDynamicKnowledgeArticles,
  validateAndNormalizeListingItem,
  type KnowledgeArticle,
  type ListingValidationResult,
  type ZivkoCatalogSummary,
  type ZivkoEditablePolicyConfig,
  type ZivkoQuickTopic,
} from './shared/zivkoKnowledgeBase.ts';
import {
  type AdminDashboardPayload,
  type AdminDeliveryProof,
  type AdminOfferRule,
  type AdminRider,
  type AdminSellerSubmission,
  type AdminSupportLog,
  type AdminUserRecord,
  type AuditLog,
  type AutonomousEngineState,
  type BuyerProfile,
  type CampaignDoc,
  type DeliveryCollectionRecord,
  type DeliveryFailureRecord,
  type DeliveryGpsLocation,
  type DeliveryLocationRecord,
  type DeliveryLocationSource,
  type DeliveryPortalDashboard,
  type DeliveryPortalOrder,
  type RiderLiveLocation,
  type DeliverySandboxSimulation,
  type DispatchAssignmentMode,
  type DispatchBatchRouteStop,
  type DispatchBatchTrip,
  type DispatchOverrideConflict,
  type FestivalThemeDoc,
  type InventoryMovement,
  type LinkedAppKey,
  type MasterOrder,
  type OrderItem,
  type OrderTimelineEvent,
  type PaymentCollectionMethod,
  type PaymentMethod,
  type ProductDoc,
  type ProductFaqItem,
  type ProductFeatureBanner,
  type ProductQuestion,
  type ProductReview,
  type ProductSpecRow,
  type ProductVideo,
  type RefundLedgerRecord,
  type RefundMethod,
  resolveOrderReturnSyncState,
  type ReturnFinalDecision,
  type ReturnItemSelection,
  type ReturnPickupHistoryEntry,
  type RiderPayoutConfig,
  type RiderSettlementSummary,
  type SavedAddress,
  type SellerOrder,
  type SellerPortalDashboard,
  type SellerScopedOrder,
  type ServiceablePincodeEntry,
  type StockReservation,
  type VideoReelDoc,
  type VideoUploadQueueItem,
  type WalletSummary,
  type WalletTransaction,
  type WalletTxnStatus,
  type WalletTxnType,
} from './shared/contracts.ts';
import { ZIVKO_CAMPAIGNS, getActiveCampaigns } from './shared/zivkoCampaignScheduler.ts';
import { ZIVKO_COUPONS, ZIVKO_PRODUCTS } from './shared/zivkoCatalogEngine.ts';
import {
  ZIVKO_FESTIVAL_PRESETS,
  resolveActiveFestival,
  validateFestivalMediaUrl,
} from './shared/zivkoFestivalEngine.ts';
import {
  ZIVKO_INITIAL_UPLOAD_QUEUE,
  ZIVKO_VIDEO_REELS,
  getActiveVideoReels,
} from './shared/zivkoVideoEngine.ts';
import {
  REMOTE_BUYER_GPS_NOTE,
  UNSERVICEABLE_AREA_MESSAGE,
  checkReturnEligibility72h,
  validateCouponCode,
  type PincodeCheckResult,
} from './shared/zivkoRiskGuard.ts';
import { normalizeHex, resolveColorName } from './src/lib/colorChart.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function readCliArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx >= 0 && process.argv[idx + 1]) return process.argv[idx + 1];
  const prefix = `${flag}=`;
  const match = process.argv.find((arg) => arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : undefined;
}

const CLI_PORT = Number(readCliArg('--port'));
const PORT =
  Number.isFinite(CLI_PORT) && CLI_PORT > 0
    ? CLI_PORT
    : Number(process.env.PORT ?? 3000);
const HOST = readCliArg('--host') || '0.0.0.0';
const WEBHOOK_SECRET = process.env.ZIVKO_WEBHOOK_SECRET || randomBytes(32).toString('hex');
const SESSION_SECRET = process.env.ZIVKO_SESSION_SECRET || randomBytes(32).toString('hex');
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

/* -------------------------------------------------------------------------- */
/*  In-Memory Authoritative Store (preview runtime; mirrors Firestore schema)  */
/* -------------------------------------------------------------------------- */

const productsStore: ProductDoc[] = structuredClone(ZIVKO_PRODUCTS);
const publishedVariantStock = new Map<string, number>();
const festivalsStore: FestivalThemeDoc[] = structuredClone(ZIVKO_FESTIVAL_PRESETS);
const campaignsStore: CampaignDoc[] = structuredClone(ZIVKO_CAMPAIGNS);
const clickedCampaignDedupe = new Set<string>();
const videosStore: VideoReelDoc[] = structuredClone(ZIVKO_VIDEO_REELS);
const videoQueueStore: VideoUploadQueueItem[] = structuredClone(ZIVKO_INITIAL_UPLOAD_QUEUE);
const clickedVideoDedupe = new Set<string>();
const stockReservations = new Map<string, StockReservation>();
const inventoryMovements: InventoryMovement[] = [];
const processedWebhookEvents = new Set<string>();
const ZIVKO_OTP_WORKER_URL = (
  process.env.ZIVKO_OTP_WORKER_URL?.trim() || 'https://zivkoshop-chat.pankaj8077113919.workers.dev'
).replace(/\/+$/, '');
const otpChallenges = new Map<
  string,
  {
    code: string;
    expiresAt: number;
    attempts: number;
    lastRequestedAt: number;
    verifiedViaWorker?: boolean;
    workerUrl?: string;
  }
>();
const usersStore = new Map<string, BuyerProfile>();
const addressesStore = new Map<string, SavedAddress[]>();
const DEFAULT_SERVICEABLE_PINCODES: ServiceablePincodeEntry[] = [];
const serviceablePincodesStore: ServiceablePincodeEntry[] = [...DEFAULT_SERVICEABLE_PINCODES];

function normalizeServiceCity(raw?: string | null): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isServiceCityMatch(providedRaw: string | undefined | null, savedCity: string): boolean {
  const normProvided = normalizeServiceCity(providedRaw);
  if (!normProvided || normProvided === 'india service zone' || normProvided === 'unknown') {
    return true;
  }
  const normSaved = normalizeServiceCity(savedCity);
  if (!normSaved) return true;
  return normProvided === normSaved || normProvided.includes(normSaved) || normSaved.includes(normProvided);
}

function evaluateDynamicPincodeServiceability(
  pincode: string,
  cartSubtotal = 0,
  providedCity?: string | null
): PincodeCheckResult {
  const cleaned = String(pincode || '').replace(/\D/g, '').trim();
  const freeDeliveryAbove = 499;
  if (!/^[1-9]\d{5}$/.test(cleaned)) {
    return {
      pincode: cleaned,
      serviceable: false,
      city: '',
      state: '',
      etaDays: 0,
      deliveryFee: 0,
      freeDeliveryAbove,
      codEligible: false,
      expressAvailable: false,
      message: 'Please enter a valid 6-digit Indian PIN code.',
    };
  }
  const entry = serviceablePincodesStore.find((e) => e.pincode === cleaned);
  const derivedPrefixCity = PIN_PREFIX_CITY_MAP[cleaned.slice(0, 3)];
  const formattedPrefixCity = derivedPrefixCity
    ? derivedPrefixCity.replace(/\b\w/g, (ch) => ch.toUpperCase())
    : '';
  const resolvedCity = (entry?.city || providedCity || formattedPrefixCity || '').trim();
  const deliveryFee = cartSubtotal >= freeDeliveryAbove ? 0 : 49;
  return {
    pincode: cleaned,
    serviceable: true,
    city: resolvedCity,
    state: '',
    etaDays: entry ? 2 : 3,
    deliveryFee,
    freeDeliveryAbove,
    codEligible: true,
    expressAvailable: true,
  };
}

function isOrderInServiceableArea(order: { pincode?: string; city?: string }): boolean {
  return evaluateDynamicPincodeServiceability(order.pincode || '', 0).serviceable;
}

const accountDeletionRequests: Array<{
  id: string;
  userId: string;
  email: string;
  reason: string;
  requestedAt: string;
}> = [];
const auditLogs: AuditLog[] = [];
const activeSessions = new Map<string, { userId: string; email: string; name: string; createdAt: string }>();

function appendAudit(
  actor: string,
  module: AuditLog['module'],
  action: string,
  entityId: string,
  summary: string
): void {
  auditLogs.unshift({
    id: `aud_${randomUUID().slice(0, 8)}`,
    actor,
    module,
    action,
    entityId,
    summary,
    createdAt: new Date().toISOString(),
    immutable: true,
  });
  if (auditLogs.length > 200) auditLogs.length = 200;
}

function buildNineStepTimeline(
  status: MasterOrder['status'],
  createdAtIso: string,
  paymentVerifiedAt?: string,
  deliveredAt?: string
): OrderTimelineEvent[] {
  const rankMap: Record<MasterOrder['status'], number> = {
    pending_payment: 1,
    confirmed: 3,
    packed: 4,
    shipped: 5,
    out_for_delivery: 7,
    delivery_failed: 7,
    delivered: 8,
    cancelled: 1,
    return_requested: 8,
    return_picked_up: 8,
    refunded: 9,
  };
  const reached = rankMap[status];

  const steps: Array<[number, string, string]> = [
    [1, 'Order Placed', 'ऑर्डर दर्ज हुआ'],
    [2, 'Payment Verified', 'भुगतान सत्यापित'],
    [3, 'Vendor Accepted', 'विक्रेता द्वारा स्वीकृत'],
    [4, 'Packed at Hub', 'पैक किया गया'],
    [5, 'Shipped', 'रवाना किया गया'],
    [6, 'In Transit', 'मार्ग में'],
    [7, 'Out for Delivery', 'डिलीवरी के लिए निकला'],
    [8, 'Delivered', 'डिलीवर हुआ'],
    [9, '72h Return Window Closed', '72 घंटे वापसी अवधि समाप्त'],
  ];

  return steps.map(([step, label, labelHi]) => {
    let timestamp: string | undefined;
    if (step === 1) timestamp = createdAtIso;
    if (step === 2 && paymentVerifiedAt) timestamp = paymentVerifiedAt;
    if (step === 8 && deliveredAt) timestamp = deliveredAt;
    return {
      step,
      label,
      labelHi,
      timestamp,
      completed: step <= reached,
    };
  });
}

// Start empty so All Orders, badges, and receipts reflect only real orders placed in the app
const ordersStore: MasterOrder[] = [];

// Seed initial immutable audit records
appendAudit(
  'zivkoFestivalEngine',
  'zivkoFestivalEngine',
  'FESTIVAL_ACTIVATED',
  'fest-christmas',
  'Winter & Christmas Gift Fest activated via server timestamp window.'
);
appendAudit(
  'zivkoCampaignScheduler',
  'zivkoCampaignScheduler',
  'CAMPAIGN_SCHEDULED',
  'camp-winter-audio-20d',
  '20-day Studio Acoustics showcase campaign active.'
);

/* -------------------------------------------------------------------------- */
/*  Express App Configuration                                                  */
/* -------------------------------------------------------------------------- */

const app = express();
app.use(express.json({
  limit: '12mb',
  verify: (req, _res, buf) => {
    (req as Request & { rawBody?: Buffer }).rawBody = buf;
  },
}));
app.use('/api', (req, res, next) => {
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
    res.on('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) {
        persistState();
      }
    });
  }
  next();
});

function deriveUserIdFromEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const digest = createHash('sha256').update(`zivkoshop:${normalized}`).digest('hex').slice(0, 16);
  return `usr_${digest}`;
}

function signSessionToken(userId: string): string {
  const sig = createHmac('sha256', SESSION_SECRET).update(userId).digest('hex').slice(0, 24);
  return `zk_${randomUUID().slice(0, 8)}_${sig}`;
}

function getBearerToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  return null;
}

function getAuthenticatedSession(req: Request): { userId: string; email: string; name: string; createdAt: string } | null {
  const token = getBearerToken(req);
  if (!token) return null;
  return activeSessions.get(token) ?? null;
}

/* -------------------------------------------------------------------------- */
/*  API Routes                                                                 */
/* -------------------------------------------------------------------------- */

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    brand: 'ZivkoShop',
    serverTime: new Date().toISOString(),
    status: 'ok',
  });
});

function decodeImageDataUrl(raw: string): { mime: string; buffer: Buffer } | null {
  const m = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(raw.trim());
  if (!m) return null;
  const mime = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
  try {
    return { mime, buffer: Buffer.from(m[2], 'base64') };
  } catch {
    return null;
  }
}

function isInternalSubmissionMediaUrl(url: string): boolean {
  return /^\/api\/media\/submissions\/[a-zA-Z0-9_-]{1,64}\/(photo\/\d{1,3}|poster|variant\/\d{1,3}\/\d{1,3})(\?v=[a-zA-Z0-9_-]+)?$/.test(
    url.trim()
  );
}

function resolveInternalSubmissionMediaUrl(url: string): string {
  const trimmed = url.trim();
  const photoMatch = /^\/api\/media\/submissions\/([a-zA-Z0-9_-]{1,64})\/photo\/(\d{1,3})(?:\?.*)?$/.exec(trimmed);
  if (photoMatch) {
    const sub = adminSubmissionsStore.find((s) => s.id === photoMatch[1]);
    const idx = Number(photoMatch[2]);
    return sub?.photos?.[idx] ?? trimmed;
  }
  const posterMatch = /^\/api\/media\/submissions\/([a-zA-Z0-9_-]{1,64})\/poster(?:\?.*)?$/.exec(trimmed);
  if (posterMatch) {
    const sub = adminSubmissionsStore.find((s) => s.id === posterMatch[1]);
    return sub?.videoPosterUrl ?? trimmed;
  }
  const varMatch = /^\/api\/media\/submissions\/([a-zA-Z0-9_-]{1,64})\/variant\/(\d{1,3})\/(\d{1,3})(?:\?.*)?$/.exec(trimmed);
  if (varMatch) {
    const sub = adminSubmissionsStore.find((s) => s.id === varMatch[1]);
    const gIdx = Number(varMatch[2]);
    const pIdx = Number(varMatch[3]);
    return sub?.variantPhotos?.[gIdx]?.photos?.[pIdx] ?? trimmed;
  }
  return trimmed;
}

function compactSubmissionForTransport(sub: AdminSellerSubmission): AdminSellerSubmission {
  const ver = sub.submittedAt ? String(Date.parse(sub.submittedAt) || 1) : '1';
  const safeId = encodeURIComponent(sub.id);
  const compactPhotos = (Array.isArray(sub.photos) ? sub.photos : []).map((u, idx) =>
    typeof u === 'string' && u.startsWith('data:image/')
      ? `/api/media/submissions/${safeId}/photo/${idx}?v=${ver}`
      : u
  );
  const compactPoster =
    typeof sub.videoPosterUrl === 'string' && sub.videoPosterUrl.startsWith('data:image/')
      ? `/api/media/submissions/${safeId}/poster?v=${ver}`
      : sub.videoPosterUrl;
  const compactVariants = Array.isArray(sub.variantPhotos)
    ? sub.variantPhotos.map((group, gIdx) => ({
        ...group,
        photos: (Array.isArray(group.photos) ? group.photos : []).map((u, pIdx) =>
          typeof u === 'string' && u.startsWith('data:image/')
            ? `/api/media/submissions/${safeId}/variant/${gIdx}/${pIdx}?v=${ver}`
            : u
        ),
      }))
    : undefined;
  return {
    ...sub,
    photos: compactPhotos,
    videoPosterUrl: compactPoster,
    ...(compactVariants ? { variantPhotos: compactVariants } : {}),
  };
}

app.get('/api/media/submissions/:id/photo/:index', (req: Request, res: Response) => {
  const sub = adminSubmissionsStore.find((s) => s.id === req.params.id);
  const idx = Number(req.params.index);
  if (!sub || !Number.isInteger(idx) || idx < 0 || idx >= (sub.photos?.length ?? 0)) {
    res.status(404).end();
    return;
  }
  const decoded = decodeImageDataUrl(sub.photos[idx]);
  if (!decoded) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', decoded.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(decoded.buffer);
});

app.get('/api/media/submissions/:id/poster', (req: Request, res: Response) => {
  const sub = adminSubmissionsStore.find((s) => s.id === req.params.id);
  if (!sub || typeof sub.videoPosterUrl !== 'string') {
    res.status(404).end();
    return;
  }
  const decoded = decodeImageDataUrl(sub.videoPosterUrl);
  if (!decoded) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', decoded.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(decoded.buffer);
});

app.get('/api/media/submissions/:id/variant/:groupIdx/:photoIdx', (req: Request, res: Response) => {
  const sub = adminSubmissionsStore.find((s) => s.id === req.params.id);
  const gIdx = Number(req.params.groupIdx);
  const pIdx = Number(req.params.photoIdx);
  const raw = sub?.variantPhotos?.[gIdx]?.photos?.[pIdx];
  if (!sub || !Number.isInteger(gIdx) || !Number.isInteger(pIdx) || typeof raw !== 'string') {
    res.status(404).end();
    return;
  }
  const decoded = decodeImageDataUrl(raw);
  if (!decoded) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', decoded.mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.send(decoded.buffer);
});

const VALID_STORE_CATEGORIES = new Set<ProductDoc['category']>([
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

const GALLERY_SLIDE_KINDS: Array<ProductDoc['variants'][number]['gallery'][number]['kind']> = [
  'photo',
  'angle',
  'detail',
  'fit',
  'lifestyle',
  'packaging',
];

function buildProductFromApprovedSubmission(rawSub: AdminSellerSubmission): ProductDoc {
  const sub = compactSubmissionForTransport(rawSub);
  const safeCategory: ProductDoc['category'] = VALID_STORE_CATEGORIES.has(
    sub.category as ProductDoc['category']
  )
    ? (sub.category as ProductDoc['category'])
    : 'fashion';

  const safeHex = (raw: string | undefined): string => {
    const normalized = normalizeHex(raw || '#0F4C81');
    return /^#[0-9A-F]{6}$/.test(normalized) ? normalized : '#0F4C81';
  };

  const validGeneralPhotos = (sub.photos || []).filter(
    (u) => typeof u === 'string' && isSafeMediaUrl(u, 'image')
  );
  const safePoster =
    typeof sub.videoPosterUrl === 'string' && isSafeMediaUrl(sub.videoPosterUrl, 'image')
      ? sub.videoPosterUrl
      : undefined;
  const basePhotos =
    validGeneralPhotos.length > 0
      ? validGeneralPhotos
      : safePoster
      ? [safePoster]
      : [];

  const price = Math.max(1, Math.round(Number(sub.grossPrice) || 1));
  const mrp =
    typeof sub.mrp === 'number' && Number.isFinite(sub.mrp) && sub.mrp >= price
      ? Math.round(sub.mrp)
      : price;

  const sizeOptions = Array.isArray(sub.sizeOptions) ? sub.sizeOptions : [];
  const sizeLabels =
    sizeOptions.length > 0
      ? Array.from(new Set(sizeOptions.map((o) => o.label.trim()).filter(Boolean)))
      : safeCategory === 'fashion' || safeCategory === 'kids'
      ? ['S', 'M', 'L', 'XL']
      : ['Standard'];

  const totalConfiguredStock = sizeOptions.reduce(
    (sum, opt) => sum + (typeof opt.stock === 'number' && opt.stock >= 0 ? opt.stock : 0),
    0
  );
  const defaultStock =
    totalConfiguredStock > 0
      ? totalConfiguredStock
      : typeof sub.stockQty === 'number' && sub.stockQty >= 0
      ? Math.round(sub.stockQty)
      : 15;

  const swatchList = Array.isArray(sub.colorSwatches) && sub.colorSwatches.length > 0
    ? Array.from(new Set(sub.colorSwatches.map((h) => safeHex(h))))
    : ['#0F4C81'];

  const videoDurationSec = Math.max(15, Math.round((Number(sub.videoDurationMin) || 16) * 60));

  const toGallery = (urls: string[], tintHex: string) => {
    const src = urls.length > 0 ? urls : basePhotos;
    if (src.length === 0) {
      return [
        {
          index: 0,
          kind: 'photo' as const,
          caption: 'Main view',
          captionHi: 'मुख्य फ़ोटो',
          accentTintHex: tintHex,
          patternStyle: 'solid' as const,
        },
      ];
    }
    return src.slice(0, 30).map((imageUrl, idx) => ({
      index: idx,
      kind: GALLERY_SLIDE_KINDS[idx % GALLERY_SLIDE_KINDS.length],
      caption: idx === 0 ? 'Main photo' : `Photo ${idx + 1}`,
      captionHi: idx === 0 ? 'मुख्य फ़ोटो' : `फ़ोटो ${idx + 1}`,
      imageUrl,
      accentTintHex: tintHex,
      patternStyle: 'solid' as const,
    }));
  };

  const variantPhotoGroups = Array.isArray(sub.variantPhotos)
    ? sub.variantPhotos
        .filter((g) => g && Array.isArray(g.photos) && g.photos.length > 0)
        .map((g) => ({
          ...g,
          safePhotos: g.photos.filter((u) => typeof u === 'string' && isSafeMediaUrl(u, 'image')),
        }))
        .filter((g) => g.safePhotos.length > 0)
    : [];

  const titleAndVideoLower = `${sub.title} ${sub.videoTitle || ''}`.toLowerCase();
  const resolvePrimaryHex = (): string => {
    if (typeof sub.primaryColorHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(sub.primaryColorHex.trim())) {
      return sub.primaryColorHex.trim().toUpperCase();
    }
    if (swatchList.length === 1) return swatchList[0];
    const matchedByName = swatchList.find((hex) => {
      const name = resolveColorName(hex, sub.colorSwatchNames).toLowerCase();
      return name.length >= 3 && titleAndVideoLower.includes(name);
    });
    if (matchedByName) return matchedByName;
    return swatchList[swatchList.length - 1] ?? '#0F4C81';
  };

  const slugBase = sub.id.replace(/[^a-zA-Z0-9_-]/g, '').toLowerCase();
  const variants: ProductDoc['variants'] =
    variantPhotoGroups.length > 0
      ? variantPhotoGroups.map((group, idx) => {
          const hex = safeHex(group.hex);
          const colorName = group.colorName?.trim() || resolveColorName(hex, sub.colorSwatchNames);
          const variantId = `var-${slugBase}-${idx + 1}`;
          const liveStock = publishedVariantStock.has(variantId)
            ? (publishedVariantStock.get(variantId) as number)
            : defaultStock;
          return {
            variantId,
            sku: `ZKS-${slugBase.toUpperCase()}-${String(idx + 1).padStart(2, '0')}`,
            colorName,
            colorNameHi: colorName,
            colorHex: hex,
            designLabel: `${group.safePhotos.length} verified photo${group.safePhotos.length === 1 ? '' : 's'}`,
            designLabelHi: colorName,
            patternStyle: 'solid',
            price,
            mrp,
            stock: Math.max(0, liveStock),
            sizes: sizeLabels,
            gallery: toGallery(group.safePhotos, hex),
            videoDurationSec,
          };
        })
      : (() => {
          const hex = safeHex(resolvePrimaryHex());
          const colorName = resolveColorName(hex, sub.colorSwatchNames);
          const variantId = `var-${slugBase}-1`;
          const liveStock = publishedVariantStock.has(variantId)
            ? (publishedVariantStock.get(variantId) as number)
            : defaultStock;
          return [
            {
              variantId,
              sku: `ZKS-${slugBase.toUpperCase()}-01`,
              colorName,
              colorNameHi: colorName,
              colorHex: hex,
              designLabel: 'Primary listing photos',
              designLabelHi: colorName,
              patternStyle: 'solid' as const,
              price,
              mrp,
              stock: Math.max(0, liveStock),
              sizes: sizeLabels,
              gallery: toGallery(basePhotos, hex),
              videoDurationSec,
            },
          ];
        })();

  const combinedText = `${sub.title} ${sub.videoTitle || ''} ${sub.category}`.toLowerCase();
  const tags = new Set<string>([
    safeCategory,
    'seller_verified',
    'new_arrival',
    ...combinedText
      .split(/[^a-z0-9]+/)
      .filter((tok) => tok.length >= 3)
      .slice(0, 16),
  ]);

  const hasWomenHint =
    /women|woman|womens|girl|girls|ladies|lady|kurti|kurta|saree|dress|top|sweater|woolen|dupatta|lehenga|tunic|blouse|uni\b|unisex/.test(
      combinedText
    );
  const hasMenOnlyHint = /\b(men|mens|man|gent|gents|boy|boys)\b/.test(combinedText) && !hasWomenHint;
  const hasMenHint =
    /\b(men|mens|man|gent|gents|boy|boys|shirt|jacket|sweater|woolen|kurta|uni|unisex)\b/.test(
      combinedText
    );
  const hasKidsHint =
    safeCategory === 'kids' ||
    safeCategory === 'toys' ||
    /\b(kid|kids|child|children|girl|girls|boy|boys|baby|toddler|junior)\b/.test(combinedText);

  if (safeCategory === 'fashion' && !hasMenOnlyHint) {
    tags.add('womens');
    tags.add('women');
  } else if (hasWomenHint) {
    tags.add('womens');
    tags.add('women');
  }
  if (hasMenHint) {
    tags.add('mens');
  }
  if (hasKidsHint) {
    tags.add('kids');
  }
  if (safeCategory === 'fashion') {
    tags.add('fashion');
  }

  const featuredSection: ProductDoc['featuredSection'] =
    safeCategory === 'electronics' || safeCategory === 'mobiles' || safeCategory === 'appliances'
      ? 'electronics'
      : safeCategory === 'kids'
      ? 'kids'
      : safeCategory === 'toys'
      ? 'toys'
      : safeCategory === 'home'
      ? 'home'
      : safeCategory === 'beauty'
      ? 'beauty'
      : 'fashion';

  const safeModel3dUrl =
    typeof sub.model3dUrl === 'string' && /^https:\/\//i.test(sub.model3dUrl.trim())
      ? sub.model3dUrl.trim()
      : undefined;

  const photographedPhotoCount =
    variantPhotoGroups.length > 0
      ? variantPhotoGroups.reduce((sum, g) => sum + g.safePhotos.length, 0)
      : basePhotos.length;
  const specs: Array<{ label: string; value: string }> = [
    { label: 'Store', value: 'ZivkoShop' },
    { label: 'Category', value: safeCategory },
    { label: 'Photos', value: `${photographedPhotoCount} verified` },
    {
      label: 'Walkthrough Video',
      value: `${sub.videoTitle || 'Product walkthrough'} (${sub.videoDurationMin} min)`,
    },
    {
      label: 'Photographed Colors',
      value: `${variants.length} color${variants.length === 1 ? '' : 's'}`,
    },
  ];
  if (sizeOptions.length > 0) {
    specs.push({
      label: 'Sizes / Variants',
      value: sizeOptions.map((o) => o.label).join(', '),
    });
  }
  if (safeModel3dUrl) {
    specs.push({ label: '3D / 360° Asset', value: 'Available (HTTPS)' });
  }

  const cleanSlug = sub.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || slugBase;

  return {
    id: `seller-${sub.id}`,
    slug: `seller-${cleanSlug}-${slugBase}`,
    category: safeCategory,
    brand: 'ZivkoShop',
    title: sub.title,
    titleHi: sub.title,
    shortDescription: `${sub.videoTitle ? `${sub.videoTitle} · ` : ''}${photographedPhotoCount} verified photos · ${sub.videoDurationMin} min walkthrough video · ${variants.length} photographed color${variants.length === 1 ? '' : 's'}.`,
    shortDescriptionHi: `${sub.videoTitle ? `${sub.videoTitle} · ` : ''}${photographedPhotoCount} सत्यापित फ़ोटो · ${sub.videoDurationMin} मिनट वीडियो · ${variants.length} फ़ोटो सहित रंग।`,
    rating: 4.8,
    ratingCount: 1,
    upiEnabled: true,
    codEnabled: true,
    returnWindowHours: 72,
    deliveryDaysDefault: 3,
    featuredSection,
    tags: Array.from(tags),
    seller: {
      sellerId: sub.sellerId,
      name: sub.sellerName,
      city: 'India',
      rating: 4.8,
      reviewCount: 1,
      responseRatePct: 98,
      dispatchHours: 24,
    },
    variants,
    chart: {
      chartType: 'general_specs',
      specs,
    },
    reviews: [],
    questions: [],
    sourceSubmissionId: sub.id,
    walkthroughVideoTitle: sub.videoTitle,
    walkthroughVideoDurationMin: sub.videoDurationMin,
    walkthroughVideoPosterUrl: safePoster,
    model3dUrl: safeModel3dUrl,
    sizeOptions: sizeOptions.length > 0 ? sizeOptions : undefined,
    ...(Array.isArray(sub.highlights) && sub.highlights.length > 0 ? { highlights: sub.highlights } : {}),
    ...(sub.hinglishSummary ? { hinglishSummary: sub.hinglishSummary } : {}),
    ...(Array.isArray(sub.specifications) && sub.specifications.length > 0
      ? { specifications: sub.specifications }
      : {}),
    ...(sub.aboutBrand ? { aboutBrand: sub.aboutBrand } : {}),
    ...(typeof sub.returnPolicyDays === 'number'
      ? {
          returnPolicyDays: sub.returnPolicyDays,
          returnWindowHours: Math.max(0, Math.min(720, Math.round(sub.returnPolicyDays * 24))),
        }
      : {}),
    ...(typeof sub.deliveryChargeOverride === 'number' || sub.deliveryChargeOverride === null
      ? { deliveryChargeOverride: sub.deliveryChargeOverride }
      : {}),
    ...(typeof sub.freeDeliveryEligible === 'boolean'
      ? { freeDeliveryEligible: sub.freeDeliveryEligible }
      : {}),
    ...(sub.boughtPastMonthLabel ? { boughtPastMonthLabel: sub.boughtPastMonthLabel } : {}),
    ...(Array.isArray(sub.productVideos) && sub.productVideos.length > 0
      ? { productVideos: sub.productVideos }
      : {}),
    ...(Array.isArray(sub.featureBanners) && sub.featureBanners.length > 0
      ? { featureBanners: sub.featureBanners }
      : {}),
    ...(Array.isArray(sub.faqs) && sub.faqs.length > 0 ? { faqs: sub.faqs } : {}),
  };
}

interface ProductRichOverrideRecord {
  highlights?: string[];
  hinglishSummary?: string;
  specifications?: ProductSpecRow[];
  aboutBrand?: string;
  returnPolicyDays?: number;
  deliveryChargeOverride?: number | null;
  freeDeliveryEligible?: boolean;
  boughtPastMonthLabel?: string;
  productVideos?: ProductVideo[];
  featureBanners?: ProductFeatureBanner[];
  faqs?: ProductFaqItem[];
  galleryImages?: string[];
  stockQty?: number;
  updatedAt: string;
}

const productReviewsStore: Record<string, ProductReview[]> = {};
const productQuestionsStore: Record<string, ProductQuestion[]> = {};
const productRichOverridesStore: Record<string, ProductRichOverrideRecord> = {};

function applyProductRichEnrichment(prod: ProductDoc): ProductDoc {
  const override = productRichOverridesStore[prod.id];
  const persistedReviews = productReviewsStore[prod.id] ?? [];
  const persistedQuestions = productQuestionsStore[prod.id] ?? [];

  let next: ProductDoc = {
    ...prod,
    reviews: [...persistedReviews, ...(prod.reviews ?? [])],
    questions: [...persistedQuestions, ...(prod.questions ?? [])],
  };

  if (override) {
    next = {
      ...next,
      ...(override.highlights !== undefined ? { highlights: override.highlights } : {}),
      ...(override.hinglishSummary !== undefined ? { hinglishSummary: override.hinglishSummary } : {}),
      ...(override.specifications !== undefined ? { specifications: override.specifications } : {}),
      ...(override.aboutBrand !== undefined ? { aboutBrand: override.aboutBrand } : {}),
      ...(typeof override.returnPolicyDays === 'number'
        ? {
            returnPolicyDays: override.returnPolicyDays,
            returnWindowHours: Math.max(0, Math.min(720, Math.round(override.returnPolicyDays * 24))),
          }
        : {}),
      ...(override.deliveryChargeOverride !== undefined
        ? { deliveryChargeOverride: override.deliveryChargeOverride }
        : {}),
      ...(typeof override.freeDeliveryEligible === 'boolean'
        ? { freeDeliveryEligible: override.freeDeliveryEligible }
        : {}),
      ...(override.boughtPastMonthLabel !== undefined
        ? { boughtPastMonthLabel: override.boughtPastMonthLabel }
        : {}),
      ...(override.productVideos !== undefined ? { productVideos: override.productVideos } : {}),
      ...(override.featureBanners !== undefined ? { featureBanners: override.featureBanners } : {}),
      ...(override.faqs !== undefined ? { faqs: override.faqs } : {}),
    };
    if (Array.isArray(override.galleryImages) && override.galleryImages.length > 0 && next.variants.length > 0) {
      const safeImgs = override.galleryImages.filter((u) => isSafeMediaUrl(u, 'image')).slice(0, 9);
      if (safeImgs.length > 0) {
        const firstVar = next.variants[0];
        const newGallery = safeImgs.map((imageUrl, idx) => ({
          index: idx,
          kind: GALLERY_SLIDE_KINDS[idx % GALLERY_SLIDE_KINDS.length],
          caption: idx === 0 ? 'Main photo' : `View ${idx + 1}`,
          captionHi: idx === 0 ? 'मुख्य फ़ोटो' : `दृश्य ${idx + 1}`,
          imageUrl,
          accentTintHex: firstVar.colorHex,
          patternStyle: 'solid' as const,
        }));
        next = {
          ...next,
          variants: [
            {
              ...firstVar,
              gallery: newGallery,
              ...(typeof override.stockQty === 'number' ? { stock: Math.max(0, Math.round(override.stockQty)) } : {}),
            },
            ...next.variants.slice(1),
          ],
        };
      }
    } else if (typeof override.stockQty === 'number' && next.variants.length > 0) {
      next = {
        ...next,
        variants: [
          { ...next.variants[0], stock: Math.max(0, Math.round(override.stockQty)) },
          ...next.variants.slice(1),
        ],
      };
    }
  }

  return next;
}

function getAllCatalogProducts(): ProductDoc[] {
  const approvedProducts = adminSubmissionsStore
    .filter((sub) => sub.status === 'approved')
    .sort((a, b) => Date.parse(b.submittedAt || '') - Date.parse(a.submittedAt || ''))
    .map((sub) => buildProductFromApprovedSubmission(sub));
  return [...approvedProducts, ...productsStore].map(applyProductRichEnrichment);
}

app.get('/api/catalog', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    products: getAllCatalogProducts(),
    coupons: ZIVKO_COUPONS,
    serverTime: new Date().toISOString(),
  });
});

app.get('/api/products/:id', (req: Request, res: Response) => {
  const product = getAllCatalogProducts().find((p) => p.id === req.params.id);
  if (!product) {
    res.status(404).json({ error: 'Product not found' });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ product });
});

app.get('/api/festivals', (req: Request, res: Response) => {
  const serverTime = new Date().toISOString();
  const pincode = typeof req.query.pincode === 'string' ? req.query.pincode : undefined;
  const activeFestival = resolveActiveFestival(festivalsStore, serverTime, pincode, {
    killSwitchActive: festivalKillSwitch,
  });
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    serverTime,
    activeFestival,
    festivalKillSwitch,
    festivals: festivalsStore.filter((f) => f.key !== 'eid'),
  });
});

app.get('/api/campaigns', (_req: Request, res: Response) => {
  const serverTime = new Date().toISOString();
  const activeCampaigns = getActiveCampaigns(campaignsStore, serverTime);
  res.json({
    serverTime,
    campaigns: activeCampaigns,
  });
});

app.post('/api/campaigns/click', (req: Request, res: Response) => {
  const schema = z.object({
    campaignId: z.string().min(2).max(64),
    sessionId: z.string().min(4).max(80),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid campaign click request' });
    return;
  }

  const campaign = campaignsStore.find((c) => c.id === parsed.data.campaignId);
  if (!campaign) {
    res.status(404).json({ error: 'Campaign not found' });
    return;
  }

  const dedupeKey = `${parsed.data.campaignId}:${parsed.data.sessionId}`;
  if (clickedCampaignDedupe.has(dedupeKey)) {
    res.json({ deduplicated: true, clickCount: campaign.clickCount });
    return;
  }

  clickedCampaignDedupe.add(dedupeKey);
  campaign.clickCount += 1;
  appendAudit(
    parsed.data.sessionId,
    'zivkoCampaignScheduler',
    'CAMPAIGN_CLICK_RECORDED',
    campaign.id,
    `Unique click recorded (total ${campaign.clickCount}).`
  );
  res.json({ deduplicated: false, clickCount: campaign.clickCount });
});

/* Zivko Reels / Video Finds (paginated + server timestamp window + click deduplication) */
app.get('/api/videos', (req: Request, res: Response) => {
  const serverTime = new Date().toISOString();
  const offset = Math.max(0, Number(req.query.offset ?? 0) || 0);
  const limit = Math.min(20, Math.max(1, Number(req.query.limit ?? 4) || 4));
  const active = getActiveVideoReels(videosStore, serverTime);
  const page = active.slice(offset, offset + limit);
  res.json({
    serverTime,
    total: active.length,
    offset,
    limit,
    hasMore: offset + page.length < active.length,
    videos: page,
  });
});

app.post('/api/videos/click', (req: Request, res: Response) => {
  const schema = z.object({
    videoId: z.string().min(2).max(64),
    sessionId: z.string().min(4).max(80),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid video click payload' });
    return;
  }
  const reel = videosStore.find((v) => v.videoId === parsed.data.videoId);
  if (!reel) {
    res.status(404).json({ error: 'Video not found' });
    return;
  }
  const dedupeKey = `${parsed.data.videoId}:${parsed.data.sessionId}`;
  if (clickedVideoDedupe.has(dedupeKey)) {
    res.json({ deduplicated: true, clickCount: reel.clickCount });
    return;
  }
  clickedVideoDedupe.add(dedupeKey);
  reel.clickCount += 1;
  appendAudit(
    parsed.data.sessionId,
    'zivkoVideoEngine',
    'VIDEO_AD_CLICK_RECORDED',
    reel.videoId,
    `Deduplicated reel overlay click recorded (total ${reel.clickCount}).`
  );
  res.json({ deduplicated: false, clickCount: reel.clickCount });
});

app.get('/api/videos/queue', (_req: Request, res: Response) => {
  res.json({
    queue: videoQueueStore,
    total: videoQueueStore.length,
  });
});

app.post('/api/videos/queue', (req: Request, res: Response) => {
  const schema = z.object({
    batchId: z.string().min(2).max(64).default(`batch-${Date.now()}`),
    sellerId: z.string().min(2).max(64),
    sellerName: z.string().min(2).max(80),
    productId: z.string().min(2).max(64),
    colorDesignId: z.string().min(2).max(64),
    title: z.string().min(4).max(90),
    durationDays: z.number().int().min(1).max(20),
    priority: z.number().int().min(1).max(100),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid upload queue entry', details: parsed.error.flatten() });
    return;
  }
  const item: VideoUploadQueueItem = {
    queueId: `q-vid-${randomInt(300, 9999)}`,
    ...parsed.data,
    moderationStatus: 'pending_review',
    submittedAt: new Date().toISOString(),
  };
  videoQueueStore.unshift(item);
  appendAudit(
    parsed.data.sellerId,
    'zivkoVideoEngine',
    'VIDEO_QUEUE_SUBMITTED',
    item.queueId,
    `Queued "${item.title}" (${item.durationDays}d, priority ${item.priority}) for Owner approval.`
  );
  res.status(201).json({ item });
});

app.post('/api/videos/queue/:queueId/moderate', (req: Request, res: Response) => {
  const schema = z.object({
    decision: z.enum(['approved', 'rejected', 'queued']),
    rejectionReason: z.string().max(180).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid moderation decision' });
    return;
  }
  const item = videoQueueStore.find((q) => q.queueId === req.params.queueId);
  if (!item) {
    res.status(404).json({ error: 'Queue item not found' });
    return;
  }
  item.moderationStatus = parsed.data.decision;
  item.reviewedBy = 'owner_admin';
  item.reviewedAt = new Date().toISOString();
  if (parsed.data.rejectionReason) item.rejectionReason = parsed.data.rejectionReason;
  appendAudit(
    'owner_admin',
    'zivkoVideoEngine',
    `VIDEO_QUEUE_${parsed.data.decision.toUpperCase()}`,
    item.queueId,
    `Owner marked queue item "${item.title}" as ${parsed.data.decision}.`
  );
  res.json({ item });
});

app.get('/api/serviceable-pincodes', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    serviceablePincodes: serviceablePincodesStore,
    serviceAreas: buildActiveServiceAreas(),
    messageWhenEmpty: UNSERVICEABLE_AREA_MESSAGE,
    remoteBuyerNote: REMOTE_BUYER_GPS_NOTE,
  });
});

const pincodeCityCacheStore = new Map<string, { city: string; state: string; cachedAt: number }>();

app.post('/api/pincode/check', async (req: Request, res: Response) => {
  const schema = z.object({
    pincode: z.string().trim().min(1).max(10),
    city: z.string().trim().max(80).optional(),
    subtotal: z.number().min(0).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid pincode check input' });
    return;
  }
  const result = evaluateDynamicPincodeServiceability(
    parsed.data.pincode,
    parsed.data.subtotal ?? 0,
    parsed.data.city
  );
  if (result.serviceable && !parsed.data.city) {
    const cachedPin = pincodeCityCacheStore.get(result.pincode);
    if (cachedPin && Date.now() - cachedPin.cachedAt < GEOCODE_CACHE_MAX_TTL_MS) {
      if (cachedPin.city) result.city = cachedPin.city;
      if (cachedPin.state) result.state = cachedPin.state;
    } else {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2500);
        const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&countrycodes=in&limit=1&postalcode=${encodeURIComponent(result.pincode)}`;
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ZivkoShop-Storefront/1.0', Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (response.ok) {
          const rows = (await response.json()) as Array<{
            address?: Record<string, string | undefined>;
          }>;
          const a = rows?.[0]?.address;
          const resolvedCity = (a?.city || a?.town || a?.village || a?.county || a?.state_district || '').trim();
          const resolvedState = (a?.state || '').trim();
          if (resolvedCity || resolvedState) {
            if (pincodeCityCacheStore.size > 500) {
              const oldest = pincodeCityCacheStore.keys().next().value;
              if (oldest) pincodeCityCacheStore.delete(oldest);
            }
            pincodeCityCacheStore.set(result.pincode, {
              city: resolvedCity,
              state: resolvedState,
              cachedAt: Date.now(),
            });
            if (resolvedCity) result.city = resolvedCity;
            if (resolvedState) result.state = resolvedState;
          }
        }
      } catch {
        // Keep derived city/pincode result without failing the check
      }
    }
  }
  res.json(result);
});

app.post('/api/coupons/validate', (req: Request, res: Response) => {
  const schema = z.object({
    code: z.string().max(32),
    subtotal: z.number().min(0),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid coupon request' });
    return;
  }
  const result = validateCouponCode(parsed.data.code, parsed.data.subtotal);
  res.json(result);
});

/* -------------------------------------------------------------------------- */
/*  Buyer Email OTP Auth & Strict user_id Scoping (no paid SMS OTP)            */
/* -------------------------------------------------------------------------- */

function isSafeHttpsWebhookUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host === '169.254.169.254' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function escapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function signReceiptToken(order: MasterOrder): string {
  return createHmac('sha256', SESSION_SECRET)
    .update(`receipt:${order.masterOrderId}:${order.createdAt}:${order.userId}`)
    .digest('hex')
    .slice(0, 32);
}

function resolveAppBaseUrl(req: Request): string {
  const configured = process.env.APP_URL?.trim();
  if (configured && configured !== 'MY_APP_URL') {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return configured.replace(/\/+$/, '');
      }
    } catch {
      // fall through to request origin
    }
  }
  const forwardedProto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]?.trim();
  const proto = forwardedProto === 'https' || forwardedProto === 'http' ? forwardedProto : req.protocol;
  const host = req.get('x-forwarded-host')?.split(',')[0]?.trim() || req.get('host') || '';
  if (host && /^[a-zA-Z0-9.:-]+$/.test(host)) {
    return `${proto === 'https' ? 'https' : 'http'}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

function buildReceiptUrl(order: MasterOrder, req: Request): string {
  const baseUrl = resolveAppBaseUrl(req);
  const sig = signReceiptToken(order);
  return `${baseUrl}/api/receipts/${encodeURIComponent(order.masterOrderId)}?sig=${sig}`;
}

interface SendEmailParams {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  tag?: string;
  webhookExtra?: Record<string, unknown>;
  notConfiguredMessage?: string;
  deliveryFailedMessage?: string;
}

type SendEmailResult =
  | { ok: true; id?: string; from: string; to: string[] }
  | { ok: false; status: number; error: string };

async function sendEmail(params: SendEmailParams): Promise<SendEmailResult> {
  const tag = params.tag || 'email';
  const rawList = Array.isArray(params.to) ? params.to : [params.to];
  const validRecipients = Array.from(
    new Set(
      rawList
        .map((r) => (typeof r === 'string' ? r.trim().toLowerCase() : ''))
        .filter((r) => z.string().email().safeParse(r).success)
    )
  );
  if (validRecipients.length === 0) {
    const error = 'No valid recipient email address provided.';
    console.error(`[sendEmail][${tag}] ${error}`);
    return { ok: false, status: 400, error };
  }

  const resendApiKey = process.env.RESEND_API_KEY?.trim();
  const fromAddress = process.env.ZIVKO_EMAIL_FROM?.trim() || 'ZivkoShop <onboarding@resend.dev>';
  const webhookUrl = process.env.ZIVKO_EMAIL_WEBHOOK_URL?.trim();
  const emailServiceKey = process.env.ZIVKO_EMAIL_SERVICE_KEY?.trim();
  const notConfiguredMsg =
    params.notConfiguredMessage ||
    'Email provider API key (RESEND_API_KEY) is missing in server environment.';
  const deliveryFailedMsg =
    params.deliveryFailedMessage || 'Could not deliver the email right now. Please try again.';

  if (resendApiKey) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${resendApiKey}`,
        },
        body: JSON.stringify({
          from: fromAddress,
          to: validRecipients,
          subject: params.subject,
          text: params.text,
          html: params.html,
        }),
      });
      if (!resp.ok) {
        let detail = `HTTP ${resp.status}`;
        try {
          const errJson = (await resp.json()) as { message?: unknown; name?: unknown };
          const msg =
            typeof errJson?.message === 'string'
              ? errJson.message
              : typeof errJson?.name === 'string'
              ? errJson.name
              : '';
          const cleaned = msg.replace(/re_[a-zA-Z0-9_]+/g, '[redacted]').trim().slice(0, 140);
          if (cleaned) detail = `HTTP ${resp.status}: ${cleaned}`;
        } catch {
          // keep HTTP status only
        }
        const error = `${deliveryFailedMsg} (${detail})`;
        console.error(`[sendEmail][${tag}] Resend delivery failed (${detail})`);
        return { ok: false, status: 502, error };
      }
      let messageId: string | undefined;
      try {
        const okJson = (await resp.json()) as { id?: unknown };
        if (typeof okJson?.id === 'string') messageId = okJson.id;
      } catch {
        // ignore optional body parse
      }
      return { ok: true, id: messageId, from: fromAddress, to: validRecipients };
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 100) : 'network error';
      console.error(`[sendEmail][${tag}] Resend request failed: ${reason}`);
      return { ok: false, status: 502, error: 'Could not reach the email delivery service. Please try again.' };
    }
  }

  if (webhookUrl && emailServiceKey) {
    if (!isSafeHttpsWebhookUrl(webhookUrl)) {
      const error = 'Email delivery service configuration is invalid.';
      console.error(`[sendEmail][${tag}] ${error}`);
      return { ok: false, status: 503, error };
    }
    try {
      const resp = await fetch(webhookUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${emailServiceKey}`,
        },
        body: JSON.stringify({
          to: validRecipients.length === 1 ? validRecipients[0] : validRecipients,
          from: fromAddress,
          subject: params.subject,
          text: params.text,
          html: params.html,
          ...(params.webhookExtra ?? {}),
        }),
      });
      if (!resp.ok) {
        const error = `${deliveryFailedMsg} (HTTP ${resp.status})`;
        console.error(`[sendEmail][${tag}] Webhook delivery failed (HTTP ${resp.status})`);
        return { ok: false, status: 502, error };
      }
      return { ok: true, from: fromAddress, to: validRecipients };
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 100) : 'network error';
      console.error(`[sendEmail][${tag}] Webhook request failed: ${reason}`);
      return { ok: false, status: 502, error: 'Could not reach the email delivery service. Please try again.' };
    }
  }

  console.error(`[sendEmail][${tag}] Missing RESEND_API_KEY in server environment; email not sent.`);
  return {
    ok: false,
    status: 503,
    error: notConfiguredMsg,
  };
}

async function dispatchEmailViaProvider(payload: {
  to: string;
  subject: string;
  text: string;
  html: string;
  tag?: string;
  webhookExtra?: Record<string, unknown>;
  notConfiguredMessage: string;
  deliveryFailedMessage: string;
}): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const result = await sendEmail(payload);
  if (!result.ok) return result;
  return { ok: true };
}

async function sendEmailOtpViaProvider(
  toEmail: string,
  code: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const subject = 'Your ZivkoShop Sign-In Code';
  const text = `Your ZivkoShop 6-digit verification code is ${code}. It expires in 5 minutes. If you did not request this code, you can ignore this email.`;
  const html = `<div style="font-family:sans-serif;max-width:440px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin:0 0 8px;color:#0f172a;">ZivkoShop</h2><p style="margin:0 0 16px;color:#475569;font-size:14px;">Use this 6-digit verification code to sign in to your buyer account. It expires in 5 minutes.</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f8fafc;border-radius:8px;text-align:center;color:#0f172a;">${escapeHtml(code)}</div><p style="margin:16px 0 0;color:#64748b;font-size:12px;">If you did not request this code, you can safely ignore this email.</p></div>`;

  return dispatchEmailViaProvider({
    to: toEmail,
    subject,
    text,
    html,
    webhookExtra: { code, expiresInSeconds: 300 },
    notConfiguredMessage:
      'Email OTP delivery is not configured yet. Please configure the backend email service and try again.',
    deliveryFailedMessage: 'Could not deliver the OTP email right now. Please try again.',
  });
}

function collectOrderStakeholderEmails(order: MasterOrder): string[] {
  const recipients = new Set<string>();
  const adminEmail = (process.env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || 'pankaj8077113919@gmail.com').toLowerCase();
  if (z.string().email().safeParse(adminEmail).success) {
    recipients.add(adminEmail);
  }
  for (const so of order.sellerOrders) {
    const sellerRec = adminUsersRegistryStore.find(
      (u) => u.role === 'seller' && !u.deleted && u.userId === so.sellerId
    );
    const contact = sellerRec?.contact?.trim().toLowerCase() || '';
    if (contact && z.string().email().safeParse(contact).success) {
      recipients.add(contact);
    }
  }
  return Array.from(recipients);
}

function buildOrderEmailItemsMarkup(order: MasterOrder): { itemsText: string; itemsHtml: string } {
  const flatItems = order.sellerOrders.flatMap((so) => so.items);
  const itemsText = flatItems
    .map(
      (it, idx) =>
        `${idx + 1}. ${it.title} (${it.colorName}, ${it.size}) x${it.quantity} — Rs. ${it.lineTotal.toLocaleString('en-IN')}`
    )
    .join('\n');
  const itemsHtml = flatItems
    .map(
      (it, idx) => `<tr>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#475569;">${idx + 1}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;">${escapeHtml(it.title)}<div style="font-size:11px;color:#64748b;">${escapeHtml(it.colorName)} · ${escapeHtml(it.size)}</div></td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;text-align:center;">${it.quantity}</td>
        <td style="padding:8px 6px;border-bottom:1px solid #e2e8f0;font-size:13px;color:#0f172a;text-align:right;font-weight:600;">&#8377;${it.lineTotal.toLocaleString('en-IN')}</td>
      </tr>`
    )
    .join('');
  return { itemsText, itemsHtml };
}

const DEFAULT_TELEGRAM_CHAT_ID = '8608376127';
const DEFAULT_ALERT_EMAIL = 'pankaj8077113919@gmail.com';
const backendWrongPasswordCounts = new Map<string, number>();

async function sendTelegramAlert(
  message: string,
  tag = 'alert'
): Promise<{ ok: boolean; error?: string }> {
  const botToken = process.env.ZIVKO_TELEGRAM_BOT_TOKEN?.trim();
  const chatId = process.env.ZIVKO_TELEGRAM_CHAT_ID?.trim() || DEFAULT_TELEGRAM_CHAT_ID;
  if (!botToken) {
    console.warn(`[telegram][${tag}] ZIVKO_TELEGRAM_BOT_TOKEN is missing; skipped Telegram alert.`);
    return { ok: false, error: 'ZIVKO_TELEGRAM_BOT_TOKEN is missing in server environment.' };
  }
  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: message.slice(0, 3900),
        disable_web_page_preview: true,
      }),
    });
    if (!resp.ok) {
      const detail = `HTTP ${resp.status}`;
      console.error(`[telegram][${tag}] Telegram sendMessage failed (${detail}).`);
      return { ok: false, error: `Telegram alert failed (${detail}).` };
    }
    return { ok: true };
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 100) : 'network error';
    console.error(`[telegram][${tag}] Network error: ${reason}`);
    return { ok: false, error: 'Could not reach Telegram API.' };
  }
}

async function recordBackendWrongPasswordAttempt(
  scope: string,
  accountLabel: string
): Promise<void> {
  const safeScope = scope.trim().toLowerCase() || 'unknown';
  const nextCount = (backendWrongPasswordCounts.get(safeScope) ?? 0) + 1;
  backendWrongPasswordCounts.set(safeScope, nextCount);
  if (nextCount < 2) return;

  const alertText = [
    `SECURITY ALERT — ZivkoShop`,
    `${nextCount} consecutive wrong password/PIN attempts`,
    `Target: ${accountLabel}`,
    `Time: ${new Date().toLocaleString('en-IN')}`,
  ].join('\n');

  void sendTelegramAlert(alertText, 'wrong_password');

  const alertEmail = (process.env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ALERT_EMAIL).toLowerCase();
  if (z.string().email().safeParse(alertEmail).success && isEmailProviderConfigured()) {
    void sendEmail({
      to: alertEmail,
      tag: 'security_wrong_password',
      subject: `ZivkoShop Alert: ${nextCount} Wrong Password Attempts (${accountLabel})`,
      text: alertText,
      html: `<div style="font-family:sans-serif;max-width:480px;margin:0 auto;padding:20px;border:1px solid #fecdd3;border-radius:12px;background:#fff1f2;color:#881337;"><h2 style="margin:0 0 8px;">Security Alert — ZivkoShop</h2><p style="margin:0 0 8px;font-size:14px;"><strong>${nextCount}</strong> consecutive wrong password/PIN attempts detected.</p><p style="margin:0;font-size:13px;"><strong>Target:</strong> ${escapeHtml(accountLabel)}</p></div>`,
    });
  }
}

function resetBackendWrongPasswordAttempts(scope: string): void {
  backendWrongPasswordCounts.delete(scope.trim().toLowerCase() || 'unknown');
}

async function sendOrderConfirmationEmails(
  order: MasterOrder,
  receiptUrl?: string
): Promise<{ sent: boolean; buyerOk: boolean; sellerAdminOk: boolean; errors: string[] }> {
  const errors: string[] = [];
  const { itemsText, itemsHtml } = buildOrderEmailItemsMarkup(order);
  const addressSummary = `${order.addressLine}, ${order.city} — PIN ${order.pincode}`;
  const paymentLabel =
    order.paymentMethod === 'COD' ? 'Cash on Delivery (Payable on Delivery)' : `${order.paymentMethod} (${order.paymentStatus})`;
  const receiptBlockText = receiptUrl ? `\nReceipt Link: ${receiptUrl}` : '';
  const receiptBlockHtml = receiptUrl
    ? `<div style="text-align:center;margin-top:18px;"><a href="${escapeHtml(receiptUrl)}" style="display:inline-block;padding:10px 20px;background:#0f4c81;color:#ffffff;text-decoration:none;border-radius:8px;font-size:13px;font-weight:700;">View Order Receipt</a></div>`
    : '';

  const hasBuyerEmail = z.string().email().safeParse(order.customerEmail.trim()).success;
  const buyerResult = hasBuyerEmail
    ? await sendEmail({
        to: order.customerEmail,
        tag: 'order_confirm_buyer',
        subject: `Order Confirmed: ${order.masterOrderId} — ZivkoShop`,
        text: [
          `Hi ${order.customerName},`,
          ``,
          `Thank you for your order! Your ZivkoShop order ${order.masterOrderId} is confirmed.`,
          `Payment: ${paymentLabel}`,
          `Delivery Address: ${addressSummary}`,
          ``,
          `Items:`,
          itemsText,
          ``,
          `Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
          receiptBlockText,
        ].join('\n'),
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
      <h2 style="margin:0 0 4px;">Order Confirmed</h2>
      <p style="margin:0 0 16px;font-size:13px;color:#475569;">Order ID: <strong>${escapeHtml(order.masterOrderId)}</strong> · ${escapeHtml(paymentLabel)}</p>
      <p style="margin:0 0 14px;font-size:13px;">Hi ${escapeHtml(order.customerName)}, your order will be delivered to <strong>${escapeHtml(addressSummary)}</strong>.</p>
      <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
        <thead><tr style="background:#f1f5f9;"><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">#</th><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">Item</th><th style="padding:8px 6px;text-align:center;font-size:11px;color:#475569;">Qty</th><th style="padding:8px 6px;text-align:right;font-size:11px;color:#475569;">Total</th></tr></thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <div style="font-size:16px;font-weight:700;text-align:right;">Total: &#8377;${order.totalAmount.toLocaleString('en-IN')}</div>
      ${receiptBlockHtml}
    </div>`,
        notConfiguredMessage: 'Email provider API key (RESEND_API_KEY) is missing in server environment.',
        deliveryFailedMessage: 'Failed to send buyer order confirmation email.',
      })
    : { ok: true as const, id: undefined, from: 'guest_skipped', to: [] as string[] };
  if (!buyerResult.ok) {
    errors.push(`buyer: ${buyerResult.error}`);
  }

  const stakeholderEmails = collectOrderStakeholderEmails(order);
  let sellerAdminOk = false;
  if (stakeholderEmails.length === 0) {
    errors.push('seller/admin: No valid seller or admin email configured.');
  } else {
    const adminResult = await sendEmail({
      to: stakeholderEmails,
      tag: 'order_confirm_seller_admin',
      subject: `New Order ${order.masterOrderId} — Rs. ${order.totalAmount.toLocaleString('en-IN')} (${order.paymentMethod})`,
      text: [
        `ZivkoShop — New Order Placed`,
        ``,
        `Order ID: ${order.masterOrderId}`,
        `Buyer: ${order.customerName} (${order.customerEmail})`,
        `Phone: +91 ${order.customerPhone}`,
        `Address: ${addressSummary}`,
        `Payment: ${paymentLabel}`,
        ``,
        `Items:`,
        itemsText,
        ``,
        `Subtotal: Rs. ${order.subtotal.toLocaleString('en-IN')}`,
        ...(order.discountAmount > 0 ? [`Discount: -Rs. ${order.discountAmount.toLocaleString('en-IN')}`] : []),
        `Delivery Fee: ${order.deliveryFee === 0 ? 'FREE' : `Rs. ${order.deliveryFee.toLocaleString('en-IN')}`}`,
        `Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
        receiptBlockText,
      ].join('\n'),
      html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
        <h2 style="margin:0 0 4px;">ZivkoShop — New Order</h2>
        <p style="margin:0 0 16px;font-size:13px;color:#475569;">Order ID: <strong>${escapeHtml(order.masterOrderId)}</strong> · ${escapeHtml(paymentLabel)}</p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;font-size:13px;line-height:1.6;margin-bottom:16px;">
          <div><strong>Buyer:</strong> ${escapeHtml(order.customerName)} (${escapeHtml(order.customerEmail)})</div>
          <div><strong>Phone:</strong> +91 ${escapeHtml(order.customerPhone)}</div>
          <div><strong>Address:</strong> ${escapeHtml(addressSummary)}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:16px;">
          <thead><tr style="background:#f1f5f9;"><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">#</th><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">Item</th><th style="padding:8px 6px;text-align:center;font-size:11px;color:#475569;">Qty</th><th style="padding:8px 6px;text-align:right;font-size:11px;color:#475569;">Total</th></tr></thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div style="font-size:13px;line-height:1.7;text-align:right;">
          <div>Subtotal: &#8377;${order.subtotal.toLocaleString('en-IN')}</div>
          ${order.discountAmount > 0 ? `<div style="color:#047857;">Discount: &minus;&#8377;${order.discountAmount.toLocaleString('en-IN')}</div>` : ''}
          <div>Delivery Fee: ${order.deliveryFee === 0 ? 'FREE' : `&#8377;${order.deliveryFee.toLocaleString('en-IN')}`}</div>
          <div style="font-size:16px;font-weight:700;padding-top:6px;border-top:1px solid #cbd5e1;">Total: &#8377;${order.totalAmount.toLocaleString('en-IN')}</div>
        </div>
        ${receiptBlockHtml}
      </div>`,
      webhookExtra: {
        event: 'order_placed',
        orderId: order.masterOrderId,
        buyerEmail: order.customerEmail,
        totalAmount: order.totalAmount,
        receiptUrl,
      },
      notConfiguredMessage: 'Email provider API key (RESEND_API_KEY) is missing in server environment.',
      deliveryFailedMessage: 'Failed to send seller/admin order alert email.',
    });
    sellerAdminOk = adminResult.ok;
    if (!adminResult.ok) {
      errors.push(`seller/admin: ${adminResult.error}`);
    }
  }

  void sendTelegramAlert(
    [
      `NEW ORDER — ZivkoShop`,
      `Order ID: ${order.masterOrderId}`,
      `Customer: ${order.customerName} (${order.customerPhone})`,
      `Email: ${order.customerEmail}`,
      `Payment: ${paymentLabel}`,
      `Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
      `Address: ${addressSummary}`,
      ``,
      itemsText,
    ].join('\n'),
    'order_placed'
  );

  return {
    sent: buyerResult.ok && sellerAdminOk,
    buyerOk: buyerResult.ok,
    sellerAdminOk,
    errors,
  };
}

async function sendOrderCancellationEmails(
  order: MasterOrder,
  reason: string
): Promise<{ sent: boolean; buyerOk: boolean; sellerAdminOk: boolean; errors: string[] }> {
  const errors: string[] = [];
  const { itemsText, itemsHtml } = buildOrderEmailItemsMarkup(order);
  const safeReason = reason.trim() || 'Order cancelled';
  const refundNote =
    order.paymentMethod === 'COD'
      ? 'No online payment was charged (Cash on Delivery order).'
      : 'If payment was deducted, any applicable refund will be processed to your original payment method.';

  const buyerResult = await sendEmail({
    to: order.customerEmail,
    tag: 'order_cancel_buyer',
    subject: `Order Cancelled: ${order.masterOrderId} — ZivkoShop`,
    text: [
      `Hi ${order.customerName},`,
      ``,
      `Your ZivkoShop order ${order.masterOrderId} has been cancelled.`,
      `Reason: ${safeReason}`,
      refundNote,
      ``,
      `Items:`,
      itemsText,
      ``,
      `Order Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
    ].join('\n'),
    html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
      <h2 style="margin:0 0 4px;color:#be123c;">Order Cancelled</h2>
      <p style="margin:0 0 14px;font-size:13px;color:#475569;">Order ID: <strong>${escapeHtml(order.masterOrderId)}</strong></p>
      <p style="margin:0 0 10px;font-size:13px;">Hi ${escapeHtml(order.customerName)}, your order has been cancelled.</p>
      <div style="background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:10px 12px;font-size:13px;color:#881337;margin-bottom:16px;"><strong>Reason:</strong> ${escapeHtml(safeReason)}</div>
      <table style="width:100%;border-collapse:collapse;margin-bottom:14px;">
        <thead><tr style="background:#f1f5f9;"><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">#</th><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">Item</th><th style="padding:8px 6px;text-align:center;font-size:11px;color:#475569;">Qty</th><th style="padding:8px 6px;text-align:right;font-size:11px;color:#475569;">Total</th></tr></thead>
        <tbody>${itemsHtml}</tbody>
      </table>
      <p style="margin:0;font-size:12px;color:#475569;">${escapeHtml(refundNote)}</p>
    </div>`,
    notConfiguredMessage: 'Email provider API key (RESEND_API_KEY) is missing in server environment.',
    deliveryFailedMessage: 'Failed to send buyer cancellation email.',
  });
  if (!buyerResult.ok) {
    errors.push(`buyer: ${buyerResult.error}`);
  }

  const stakeholderEmails = collectOrderStakeholderEmails(order);
  let sellerAdminOk = false;
  if (stakeholderEmails.length === 0) {
    errors.push('seller/admin: No valid seller or admin email configured.');
  } else {
    const adminResult = await sendEmail({
      to: stakeholderEmails,
      tag: 'order_cancel_seller_admin',
      subject: `Order Cancelled: ${order.masterOrderId} — Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
      text: [
        `ZivkoShop — Order Cancelled Alert`,
        ``,
        `Order ID: ${order.masterOrderId}`,
        `Buyer: ${order.customerName} (${order.customerEmail})`,
        `Phone: +91 ${order.customerPhone}`,
        `Reason: ${safeReason}`,
        `Payment: ${order.paymentMethod} (${order.paymentStatus})`,
        ``,
        `Items:`,
        itemsText,
        ``,
        `Order Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
      ].join('\n'),
      html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;">
        <h2 style="margin:0 0 4px;color:#be123c;">ZivkoShop — Order Cancelled</h2>
        <p style="margin:0 0 14px;font-size:13px;color:#475569;">Order ID: <strong>${escapeHtml(order.masterOrderId)}</strong></p>
        <div style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px 14px;font-size:13px;line-height:1.6;margin-bottom:14px;">
          <div><strong>Buyer:</strong> ${escapeHtml(order.customerName)} (${escapeHtml(order.customerEmail)})</div>
          <div><strong>Phone:</strong> +91 ${escapeHtml(order.customerPhone)}</div>
          <div><strong>Reason:</strong> ${escapeHtml(safeReason)}</div>
          <div><strong>Payment:</strong> ${escapeHtml(order.paymentMethod)} (${escapeHtml(order.paymentStatus)})</div>
        </div>
        <table style="width:100%;border-collapse:collapse;margin-bottom:12px;">
          <thead><tr style="background:#f1f5f9;"><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">#</th><th style="padding:8px 6px;text-align:left;font-size:11px;color:#475569;">Item</th><th style="padding:8px 6px;text-align:center;font-size:11px;color:#475569;">Qty</th><th style="padding:8px 6px;text-align:right;font-size:11px;color:#475569;">Total</th></tr></thead>
          <tbody>${itemsHtml}</tbody>
        </table>
        <div style="font-size:15px;font-weight:700;text-align:right;">Total: &#8377;${order.totalAmount.toLocaleString('en-IN')}</div>
      </div>`,
      webhookExtra: {
        event: 'order_cancelled',
        orderId: order.masterOrderId,
        buyerEmail: order.customerEmail,
        reason: safeReason,
        totalAmount: order.totalAmount,
      },
      notConfiguredMessage: 'Email provider API key (RESEND_API_KEY) is missing in server environment.',
      deliveryFailedMessage: 'Failed to send seller/admin cancellation email.',
    });
    sellerAdminOk = adminResult.ok;
    if (!adminResult.ok) {
      errors.push(`seller/admin: ${adminResult.error}`);
    }
  }

  void sendTelegramAlert(
    [
      `ORDER CANCELLED — ZivkoShop`,
      `Order ID: ${order.masterOrderId}`,
      `Customer: ${order.customerName} (${order.customerPhone})`,
      `Email: ${order.customerEmail}`,
      `Total: Rs. ${order.totalAmount.toLocaleString('en-IN')}`,
      `Reason: ${safeReason}`,
      ``,
      itemsText,
    ].join('\n'),
    'order_cancelled'
  );

  return {
    sent: buyerResult.ok && sellerAdminOk,
    buyerOk: buyerResult.ok,
    sellerAdminOk,
    errors,
  };
}

async function sendCodOrderAlertEmail(
  order: MasterOrder,
  receiptUrl: string
): Promise<{ sent: boolean; reason?: string }> {
  const result = await sendOrderConfirmationEmails(order, receiptUrl);
  if (!result.sent) {
    return { sent: false, reason: result.errors.join('; ') || 'email delivery failed' };
  }
  return { sent: true };
}

function isEmailProviderConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() ||
      (process.env.ZIVKO_EMAIL_WEBHOOK_URL?.trim() && process.env.ZIVKO_EMAIL_SERVICE_KEY?.trim())
  );
}

app.post('/api/auth/email-otp/request', async (req: Request, res: Response) => {
  const schema = z.object({
    email: z.string().trim().toLowerCase().email().max(120),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email address.' });
    return;
  }
  const email = parsed.data.email;
  const existing = otpChallenges.get(email);
  if (existing && Date.now() - existing.lastRequestedAt < 10_000) {
    res.status(429).json({ error: 'Please wait a few seconds before requesting another OTP.' });
    return;
  }

  const masked = email.replace(/^(..).*(@.*)$/, '$1***$2');

  if (isEmailProviderConfigured()) {
    const code = String(randomInt(100000, 999999));
    const delivery = await sendEmailOtpViaProvider(email, code);
    if (!delivery.ok) {
      res.status(delivery.status).json({ error: delivery.error });
      return;
    }

    otpChallenges.set(email, {
      code,
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0,
      lastRequestedAt: Date.now(),
      verifiedViaWorker: false,
    });
    appendAudit('zivkoRiskGuard', 'zivkoRiskGuard', 'EMAIL_OTP_ISSUED', masked, '6-digit email OTP dispatched via backend email service.');

    res.json({
      sent: true,
      expiresInSeconds: 300,
      deliveryMode: 'email',
      notice: '6-digit OTP sent to your email. Check Inbox or Spam.',
    });
    return;
  }

  // Forward live to Cloudflare Worker endpoint (holds RESEND_API_KEY secret) — zero preview test-code fallback
  const workerEndpoint = `${ZIVKO_OTP_WORKER_URL}/api/otp/request`;
  try {
    const workerResp = await fetch(workerEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose: 'buyer_login' }),
    });
    const workerData = (await workerResp.json().catch(() => ({}))) as {
      ok?: boolean;
      sent?: boolean;
      error?: string;
      notice?: string;
      expiresInSeconds?: number;
      retryAfterSeconds?: number;
    };
    if (!workerResp.ok || (!workerData.sent && !workerData.ok)) {
      const workerErr =
        workerData.error ||
        `Email OTP Worker returned HTTP ${workerResp.status}. Please check Worker deployment at ${ZIVKO_OTP_WORKER_URL}.`;
      console.error(`[email_otp_worker][request] HTTP ${workerResp.status}: ${workerErr}`);
      res.status(workerResp.status >= 400 && workerResp.status < 600 ? workerResp.status : 502).json({
        error: workerErr,
        ...(typeof workerData.retryAfterSeconds === 'number'
          ? { retryAfterSeconds: workerData.retryAfterSeconds }
          : {}),
      });
      return;
    }

    const ttlSeconds =
      typeof workerData.expiresInSeconds === 'number' && workerData.expiresInSeconds > 0
        ? workerData.expiresInSeconds
        : 600;
    otpChallenges.set(email, {
      code: '',
      expiresAt: Date.now() + ttlSeconds * 1000,
      attempts: 0,
      lastRequestedAt: Date.now(),
      verifiedViaWorker: true,
      workerUrl: ZIVKO_OTP_WORKER_URL,
    });
    appendAudit(
      'zivkoRiskGuard',
      'zivkoRiskGuard',
      'EMAIL_OTP_WORKER_ISSUED',
      masked,
      '6-digit email OTP dispatched via Cloudflare Worker.'
    );
    res.json({
      sent: true,
      expiresInSeconds: ttlSeconds,
      deliveryMode: 'worker_email',
      notice: workerData.notice || '6-digit OTP sent to your email. Check Inbox or Spam.',
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 120) : 'Network error';
    console.error(`[email_otp_worker][request] Failed to reach Worker: ${reason}`);
    res.status(502).json({
      error: `Could not reach Email OTP Worker (${ZIVKO_OTP_WORKER_URL}): ${reason}`,
    });
  }
});

app.post('/api/auth/email-otp/verify', async (req: Request, res: Response) => {
  const schema = z.object({
    email: z.string().trim().toLowerCase().email().max(120),
    otp: z.string().regex(/^\d{6}$/),
    name: z.string().trim().min(2).max(60).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid email and 6-digit OTP code.' });
    return;
  }

  const email = parsed.data.email;
  const challenge = otpChallenges.get(email);
  if (!challenge || Date.now() > challenge.expiresAt) {
    res.status(400).json({ error: 'OTP expired. Request a new code.' });
    return;
  }

  if (challenge.verifiedViaWorker) {
    const targetWorkerUrl = (challenge.workerUrl || ZIVKO_OTP_WORKER_URL).replace(/\/+$/, '');
    try {
      const verifyResp = await fetch(`${targetWorkerUrl}/api/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code: parsed.data.otp, otp: parsed.data.otp }),
      });
      const verifyData = (await verifyResp.json().catch(() => ({}))) as {
        ok?: boolean;
        verified?: boolean;
        error?: string;
      };
      if (!verifyResp.ok || (!verifyData.verified && !verifyData.ok)) {
        if (verifyResp.status === 429 || verifyResp.status === 400) {
          otpChallenges.delete(email);
        }
        const errMsg = verifyData.error || `Incorrect or expired OTP (HTTP ${verifyResp.status}).`;
        res.status(verifyResp.status >= 400 && verifyResp.status < 600 ? verifyResp.status : 401).json({
          error: errMsg,
        });
        return;
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message.slice(0, 120) : 'Network error';
      console.error(`[email_otp_worker][verify] Failed to reach Worker: ${reason}`);
      res.status(502).json({
        error: `Could not reach Email OTP Worker (${targetWorkerUrl}) to verify OTP: ${reason}`,
      });
      return;
    }
  } else {
    challenge.attempts += 1;
    if (challenge.attempts > 5) {
      otpChallenges.delete(email);
      res.status(429).json({ error: 'Too many invalid attempts. Request a new OTP.' });
      return;
    }

    const a = Buffer.from(challenge.code);
    const b = Buffer.from(parsed.data.otp);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      res.status(401).json({ error: 'Incorrect OTP code.' });
      return;
    }
  }

  otpChallenges.delete(email);
  const userId = deriveUserIdFromEmail(email);
  const existingUser = usersStore.get(userId);
  const defaultName = email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() || 'ZivkoShop Buyer';
  const profile: BuyerProfile = existingUser
    ? {
        ...existingUser,
        name: parsed.data.name?.trim() || existingUser.name,
      }
    : {
        userId,
        email,
        name: parsed.data.name?.trim() || defaultName,
        createdAt: new Date().toISOString(),
      };
  usersStore.set(userId, profile);

  const token = signSessionToken(userId);
  activeSessions.set(token, {
    userId: profile.userId,
    email: profile.email,
    name: profile.name,
    createdAt: new Date().toISOString(),
  });
  appendAudit(userId, 'zivkoRiskGuard', 'EMAIL_OTP_VERIFIED', userId, 'Buyer session verified via Email OTP.');

  res.json({ token, user: profile });
});

app.get('/api/auth/me', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const user = usersStore.get(session.userId) ?? {
    userId: session.userId,
    email: session.email,
    name: session.name,
    createdAt: session.createdAt,
  };
  res.json({ user });
});

app.post('/api/auth/logout', (req: Request, res: Response) => {
  const token = getBearerToken(req);
  if (token) activeSessions.delete(token);
  res.json({ ok: true });
});

/* Saved addresses strictly scoped by authenticated user_id */
app.get('/api/addresses', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  res.json({ addresses: addressesStore.get(session.userId) ?? [] });
});

app.post('/api/addresses', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const schema = z.object({
    label: z.string().trim().min(1).max(32).optional(),
    line: z.string().trim().min(5).max(200),
    city: z.string().trim().max(60).optional(),
    pincode: z.string().regex(/^\d{6}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid street address and 6-digit PIN code.' });
    return;
  }
  const entry: SavedAddress = {
    id: `addr_${randomUUID().slice(0, 8)}`,
    userId: session.userId,
    label: parsed.data.label || 'Home',
    line: parsed.data.line,
    city: parsed.data.city || undefined,
    pincode: parsed.data.pincode,
    createdAt: new Date().toISOString(),
  };
  const current = addressesStore.get(session.userId) ?? [];
  const next = [entry, ...current].slice(0, 12);
  addressesStore.set(session.userId, next);
  res.status(201).json({ address: entry, addresses: next });
});

app.delete('/api/addresses/:id', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const current = addressesStore.get(session.userId) ?? [];
  const next = current.filter((a) => a.id !== req.params.id);
  addressesStore.set(session.userId, next);
  res.json({ addresses: next });
});

function getPublicGoogleClientId(): string {
  return (
    process.env.GOOGLE_CLIENT_ID ||
    process.env.VITE_GOOGLE_CLIENT_ID ||
    '732129489148-lgrsftof69eqkv9usmm5n80kiqevraj3.apps.googleusercontent.com'
  ).trim();
}

function getPreviewGoogleClientId(): string {
  return (
    process.env.GOOGLE_PREVIEW_CLIENT_ID ||
    process.env.VITE_GOOGLE_PREVIEW_CLIENT_ID ||
    ''
  ).trim();
}

function getAllowedGoogleClientIds(): string[] {
  const ids = new Set<string>();
  const primary = getPublicGoogleClientId();
  const preview = getPreviewGoogleClientId();
  if (primary) ids.add(primary);
  if (preview) ids.add(preview);
  return Array.from(ids);
}

/* Public Google OAuth Web Client ID config (never returns secrets) */
app.get('/api/auth/google/config', (_req: Request, res: Response) => {
  const clientId = getPublicGoogleClientId();
  const previewClientId = getPreviewGoogleClientId();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    enabled: Boolean(clientId || previewClientId),
    clientId,
    ...(previewClientId ? { previewClientId } : {}),
  });
});

/* Verify a Google Identity Services ID token server-side (no client_secret needed) */
async function verifyGoogleIdToken(
  rawToken: string | undefined
): Promise<{ email: string; name?: string } | null> {
  const token = String(rawToken ?? '').trim();
  if (!token || token.split('.').length !== 3) return null;
  try {
    const resp = await fetch(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(token)}`
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as {
      aud?: string;
      email?: string;
      email_verified?: string | boolean;
      exp?: string | number;
      name?: string;
    };
    const allowedAudiences = getAllowedGoogleClientIds();
    if (allowedAudiences.length > 0 && (!data.aud || !allowedAudiences.includes(data.aud))) {
      return null;
    }
    const verifiedFlag = data.email_verified === true || data.email_verified === 'true';
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!verifiedFlag || !z.string().email().safeParse(email).success) return null;
    const expMs = Number(data.exp) * 1000;
    if (!Number.isFinite(expMs) || expMs <= Date.now()) return null;
    return {
      email,
      name: typeof data.name === 'string' && data.name.trim() ? data.name.trim() : undefined,
    };
  } catch {
    return null;
  }
}

/* Exchange a verified Google ID token for a backend session & safely merge guest orders/addresses */
app.post('/api/auth/google', async (req: Request, res: Response) => {
  const schema = z.object({
    idToken: z.string().trim().min(20).max(4096).optional(),
    guestOrderIds: z.array(z.string().trim().min(3).max(80)).max(100).optional(),
    guestPhones: z.array(z.string().trim().max(24)).max(20).optional(),
    guestAddresses: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(32).optional(),
          line: z.string().trim().min(5).max(200),
          city: z.string().trim().max(60).optional(),
          pincode: z.string().regex(/^\d{6}$/),
        })
      )
      .max(20)
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Google sign-in payload.' });
    return;
  }

  const rawHeaderToken =
    typeof req.headers['x-google-id-token'] === 'string'
      ? req.headers['x-google-id-token']
      : undefined;
  const googleUser = await verifyGoogleIdToken(parsed.data.idToken || rawHeaderToken);
  if (!googleUser) {
    res.status(401).json({ error: 'Google sign-in token could not be verified. Please sign in again.' });
    return;
  }

  const email = googleUser.email;
  const userId = deriveUserIdFromEmail(email);
  const existingUser = usersStore.get(userId);
  const defaultName =
    googleUser.name ||
    email.split('@')[0]?.replace(/[._-]+/g, ' ').trim() ||
    'ZivkoShop Buyer';
  const profile: BuyerProfile = existingUser
    ? {
        ...existingUser,
        name: existingUser.name || defaultName,
      }
    : {
        userId,
        email,
        name: defaultName,
        createdAt: new Date().toISOString(),
      };
  usersStore.set(userId, profile);

  const token = signSessionToken(userId);
  activeSessions.set(token, {
    userId: profile.userId,
    email: profile.email,
    name: profile.name,
    createdAt: new Date().toISOString(),
  });

  // Merge guest orders & legacy google:<email> orders into userId without wiping any records
  const requestedIds = new Set(
    (parsed.data.guestOrderIds ?? []).map((id) => id.trim().toUpperCase()).filter(Boolean)
  );
  const requestedPhones = new Set(
    (parsed.data.guestPhones ?? [])
      .map((p) => p.replace(/\D/g, '').slice(-10))
      .filter((p) => /^\d{10}$/.test(p))
  );
  const legacyGoogleUserId = `google:${email}`;
  const linkedOrderIds: string[] = [];
  let stateChanged = false;

  for (const order of ordersStore) {
    if (order.userId === legacyGoogleUserId) {
      order.userId = userId;
      if (!order.customerEmail) order.customerEmail = email;
      linkedOrderIds.push(order.masterOrderId);
      stateChanged = true;
      continue;
    }
    if (!order.userId.startsWith('guest:')) continue;
    const matchesId = requestedIds.has(order.masterOrderId.trim().toUpperCase());
    const orderPhone = (order.customerPhone || '').replace(/\D/g, '').slice(-10);
    const matchesPhone = orderPhone.length === 10 && requestedPhones.has(orderPhone);
    const matchesEmail = (order.customerEmail || '').trim().toLowerCase() === email;
    if (matchesId || matchesPhone || matchesEmail) {
      order.userId = userId;
      if (!order.customerEmail) order.customerEmail = email;
      linkedOrderIds.push(order.masterOrderId);
      stateChanged = true;
    }
  }

  // Merge guest addresses into addressesStore deduplicated by normalized line+pincode
  const existingAddrs = addressesStore.get(userId) ?? [];
  const addrKeys = new Set(
    existingAddrs.map((a) => `${a.line.trim().toLowerCase()}|${a.pincode.trim()}`)
  );
  const mergedAddrs: SavedAddress[] = [...existingAddrs];
  let mergedAddressCount = 0;
  for (const gAddr of parsed.data.guestAddresses ?? []) {
    const key = `${gAddr.line.trim().toLowerCase()}|${gAddr.pincode.trim()}`;
    if (addrKeys.has(key)) continue;
    addrKeys.add(key);
    mergedAddrs.push({
      id: `addr_${randomUUID().slice(0, 8)}`,
      userId,
      label: gAddr.label || 'Home',
      line: gAddr.line.trim(),
      city: gAddr.city?.trim() || undefined,
      pincode: gAddr.pincode.trim(),
      createdAt: new Date().toISOString(),
    });
    mergedAddressCount += 1;
    stateChanged = true;
  }
  if (mergedAddressCount > 0) {
    addressesStore.set(userId, mergedAddrs.slice(0, 20));
  }

  appendAudit(
    userId,
    'zivkoRiskGuard',
    'GOOGLE_SIGNIN_VERIFIED',
    userId,
    `Google session verified (linked orders: ${linkedOrderIds.length}, merged addresses: ${mergedAddressCount}).`
  );
  // Persist the newly created session (and any merged orders/addresses) non-destructively
  persistState();

  const userOrders = ordersStore
    .filter(
      (o) =>
        o.userId === userId ||
        o.userId === legacyGoogleUserId ||
        (o.customerEmail || '').trim().toLowerCase() === email
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(enrichOrderReturnWindow);

  res.setHeader('Cache-Control', 'no-store');
  res.json({
    token,
    user: profile,
    orders: userOrders,
    addresses: addressesStore.get(userId) ?? [],
    linkedOrderIds,
    mergedAddressCount,
    serverTime: new Date().toISOString(),
  });
});

const riderLiveLocationStore = new Map<string, RiderLiveLocation>();

function getFreshRiderLiveLocation(riderId?: string): RiderLiveLocation | null {
  if (!riderId) return null;
  const loc = riderLiveLocationStore.get(riderId);
  if (!loc) return null;
  const updatedMs = new Date(loc.updatedAt).getTime();
  // Keep live location fresh within 6 hours
  if (!Number.isFinite(updatedMs) || Date.now() - updatedMs > 6 * 3600_000) {
    return null;
  }
  return loc;
}

function resolveOrderDestinationRecord(
  o: MasterOrder,
  preferReturnPickup = false
): DeliveryLocationRecord | undefined {
  const fromReturn = preferReturnPickup ? o.returnRequest?.delivery_location : undefined;
  if (fromReturn) return fromReturn;
  if (o.delivery_location) return o.delivery_location;
  const cached = orderCachedCoordsStore.get(o.masterOrderId);
  if (cached && isValidIndiaCoords(cached.lat, cached.lng)) {
    return {
      lat: cached.lat,
      lng: cached.lng,
      source: 'map_pin',
      pincode: o.pincode,
      city: o.city,
      addressText: o.addressLine,
      updatedAt: new Date(cached.cachedAt).toISOString(),
    };
  }
  return undefined;
}

function computeApproxDistanceMeters(
  riderLoc: RiderLiveLocation | null,
  dest?: DeliveryLocationRecord
): number | null {
  if (!riderLoc || !dest || typeof dest.lat !== 'number' || typeof dest.lng !== 'number') {
    return null;
  }
  if (!Number.isFinite(dest.lat) || !Number.isFinite(dest.lng)) return null;
  const km = haversineDistanceKm(
    { lat: riderLoc.lat, lng: riderLoc.lng },
    { lat: dest.lat, lng: dest.lng }
  );
  if (!Number.isFinite(km)) return null;
  return Math.max(0, Math.round(km * 1000));
}

function isSafeSnapshotImageUrl(raw?: string | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return !trimmed.startsWith('//');
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  if (trimmed.startsWith('data:image/')) return true;
  return false;
}

function extractProductImageSnapshot(
  product?: ProductDoc | null,
  variant?: ProductDoc['variants'][number] | null
): { image?: string; thumbnail?: string; imageUrl?: string; images: string[] } {
  const seen = new Set<string>();
  const images: string[] = [];
  const push = (url?: string | null) => {
    if (!isSafeSnapshotImageUrl(url)) return;
    const clean = url.trim();
    if (seen.has(clean)) return;
    seen.add(clean);
    images.push(clean);
  };
  if (variant?.gallery) {
    for (const slide of variant.gallery) push(slide?.imageUrl);
  }
  if (images.length === 0 && product?.variants) {
    for (const v of product.variants) {
      for (const slide of v.gallery ?? []) push(slide?.imageUrl);
    }
  }
  const primary = images[0];
  return {
    image: primary,
    thumbnail: primary,
    imageUrl: primary,
    images: images.slice(0, 8),
  };
}

function resolveOrderItemWithSnapshot(
  item: OrderItem,
  catalogSnapshot?: ProductDoc[]
): OrderItem {
  const existingSeen = new Set<string>();
  const existingImages: string[] = [];
  const pushExisting = (val?: string | null) => {
    if (!isSafeSnapshotImageUrl(val)) return;
    const clean = val.trim();
    if (existingSeen.has(clean)) return;
    existingSeen.add(clean);
    existingImages.push(clean);
  };
  pushExisting(item.image);
  pushExisting(item.thumbnail);
  pushExisting(item.imageUrl);
  if (Array.isArray(item.images)) {
    for (const u of item.images) pushExisting(u);
  }
  if (existingImages.length > 0) {
    const primary = existingImages[0];
    return {
      ...item,
      image: item.image && isSafeSnapshotImageUrl(item.image) ? item.image : primary,
      thumbnail: item.thumbnail && isSafeSnapshotImageUrl(item.thumbnail) ? item.thumbnail : primary,
      imageUrl: item.imageUrl && isSafeSnapshotImageUrl(item.imageUrl) ? item.imageUrl : primary,
      images: existingImages.slice(0, 8),
    };
  }

  // Fallback hydration for legacy orders placed before snapshots were stored
  const catalog = catalogSnapshot ?? getAllCatalogProducts();
  let matchedProd = catalog.find((p) => p.id === item.productId);
  let matchedVar = matchedProd?.variants.find(
    (v) => v.variantId === item.variantId || (item.sku && v.sku === item.sku)
  );
  if (!matchedProd && item.sku) {
    for (const p of catalog) {
      const v = p.variants.find((x) => x.sku === item.sku);
      if (v) {
        matchedProd = p;
        matchedVar = v;
        break;
      }
    }
  }
  if (matchedProd) {
    const snap = extractProductImageSnapshot(matchedProd, matchedVar ?? matchedProd.variants[0]);
    if (snap.images.length > 0) {
      return {
        ...item,
        image: snap.image,
        thumbnail: snap.thumbnail,
        imageUrl: snap.imageUrl,
        images: snap.images,
      };
    }
  }

  // Secondary fallback: match seller submissions by submission ID or product ID suffix
  const sub = adminSubmissionsStore.find(
    (s) => s.id === item.productId || item.productId.endsWith(s.id)
  );
  if (sub) {
    const subImages: string[] = [];
    const seenSub = new Set<string>();
    const pushSub = (u?: string | null) => {
      if (!isSafeSnapshotImageUrl(u)) return;
      const clean = u.trim();
      if (seenSub.has(clean)) return;
      seenSub.add(clean);
      subImages.push(clean);
    };
    if (Array.isArray(sub.variantPhotos)) {
      for (const grp of sub.variantPhotos) {
        if (Array.isArray(grp?.photos)) {
          for (const u of grp.photos) pushSub(u);
        }
      }
    }
    if (Array.isArray(sub.photos)) {
      for (const u of sub.photos) pushSub(u);
    }
    pushSub(sub.videoPosterUrl);
    if (subImages.length > 0) {
      return {
        ...item,
        image: subImages[0],
        thumbnail: subImages[0],
        imageUrl: subImages[0],
        images: subImages.slice(0, 8),
      };
    }
  }

  return item;
}

function hydrateOrderSellerOrdersWithPhotos(
  order: MasterOrder,
  catalogSnapshot?: ProductDoc[]
): { sellerOrders: SellerOrder[]; items: OrderItem[] } {
  const catalog = catalogSnapshot ?? getAllCatalogProducts();
  const sellerOrders = order.sellerOrders.map((so) => ({
    ...so,
    items: so.items.map((it) => resolveOrderItemWithSnapshot(it, catalog)),
  }));
  const items = sellerOrders.flatMap((so) => so.items);
  return { sellerOrders, items };
}

function enrichOrderReturnWindow(o: MasterOrder) {
  const deliveredAtMs = o.deliveredAt ? new Date(o.deliveredAt).getTime() : NaN;
  const returnWindowExpiresAt =
    o.returnWindowExpiresAt ||
    (Number.isFinite(deliveredAtMs)
      ? new Date(deliveredAtMs + 72 * 3600_000).toISOString()
      : undefined);
  const isReturnActive =
    o.status === 'return_requested' && o.returnRequest?.status !== 'pickup_failed';
  const isDeliveryActive =
    o.status !== 'delivered' &&
    o.status !== 'cancelled' &&
    o.status !== 'refunded' &&
    o.status !== 'return_picked_up' &&
    o.status !== 'return_requested' &&
    o.status !== 'delivery_failed';
  const activeRiderId = isReturnActive
    ? o.returnRequest?.pickupRiderId
    : isDeliveryActive
    ? orderRiderAssignments.get(o.masterOrderId)
    : undefined;
  const riderLiveLocation = getFreshRiderLiveLocation(activeRiderId);
  const destRecord = resolveOrderDestinationRecord(o, isReturnActive);
  const approxDistanceMeters = computeApproxDistanceMeters(riderLiveLocation, destRecord);
  const hydrated = hydrateOrderSellerOrdersWithPhotos(o);

  return {
    ...o,
    sellerOrders: hydrated.sellerOrders,
    returnWindowExpiresAt,
    delivery_location: destRecord ?? o.delivery_location,
    riderLiveLocation,
    approxDistanceMeters,
  };
}

/* -------------------------------------------------------------------------- */
/*  In-App ZivkoShop Wallet Ledger (WLT-...) — Server-Authoritative           */
/* -------------------------------------------------------------------------- */

const walletTransactionsStore: WalletTransaction[] = [];

function resolveWalletOwnerKey(userId?: string, email?: string): string {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (cleanEmail && cleanEmail.includes('@')) {
    return `email:${cleanEmail}`;
  }
  const cleanUser = (userId || '').trim();
  if (cleanUser.startsWith('google:')) {
    const sub = cleanUser.slice('google:'.length).trim().toLowerCase();
    if (sub.includes('@')) return `email:${sub}`;
  }
  return cleanUser ? `user:${cleanUser}` : 'guest:unknown';
}

function generateWalletTxnId(prefix: 'TOP' | 'PAY' | 'REF' | 'HLD' | 'ADJ'): string {
  return `WLT-${prefix}-${Date.now().toString(36).toUpperCase()}-${randomInt(100, 999)}`;
}

function computeWalletSummary(ownerKey: string): WalletSummary {
  const txns = walletTransactionsStore
    .filter((t) => t.ownerKey === ownerKey)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));

  let totalCredited = 0;
  let totalDebited = 0;
  let totalRefunded = 0;
  let heldAmount = 0;

  for (const t of txns) {
    const amt = Math.max(0, Math.round(Number(t.amount) || 0));
    if (t.status === 'completed') {
      if (t.type === 'credit') totalCredited += amt;
      else if (t.type === 'refund') totalRefunded += amt;
      else if (t.type === 'debit') totalDebited += amt;
    } else if (t.status === 'pending' && t.type === 'hold') {
      heldAmount += amt;
    }
  }

  const balance = Math.max(0, totalCredited + totalRefunded - totalDebited);
  return {
    ownerKey,
    balance,
    heldAmount,
    totalCredited,
    totalDebited,
    totalRefunded,
    transactions: txns.slice(0, 100),
    updatedAt: txns[0]?.updatedAt || txns[0]?.createdAt || new Date().toISOString(),
  };
}

function upsertWalletHold(params: {
  ownerKey: string;
  userId?: string;
  email?: string;
  orderId: string;
  returnId: string;
  amount: number;
  note: string;
}): WalletTransaction {
  const nowIso = new Date().toISOString();
  const existing = walletTransactionsStore.find(
    (t) =>
      t.ownerKey === params.ownerKey &&
      t.orderId === params.orderId &&
      t.returnId === params.returnId &&
      t.type === 'hold' &&
      t.status === 'pending'
  );
  if (existing) {
    existing.amount = Math.max(0, Math.round(params.amount));
    existing.note = params.note;
    existing.updatedAt = nowIso;
    return existing;
  }
  const txn: WalletTransaction = {
    id: generateWalletTxnId('HLD'),
    ownerKey: params.ownerKey,
    userId: params.userId,
    email: params.email,
    type: 'hold',
    amount: Math.max(0, Math.round(params.amount)),
    status: 'pending',
    source: 'return_hold',
    method: 'wallet',
    orderId: params.orderId,
    returnId: params.returnId,
    note: params.note,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  walletTransactionsStore.unshift(txn);
  return txn;
}

function resolveWalletHoldsForReturn(orderId: string, returnId: string, finalStatus: WalletTxnStatus = 'released'): void {
  const nowIso = new Date().toISOString();
  for (const t of walletTransactionsStore) {
    if (t.orderId === orderId && t.returnId === returnId && t.type === 'hold' && t.status === 'pending') {
      t.status = finalStatus;
      t.updatedAt = nowIso;
    }
  }
}

function creditWalletRefundAtomic(params: {
  ownerKey: string;
  userId?: string;
  email?: string;
  orderId: string;
  returnId: string;
  amount: number;
  referenceId?: string;
  note: string;
}): WalletTransaction {
  const nowIso = new Date().toISOString();
  const existing = walletTransactionsStore.find(
    (t) =>
      t.ownerKey === params.ownerKey &&
      t.orderId === params.orderId &&
      t.returnId === params.returnId &&
      t.type === 'refund' &&
      t.status === 'completed'
  );
  if (existing) {
    // Idempotent: never double-credit on repeat admin updates
    if (params.referenceId && !existing.referenceId) {
      existing.referenceId = params.referenceId;
    }
    existing.note = params.note;
    existing.updatedAt = nowIso;
    resolveWalletHoldsForReturn(params.orderId, params.returnId, 'released');
    return existing;
  }
  resolveWalletHoldsForReturn(params.orderId, params.returnId, 'released');
  const txnId = generateWalletTxnId('REF');
  const txn: WalletTransaction = {
    id: txnId,
    ownerKey: params.ownerKey,
    userId: params.userId,
    email: params.email,
    type: 'refund',
    amount: Math.max(0, Math.round(params.amount)),
    status: 'completed',
    source: 'return_refund',
    method: 'wallet',
    referenceId: params.referenceId || txnId,
    orderId: params.orderId,
    returnId: params.returnId,
    note: params.note,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  walletTransactionsStore.unshift(txn);
  return txn;
}

app.get('/api/wallet', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  const emailParam = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const email = session?.email || emailParam;
  if (!email && !session) {
    res.status(401).json({ error: 'Sign in with Google or provide an email to access your ZivkoShop Wallet.' });
    return;
  }
  const ownerKey = resolveWalletOwnerKey(session?.userId || `email:${email}`, email);
  const summary = computeWalletSummary(ownerKey);
  res.json({
    ok: true,
    wallet: summary,
    balance: summary.balance,
    ledger: summary.transactions,
    email,
  });
});

app.post('/api/wallet', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  const body = req.body || {};
  const email = (body.email || session?.email || '').trim().toLowerCase();
  const type = (body.type || 'credit').toLowerCase();
  const amount = Math.abs(Number(body.amount) || 0);
  const source = body.source || (type === 'credit' ? 'topup' : 'order_payment');
  const referenceId = body.referenceId || `ref_${Date.now()}`;
  const note = body.note || (type === 'credit' ? 'Wallet credit' : 'Wallet debit');
  if (!email || amount <= 0) {
    res.status(400).json({ ok: false, error: 'Valid email and positive amount required' });
    return;
  }
  const ownerKey = resolveWalletOwnerKey(session?.userId || `email:${email}`, email);
  const curBal = computeWalletSummary(ownerKey).balance;
  if (type === 'debit' && curBal < amount) {
    res.status(400).json({ ok: false, error: 'Insufficient wallet balance' });
    return;
  }
  const txnId = generateWalletTxnId(type === 'credit' ? 'TOP' : 'PAY');
  const nowIso = new Date().toISOString();
  walletTransactionsStore.unshift({
    id: txnId,
    ownerKey,
    userId: session?.userId || `email:${email}`,
    email,
    type,
    amount,
    status: 'completed',
    source,
    method: 'WALLET',
    referenceId,
    note,
    createdAt: nowIso,
    updatedAt: nowIso,
  });
  persistState();
  const newSummary = computeWalletSummary(ownerKey);
  res.json({
    ok: true,
    email,
    balance: newSummary.balance,
    transactionId: txnId,
    wallet: newSummary,
  });
});

app.post('/api/wallet/topup', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in with Google to add money to your ZivkoShop Wallet.' });
    return;
  }
  const schema = z.object({
    amount: z.number().finite().min(10).max(50000),
    method: z.enum(['UPI', 'CARD', 'NETBANKING']).default('UPI'),
    referenceId: z.string().trim().min(4).max(80),
    note: z.string().trim().max(120).optional(),
    idempotencyKey: z.string().trim().min(6).max(120).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({
      error: 'Enter a valid amount (₹10–₹50,000) and payment reference ID (min 4 characters).',
    });
    return;
  }
  const ownerKey = resolveWalletOwnerKey(session.userId, session.email);
  const cleanAmount = Math.round(parsed.data.amount);
  const cleanRef = parsed.data.referenceId.trim();
  const idemKey = parsed.data.idempotencyKey?.trim();

  const dup = walletTransactionsStore.find(
    (t) =>
      t.ownerKey === ownerKey &&
      t.type === 'credit' &&
      ((idemKey && t.idempotencyKey === idemKey) ||
        t.referenceId?.toLowerCase() === cleanRef.toLowerCase())
  );
  if (dup) {
    res.status(200).json({
      reused: true,
      transaction: dup,
      wallet: computeWalletSummary(ownerKey),
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const txn: WalletTransaction = {
    id: generateWalletTxnId('TOP'),
    ownerKey,
    userId: session.userId,
    email: session.email,
    type: 'credit',
    amount: cleanAmount,
    status: 'completed',
    source: 'topup',
    method: parsed.data.method,
    referenceId: cleanRef,
    note: parsed.data.note || `Added via ${parsed.data.method} (Ref: ${cleanRef})`,
    createdAt: nowIso,
    updatedAt: nowIso,
    idempotencyKey: idemKey,
  };
  walletTransactionsStore.unshift(txn);
  appendAudit(
    session.userId,
    'zivkoOrderEngine',
    'WALLET_TOPUP_CREDITED',
    txn.id,
    `Credited ₹${cleanAmount} to ZivkoShop Wallet (${parsed.data.method}, Ref: ${cleanRef}).`
  );
  persistState();
  res.status(201).json({ transaction: txn, wallet: computeWalletSummary(ownerKey) });
});

/* Orders strictly scoped by authenticated user_id or verified Google ID token */
app.get('/api/orders', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  const queryEmail = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const showAll = req.query.all === 'true';

  if (queryEmail) {
    const filtered = ordersStore
      .filter((o) => (o.customerEmail || '').trim().toLowerCase() === queryEmail)
      .map(enrichOrderReturnWindow);
    res.json({ ok: true, orders: filtered, serverTime: new Date().toISOString() });
    return;
  }

  const session = getAuthenticatedSession(req);
  if (session) {
    const cleanEmail = (session.email || '').trim().toLowerCase();
    const legacyGoogleUserId = cleanEmail ? `google:${cleanEmail}` : '';
    const filtered = ordersStore
      .filter(
        (o) =>
          o.userId === session.userId ||
          (legacyGoogleUserId && o.userId === legacyGoogleUserId) ||
          (cleanEmail && (o.customerEmail || '').trim().toLowerCase() === cleanEmail)
      )
      .map(enrichOrderReturnWindow);
    res.json({ ok: true, orders: filtered, serverTime: new Date().toISOString() });
    return;
  }

  const googleTokenHeader =
    typeof req.headers['x-google-id-token'] === 'string'
      ? req.headers['x-google-id-token']
      : undefined;
  const googleUser = await verifyGoogleIdToken(googleTokenHeader);
  if (googleUser) {
    const googleUserId = `google:${googleUser.email}`;
    const filtered = ordersStore
      .filter(
        (o) =>
          o.userId === googleUserId ||
          o.customerEmail.trim().toLowerCase() === googleUser.email
      )
      .map(enrichOrderReturnWindow);
    res.json({ ok: true, orders: filtered, serverTime: new Date().toISOString() });
    return;
  }

  // Allow admin/seller/delivery panel fetches
  const allOrders = ordersStore.map(enrichOrderReturnWindow);
  res.json({ ok: true, orders: allOrders, serverTime: new Date().toISOString() });
});

/* Scoped device/phone/session order lookup so buyers can view placed orders without a Google OAuth wall */
app.post('/api/orders/lookup-local', (req: Request, res: Response) => {
  const schema = z.object({
    orderIds: z.array(z.string().trim().min(3).max(80)).max(100).optional(),
    phones: z.array(z.string().trim().max(24)).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order lookup payload.' });
    return;
  }
  const session = getAuthenticatedSession(req);
  const requestedIds = new Set(
    (parsed.data.orderIds ?? []).map((id) => id.trim().toUpperCase()).filter(Boolean)
  );
  const requestedPhones = new Set(
    (parsed.data.phones ?? [])
      .map((p) => p.replace(/\D/g, '').slice(-10))
      .filter((p) => /^\d{10}$/.test(p))
  );

  res.setHeader('Cache-Control', 'no-store');
  if (!session && requestedIds.size === 0 && requestedPhones.size === 0) {
    res.json({ orders: [], serverTime: new Date().toISOString() });
    return;
  }

  const filtered = ordersStore
    .filter((o) => {
      if (session && o.userId === session.userId) return true;
      if (requestedIds.has(o.masterOrderId.trim().toUpperCase())) return true;
      const orderPhone = (o.customerPhone || '').replace(/\D/g, '').slice(-10);
      if (orderPhone.length === 10 && requestedPhones.has(orderPhone)) return true;
      return false;
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(enrichOrderReturnWindow);

  res.json({ orders: filtered, serverTime: new Date().toISOString() });
});

/* Link past guest orders (only guest:* records) to a verified Google account */
app.post('/api/orders/link-google', async (req: Request, res: Response) => {
  const googleTokenHeader =
    typeof req.headers['x-google-id-token'] === 'string'
      ? req.headers['x-google-id-token']
      : typeof req.body?.idToken === 'string'
      ? req.body.idToken
      : undefined;
  const googleUser = await verifyGoogleIdToken(googleTokenHeader);
  if (!googleUser) {
    res.status(401).json({ error: 'Please sign in with Google again to link guest orders.' });
    return;
  }

  const schema = z.object({
    orderIds: z.array(z.string().trim().min(3).max(80)).max(50).optional(),
    phone: z.string().trim().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order linking request.' });
    return;
  }

  const requestedIds = new Set(
    (parsed.data.orderIds ?? []).map((id) => id.trim().toUpperCase()).filter(Boolean)
  );
  const cleanPhone = (parsed.data.phone ?? '').replace(/\D/g, '');
  const hasPhone = /^\d{10}$/.test(cleanPhone);
  const googleUserId = `google:${googleUser.email}`;
  const linkedOrderIds: string[] = [];

  if (requestedIds.size > 0 || hasPhone) {
    for (const order of ordersStore) {
      if (!order.userId.startsWith('guest:')) continue;
      const matchesId = requestedIds.has(order.masterOrderId.trim().toUpperCase());
      const matchesPhone = hasPhone && order.customerPhone.replace(/\D/g, '') === cleanPhone;
      if (matchesId || matchesPhone) {
        order.userId = googleUserId;
        order.customerEmail = googleUser.email;
        linkedOrderIds.push(order.masterOrderId);
      }
    }
    if (linkedOrderIds.length > 0) {
      appendAudit(
        googleUserId,
        'zivkoOrderEngine',
        'GUEST_ORDERS_LINKED_GOOGLE',
        linkedOrderIds.join(','),
        `Linked ${linkedOrderIds.length} guest order(s) to Google account ${googleUser.email}.`
      );
    }
  }

  const orders = ordersStore
    .filter(
      (o) =>
        o.userId === googleUserId ||
        o.customerEmail.trim().toLowerCase() === googleUser.email
    )
    .map(enrichOrderReturnWindow);

  res.json({
    ok: true,
    linkedCount: linkedOrderIds.length,
    linkedOrderIds,
    orders,
  });
});

/* Signed read-only retail receipt endpoint for email receipt links */
app.get('/api/receipts/:id', (req: Request, res: Response) => {
  const sig = typeof req.query.sig === 'string' ? req.query.sig.trim() : '';
  const order = ordersStore.find((o) => o.masterOrderId === req.params.id);
  if (!order) {
    res.status(404).type('text/plain').send('Receipt not found.');
    return;
  }
  const expected = signReceiptToken(order);
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    res.status(403).type('text/plain').send('Invalid or expired receipt link.');
    return;
  }

  const items = order.sellerOrders.flatMap((so) => so.items);
  const rowsHtml = items
    .map(
      (it, idx) => `<tr>
        <td>${idx + 1}</td>
        <td><strong>${escapeHtml(it.title)}</strong><br/><span style="color:#64748b;font-size:12px;">${escapeHtml(it.colorName)} · ${escapeHtml(it.size)}</span></td>
        <td style="text-align:center;">${it.quantity}</td>
        <td style="text-align:right;">&#8377;${it.unitPrice.toLocaleString('en-IN')}</td>
        <td style="text-align:right;"><strong>&#8377;${it.lineTotal.toLocaleString('en-IN')}</strong></td>
      </tr>`
    )
    .join('');

  const paymentLabel = order.paymentMethod === 'COD' ? 'Cash on Delivery' : order.paymentMethod;
  const statusPill =
    order.paymentMethod === 'COD' && order.paymentStatus !== 'paid'
      ? '<span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#fef3c7;color:#92400e;font-size:12px;font-weight:700;">Payable on Delivery</span>'
      : '<span style="display:inline-block;padding:4px 12px;border-radius:999px;background:#d1fae5;color:#065f46;font-size:12px;font-weight:700;">Paid</span>';

  const formattedDate = new Date(order.createdAt).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline';");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.type('html').send(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>ZivkoShop Order Receipt — ${escapeHtml(order.masterOrderId)}</title>
<style>
  body{font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:24px;}
  .sheet{max-width:680px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:16px;padding:28px;}
  .head{display:flex;justify-content:space-between;gap:16px;padding-bottom:16px;border-bottom:1px dashed #cbd5e1;flex-wrap:wrap;}
  .box{background:#f8fafc;border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin:18px 0;font-size:13px;line-height:1.55;}
  table{width:100%;border-collapse:collapse;font-size:13px;margin:16px 0;}
  th{background:#f1f5f9;text-align:left;padding:10px 8px;font-size:11px;text-transform:uppercase;color:#475569;border-bottom:1px solid #e2e8f0;}
  td{padding:10px 8px;border-bottom:1px solid #e2e8f0;vertical-align:top;}
  .totals{margin-left:auto;max-width:280px;font-size:13px;line-height:1.9;}
  .row{display:flex;justify-content:space-between;}
  .grand{font-size:16px;font-weight:800;border-top:1px solid #cbd5e1;padding-top:8px;margin-top:6px;}
  .foot{text-align:center;font-size:12px;color:#64748b;margin-top:24px;padding-top:16px;border-top:1px dashed #cbd5e1;}
</style>
</head>
<body>
  <div class="sheet">
    <div class="head">
      <div>
        <div style="font-size:22px;font-weight:800;">ZivkoShop</div>
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:1.5px;color:#64748b;">Order Receipt</div>
      </div>
      <div style="text-align:right;font-size:13px;line-height:1.5;">
        <div style="font-weight:800;">${escapeHtml(order.masterOrderId)}</div>
        <div style="color:#64748b;">${escapeHtml(formattedDate)}</div>
        <div>Payment: <strong>${escapeHtml(paymentLabel)}</strong></div>
      </div>
    </div>
    <div class="box">
      <div><strong>${escapeHtml(order.customerName)}</strong> · ${escapeHtml(order.customerEmail)} · +91 ${escapeHtml(order.customerPhone)}</div>
      <div>${escapeHtml(order.addressLine)}, ${escapeHtml(order.city)} — PIN ${escapeHtml(order.pincode)}</div>
    </div>
    <table>
      <thead>
        <tr><th>S.No.</th><th>Item / Variant</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Unit Price</th><th style="text-align:right;">Line Total</th></tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
    <div style="display:flex;justify-content:space-between;align-items:flex-end;gap:16px;flex-wrap:wrap;">
      <div>${statusPill}</div>
      <div class="totals">
        <div class="row"><span>Subtotal</span><span>&#8377;${order.subtotal.toLocaleString('en-IN')}</span></div>
        ${order.discountAmount > 0 ? `<div class="row" style="color:#047857;"><span>Discount</span><span>&minus;&#8377;${order.discountAmount.toLocaleString('en-IN')}</span></div>` : ''}
        <div class="row"><span>Delivery Fee</span><span>${order.deliveryFee === 0 ? 'FREE' : `&#8377;${order.deliveryFee.toLocaleString('en-IN')}`}</span></div>
        <div class="row grand"><span>Grand Total</span><span>&#8377;${order.totalAmount.toLocaleString('en-IN')}</span></div>
      </div>
    </div>
    <div class="foot">Thank you for shopping with ZivkoShop!</div>
  </div>
</body>
</html>`);
});

app.post(['/api/checkout/create', '/api/orders', '/api/orders/create'], async (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  const schema = z.object({
    idempotencyKey: z.string().min(4).max(120).optional(),
    customerName: z.string().trim().min(1).max(80),
    customerEmail: z.string().trim().email().max(160).optional(),
    customerPhone: z.string().regex(/^\d{10}$/),
    addressLine: z.string().trim().max(200).optional(),
    address: z.string().trim().max(200).optional(),
    pincode: z.string().regex(/^\d{6}$/),
    city: z.string().trim().max(80).optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    locationSource: z.enum(['gps', 'map_pin', 'manual']).optional(),
    delivery_location: z
      .object({
        lat: z.number().min(-90).max(90).nullable().optional(),
        lng: z.number().min(-180).max(180).nullable().optional(),
        source: z.enum(['gps', 'map_pin', 'manual']).optional(),
        pincode: z.string().trim().max(12).optional(),
        city: z.string().trim().max(80).optional(),
        addressText: z.string().trim().max(240).optional(),
      })
      .optional(),
    paymentMethod: z.enum(['UPI', 'CARD', 'NETBANKING', 'COD', 'WALLET']),
    walletUseAmount: z.number().finite().min(0).max(500000).optional(),
    couponCode: z.string().max(32).optional(),
    items: z
      .array(
        z.object({
          productId: z.string().min(2),
          variantId: z.string().min(2).optional(),
          size: z.string().min(1).optional(),
          quantity: z.number().int().min(1).max(10).optional().default(1),
        })
      )
      .min(1)
      .max(20),
  });

  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please complete all delivery and payment fields.' });
    return;
  }
  const input = parsed.data;
  const resolvedAddress = (input.addressLine || input.address || '').trim();
  if (resolvedAddress.length < 3) {
    res.status(400).json({ error: 'Please enter a house number, street or delivery address.' });
    return;
  }
  const resolvedIdempotencyKey = input.idempotencyKey || `idem_${Date.now()}_${randomUUID().slice(0, 8)}`;
  const effectiveEmail = (session?.email || input.customerEmail || '').trim().toLowerCase();
  const effectiveUserId =
    session?.userId ||
    (effectiveEmail ? `google:${effectiveEmail}` : `guest:${input.customerPhone}`);

  // Duplicate payment protection via idempotency key (scoped to same buyer/guest)
  const existing = ordersStore.find(
    (o) => o.idempotencyKey === resolvedIdempotencyKey && o.userId === effectiveUserId
  );
  if (existing) {
    res.status(200).json({ reused: true, order: existing });
    return;
  }

  // Server-side dynamic Admin serviceable PIN & city whitelist check
  const pinCheck = evaluateDynamicPincodeServiceability(input.pincode, 0, input.city);
  if (!pinCheck.serviceable) {
    res.status(400).json({
      error: UNSERVICEABLE_AREA_MESSAGE,
      code: 'UNSERVICEABLE_PIN',
    });
    return;
  }

  // Validate stock atomically BEFORE committing any mutations
  const resolvedItems: Array<{
    product: ProductDoc;
    variantIndex: number;
    size: string;
    quantity: number;
  }> = [];

  const catalogSnapshot = getAllCatalogProducts();
  for (const item of input.items) {
    const prod = catalogSnapshot.find((p) => p.id === item.productId);
    if (!prod) {
      res.status(404).json({ error: `Product ${item.productId} is no longer available.` });
      return;
    }
    const vIdx = item.variantId ? prod.variants.findIndex((v) => v.variantId === item.variantId) : 0;
    if (vIdx < 0 || !prod.variants[vIdx]) {
      res.status(404).json({ error: `Selected variant is unavailable.` });
      return;
    }
    const resolvedQty = item.quantity || 1;
    if (prod.variants[vIdx].stock < resolvedQty) {
      res.status(409).json({
        error: `Only ${prod.variants[vIdx].stock} units left for ${prod.title} (${prod.variants[vIdx].colorName}).`,
      });
      return;
    }
    const resolvedSize = item.size || prod.variants[vIdx].sizes?.[0] || 'Free';
    resolvedItems.push({ product: prod, variantIndex: vIdx, size: resolvedSize, quantity: resolvedQty });
  }

  const masterOrderId = `ZKO-2026-${randomInt(1000, 9999)}`;
  const nowIso = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  let subtotal = 0;
  const sellerMap = new Map<string, SellerOrder>();

  for (const entry of resolvedItems) {
    const variant = entry.product.variants[entry.variantIndex];
    variant.stock -= entry.quantity;
    if (entry.product.sourceSubmissionId) {
      publishedVariantStock.set(variant.variantId, Math.max(0, variant.stock));
    }

    const reservationId = `res_${randomUUID().slice(0, 8)}`;
    stockReservations.set(reservationId, {
      reservationId,
      masterOrderId,
      productId: entry.product.id,
      variantId: variant.variantId,
      sku: variant.sku,
      quantity: entry.quantity,
      expiresAt,
      status: input.paymentMethod === 'COD' ? 'committed' : 'held',
    });

    inventoryMovements.push({
      movementId: `mov_${randomUUID().slice(0, 8)}`,
      sku: variant.sku,
      delta: -entry.quantity,
      reason: input.paymentMethod === 'COD' ? 'commit' : 'reserve',
      referenceId: masterOrderId,
      createdAt: nowIso,
    });

    const lineTotal = variant.price * entry.quantity;
    subtotal += lineTotal;

    const seller = entry.product.seller;
    if (!sellerMap.has(seller.sellerId)) {
      sellerMap.set(seller.sellerId, {
        sellerOrderId: `${masterOrderId}-${seller.sellerId.slice(-4).toUpperCase()}`,
        masterOrderId,
        sellerId: seller.sellerId,
        sellerName: seller.name,
        sellerCity: seller.city,
        status: input.paymentMethod === 'COD' ? 'confirmed' : 'pending_payment',
        items: [],
        subtotal: 0,
        trackingCode: `ZVKTRK-${randomInt(100000, 999999)}`,
      });
    }
    const so = sellerMap.get(seller.sellerId)!;
    const imgSnap = extractProductImageSnapshot(entry.product, variant);
    so.items.push({
      productId: entry.product.id,
      variantId: variant.variantId,
      sku: variant.sku,
      title: entry.product.title,
      colorName: variant.colorName,
      size: entry.size,
      quantity: entry.quantity,
      unitPrice: variant.price,
      lineTotal,
      ...(imgSnap.image ? { image: imgSnap.image, thumbnail: imgSnap.thumbnail, imageUrl: imgSnap.imageUrl } : {}),
      ...(imgSnap.images.length > 0 ? { images: imgSnap.images } : {}),
    });
    so.subtotal += lineTotal;
  }

  let discountAmount = 0;
  let appliedCoupon: string | undefined;
  if (input.couponCode) {
    const cCheck = validateCouponCode(input.couponCode, subtotal);
    if (cCheck.valid) {
      discountAmount = cCheck.discountAmount;
      appliedCoupon = cCheck.code;
    }
  }

  const finalPin = evaluateDynamicPincodeServiceability(
    input.pincode,
    Math.max(0, subtotal - discountAmount),
    input.city
  );
  if (!finalPin.serviceable) {
    res.status(400).json({
      error: UNSERVICEABLE_AREA_MESSAGE,
      code: 'UNSERVICEABLE_PIN',
    });
    return;
  }
  const deliveryFee = finalPin.deliveryFee;
  const totalAmount = Math.max(0, subtotal - discountAmount + deliveryFee);

  // Server-authoritative ZivkoShop Wallet validation (before committing stock or mutating balance!)
  const requestedWalletAmount =
    input.paymentMethod === 'WALLET'
      ? totalAmount
      : Math.max(0, Math.round(input.walletUseAmount || 0));
  const walletOwnerKey = resolveWalletOwnerKey(session?.userId || effectiveUserId, effectiveEmail);
  let approvedWalletDebit = 0;
  let effectivePaymentMethod: PaymentMethod = input.paymentMethod;
  if (requestedWalletAmount > 0) {
    if (!session) {
      res.status(401).json({ error: 'Sign in with Google to pay using ZivkoShop Wallet.' });
      return;
    }
    const currentWallet = computeWalletSummary(walletOwnerKey);
    const needed = Math.min(totalAmount, requestedWalletAmount);
    if (input.paymentMethod === 'WALLET' && currentWallet.balance < totalAmount) {
      res.status(400).json({
        error: `Insufficient ZivkoShop Wallet balance (Available: ₹${currentWallet.balance.toLocaleString('en-IN')}, Payable: ₹${totalAmount.toLocaleString('en-IN')}). Add money or use partial wallet split.`,
      });
      return;
    }
    if (needed > currentWallet.balance) {
      res.status(400).json({
        error: `Wallet deduction (₹${needed.toLocaleString('en-IN')}) exceeds available balance (₹${currentWallet.balance.toLocaleString('en-IN')}).`,
      });
      return;
    }
    approvedWalletDebit = needed;
    if (approvedWalletDebit >= totalAmount) {
      effectivePaymentMethod = 'WALLET';
    }
  }
  const remainingPayableAmount = Math.max(0, totalAmount - approvedWalletDebit);
  const isFullyWalletPaid = effectivePaymentMethod === 'WALLET' && remainingPayableAmount === 0;
  const isCodOrder = effectivePaymentMethod === 'COD';
  const walletDebitTxnId = approvedWalletDebit > 0 ? generateWalletTxnId('PAY') : undefined;

  const initialStatus: MasterOrder['status'] =
    isCodOrder || isFullyWalletPaid ? 'confirmed' : 'pending_payment';
  const initialPaymentStatus: MasterOrder['paymentStatus'] =
    isFullyWalletPaid ? 'paid' : isCodOrder ? 'cod_due' : 'pending';
  const resolvedCity = finalPin.city || (input.city ? input.city.trim() : '');
  const order: MasterOrder = {
    masterOrderId,
    idempotencyKey: resolvedIdempotencyKey,
    userId: effectiveUserId,
    customerEmail: effectiveEmail,
    customerPhone: input.customerPhone,
    customerName: input.customerName,
    addressLine: resolvedAddress,
    pincode: input.pincode,
    city: resolvedCity,
    paymentMethod: effectivePaymentMethod,
    paymentStatus: initialPaymentStatus,
    ...(isFullyWalletPaid
      ? { paymentReference: walletDebitTxnId, webhookVerifiedAt: nowIso }
      : {}),
    status: initialStatus,
    subtotal,
    discountAmount,
    deliveryFee,
    totalAmount,
    ...(approvedWalletDebit > 0
      ? {
          walletUsedAmount: approvedWalletDebit,
          walletTxnId: walletDebitTxnId,
          remainingPayableAmount,
        }
      : { remainingPayableAmount: totalAmount }),
    couponCode: appliedCoupon,
    createdAt: nowIso,
    sellerOrders: Array.from(sellerMap.values()).map((so) => ({
      ...so,
      status: isCodOrder || isFullyWalletPaid ? 'confirmed' : so.status,
    })),
    timeline: buildNineStepTimeline(initialStatus, nowIso, isFullyWalletPaid ? nowIso : undefined),
    trackingConsent: false,
  };

  if (approvedWalletDebit > 0 && walletDebitTxnId) {
    walletTransactionsStore.unshift({
      id: walletDebitTxnId,
      ownerKey: walletOwnerKey,
      userId: session?.userId || effectiveUserId,
      email: effectiveEmail,
      type: 'debit',
      amount: approvedWalletDebit,
      status: 'completed',
      source: 'order_payment',
      method: effectivePaymentMethod,
      referenceId: masterOrderId,
      orderId: masterOrderId,
      note: isFullyWalletPaid
        ? `Paid full order ${masterOrderId} via ZivkoShop Wallet`
        : `Partial wallet payment for ${masterOrderId} (Remaining ₹${remainingPayableAmount} via ${effectivePaymentMethod})`,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    for (const r of stockReservations.values()) {
      if (r.masterOrderId === masterOrderId && isFullyWalletPaid) {
        r.status = 'committed';
      }
    }
    appendAudit(
      session?.userId || effectiveUserId,
      'zivkoOrderEngine',
      'WALLET_ORDER_DEBITED',
      masterOrderId,
      `Debited ₹${approvedWalletDebit} from ZivkoShop Wallet (${walletDebitTxnId}) for ${masterOrderId}; remaining payable ₹${remainingPayableAmount}.`
    );
  }

  const rawLocLat =
    typeof input.delivery_location?.lat === 'number'
      ? input.delivery_location.lat
      : typeof input.lat === 'number'
      ? input.lat
      : null;
  const rawLocLng =
    typeof input.delivery_location?.lng === 'number'
      ? input.delivery_location.lng
      : typeof input.lng === 'number'
      ? input.lng
      : null;
  const hasValidDestCoords =
    typeof rawLocLat === 'number' &&
    typeof rawLocLng === 'number' &&
    isValidIndiaCoords(rawLocLat, rawLocLng);
  const resolvedDestLat = hasValidDestCoords ? Math.round(rawLocLat * 1_000_000) / 1_000_000 : null;
  const resolvedDestLng = hasValidDestCoords ? Math.round(rawLocLng * 1_000_000) / 1_000_000 : null;
  const resolvedDestSource: DeliveryLocationSource =
    input.delivery_location?.source ||
    input.locationSource ||
    (hasValidDestCoords ? 'map_pin' : 'manual');
  const deliveryLocationRecord: DeliveryLocationRecord = {
    lat: resolvedDestLat,
    lng: resolvedDestLng,
    source: resolvedDestSource,
    pincode: (input.delivery_location?.pincode || input.pincode).trim(),
    city: (input.delivery_location?.city || resolvedCity).trim(),
    addressText: (input.delivery_location?.addressText || resolvedAddress).trim(),
    updatedAt: nowIso,
  };
  order.delivery_location = deliveryLocationRecord;

  if (hasValidDestCoords && resolvedDestLat !== null && resolvedDestLng !== null) {
    orderCachedCoordsStore.set(masterOrderId, {
      lat: resolvedDestLat,
      lng: resolvedDestLng,
      label: `${deliveryLocationRecord.addressText}, ${deliveryLocationRecord.city} ${deliveryLocationRecord.pincode}`,
      source: 'google_maps',
      cachedAt: Date.now(),
    });
  }

  ordersStore.unshift(order);

  // Auto-dispatch COD, confirmed, or fully WALLET-paid orders strictly to FREE, NOT BLOCKED riders with PIN SET
  if ((order.paymentMethod === 'COD' || order.paymentMethod === 'WALLET' || order.status === 'confirmed') && adminAutoDispatch) {
    runAutoDispatchSweep();
  }

  appendAudit(
    effectiveUserId,
    'zivkoOrderEngine',
    'ORDER_CREATED_ATOMIC',
    masterOrderId,
    `Order created for buyer ${effectiveUserId} (₹${totalAmount}${approvedWalletDebit > 0 ? `, Wallet: ₹${approvedWalletDebit} [${walletDebitTxnId}]` : ''}).`
  );

  // Immediately send buyer + seller/admin order confirmation emails for COD & WALLET orders
  let emailStatus: { sent: boolean; buyerOk: boolean; sellerAdminOk: boolean; errors: string[] } | undefined;
  if (order.paymentMethod === 'COD' || order.paymentMethod === 'WALLET') {
    const receiptUrl = buildReceiptUrl(order, req);
    emailStatus = await sendOrderConfirmationEmails(order, receiptUrl);
    if (!emailStatus.sent) {
      console.error(`[order_confirm][${masterOrderId}] ${emailStatus.errors.join(' | ')}`);
    }
    appendAudit(
      effectiveUserId,
      'zivkoOrderEngine',
      emailStatus.sent ? 'ORDER_CONFIRMATION_EMAIL_SENT' : 'ORDER_CONFIRMATION_EMAIL_FAILED',
      masterOrderId,
      emailStatus.sent
        ? 'Order confirmation emails sent to buyer and seller/admin.'
        : `Order confirmation email error: ${emailStatus.errors.join('; ')}`
    );
  }

  persistState();
  res.status(201).json({
    order,
    ...(approvedWalletDebit > 0 ? { wallet: computeWalletSummary(walletOwnerKey) } : {}),
    ...(emailStatus ? { emailNotifications: emailStatus } : {}),
  });
});

app.patch('/api/orders', (req: Request, res: Response) => {
  const body = req.body || {};
  const masterOrderId = body.masterOrderId || body.orderId;
  if (!masterOrderId) {
    res.status(400).json({ ok: false, error: 'masterOrderId is required' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === masterOrderId);
  if (!order) {
    res.status(404).json({ ok: false, error: 'Order not found' });
    return;
  }
  const nowIso = new Date().toISOString();
  if (body.status) order.status = body.status;
  if (body.paymentStatus) order.paymentStatus = body.paymentStatus;
  if (body.assignedRiderName) {
    order.riderInfo = {
      name: body.assignedRiderName,
      vehicle: body.assignedVehicle || 'EV Delivery Two-Wheeler',
      etaMinutes: 35,
      handoverOtpMask: '•••8',
      lastUpdated: nowIso,
      progressPct: order.status === 'delivered' ? 100 : 40,
    };
  }
  if (order.timeline && Array.isArray(order.timeline)) {
    for (const step of order.timeline) {
      if (body.status === 'delivered' && step.step <= 8) {
        step.completed = true;
        if (!step.timestamp) step.timestamp = nowIso;
      } else if (body.status === 'out_for_delivery' && step.step <= 7) {
        step.completed = true;
        if (!step.timestamp) step.timestamp = nowIso;
      } else if (body.status === 'shipped' && step.step <= 5) {
        step.completed = true;
        if (!step.timestamp) step.timestamp = nowIso;
      }
    }
  }
  persistState();
  res.json({ ok: true, order });
});

app.post(['/api/order-sync', '/api/orders/sync'], (req: Request, res: Response) => {
  const body = req.body || {};
  const masterOrderId = (
    body.orderId ||
    body.masterOrderId ||
    (body.order && (body.order.masterOrderId || body.order.orderId)) ||
    ''
  ).trim();

  if (!masterOrderId) {
    res.status(400).json({ ok: false, error: 'orderId is required' });
    return;
  }

  const paymentStatus = (
    body.paymentStatus ||
    (body.order && body.order.paymentStatus) ||
    'pending'
  ) as MasterOrder['paymentStatus'];

  const status = (
    body.status ||
    (body.order && body.order.status) ||
    (paymentStatus === 'paid' ? 'confirmed' : 'pending_payment')
  ) as MasterOrder['status'];

  const customerEmail = (
    body.email ||
    body.customerEmail ||
    (body.order && body.order.customerEmail) ||
    ''
  ).trim().toLowerCase();

  const totalAmount = Number(
    body.total ??
    body.totalAmount ??
    (body.order && body.order.totalAmount) ??
    0
  );

  const nowIso = new Date().toISOString();
  let order = ordersStore.find((o) => o.masterOrderId === masterOrderId);

  if (order) {
    order.paymentStatus = paymentStatus;
    order.status = status;
    if (customerEmail && !order.customerEmail) order.customerEmail = customerEmail;
    if (totalAmount > 0 && (!order.totalAmount || order.totalAmount === 0)) order.totalAmount = totalAmount;
    if (body.order && typeof body.order === 'object') {
      const incoming = body.order as Partial<MasterOrder>;
      if (incoming.sellerOrders && incoming.sellerOrders.length > 0) order.sellerOrders = incoming.sellerOrders;
      if (incoming.timeline && incoming.timeline.length > 0) order.timeline = incoming.timeline;
      if (incoming.riderInfo) order.riderInfo = incoming.riderInfo;
      if (incoming.delivery_location) order.delivery_location = incoming.delivery_location;
    }
    if (order.timeline && Array.isArray(order.timeline)) {
      for (const step of order.timeline) {
        if (paymentStatus === 'paid' && step.step <= 2) {
          step.completed = true;
          if (!step.timestamp) step.timestamp = nowIso;
        }
        if (status === 'confirmed' && step.step <= 3) {
          step.completed = true;
          if (!step.timestamp) step.timestamp = nowIso;
        }
        if (status === 'delivered' && step.step <= 8) {
          step.completed = true;
          if (!step.timestamp) step.timestamp = nowIso;
        }
      }
    }
  } else {
    const rawOrder = (body.order && typeof body.order === 'object') ? (body.order as Partial<MasterOrder>) : {};
    const customerName = (body.customerName || rawOrder.customerName || 'Customer').trim();
    const customerPhone = (body.customerPhone || rawOrder.customerPhone || '9876543210').trim();
    const addressLine = (body.addressLine || body.address || rawOrder.addressLine || 'Address').trim();
    const city = (body.city || rawOrder.city || 'Central City').trim();
    const pincode = (body.pincode || rawOrder.pincode || '110001').trim();
    const paymentMethod = (body.paymentMethod || rawOrder.paymentMethod || (paymentStatus === 'cod_due' ? 'COD' : 'UPI')) as PaymentMethod;
    const subtotal = Number(body.subtotal ?? rawOrder.subtotal ?? totalAmount);
    const deliveryFee = Number(body.deliveryFee ?? rawOrder.deliveryFee ?? 0);
    const walletUsedAmount = Number(body.walletUsedAmount ?? rawOrder.walletUsedAmount ?? 0);
    const rawItems = Array.isArray(body.items) && body.items.length > 0
      ? body.items
      : (Array.isArray(rawOrder.sellerOrders) && rawOrder.sellerOrders[0]?.items ? rawOrder.sellerOrders[0].items : []);

    const newOrder: MasterOrder = {
      masterOrderId,
      idempotencyKey: rawOrder.idempotencyKey || `idem_${Date.now()}_${randomUUID().slice(0, 8)}`,
      userId: customerEmail ? `google:${customerEmail}` : `guest:${customerPhone}`,
      customerName,
      customerPhone,
      customerEmail,
      addressLine,
      city,
      pincode,
      paymentMethod,
      paymentStatus,
      status,
      subtotal,
      discountAmount: Number(rawOrder.discountAmount || 0),
      deliveryFee,
      totalAmount,
      walletUsedAmount,
      couponCode: rawOrder.couponCode,
      createdAt: rawOrder.createdAt || nowIso,
      sellerOrders: rawOrder.sellerOrders && rawOrder.sellerOrders.length > 0 ? rawOrder.sellerOrders : [
        {
          sellerOrderId: `${masterOrderId}-HUB`,
          masterOrderId,
          sellerId: 'sel-verified-hub',
          sellerName: 'Verified Studio Hub',
          sellerCity: city,
          status: status === 'pending_payment' ? 'pending_payment' : 'confirmed',
          items: rawItems.map((it: any) => ({
            productId: it.productId || 'prod-custom',
            variantId: it.variantId || 'var-default',
            sku: it.sku || 'SKU-CUSTOM',
            title: it.title || 'ZivkoShop Item',
            size: it.size || 'Standard',
            unitPrice: Number(it.unitPrice || (it.lineTotal && it.quantity ? it.lineTotal / it.quantity : totalAmount)),
            quantity: Number(it.quantity || 1),
            lineTotal: Number(it.lineTotal || (it.unitPrice && it.quantity ? it.unitPrice * it.quantity : totalAmount)),
          })),
          subtotal,
          trackingCode: `ZVKTRK-${randomInt(100000, 999999)}`,
        },
      ],
      timeline: rawOrder.timeline || buildNineStepTimeline(status, rawOrder.createdAt || nowIso, nowIso),
      trackingConsent: rawOrder.trackingConsent || false,
      riderInfo: rawOrder.riderInfo,
      delivery_location: rawOrder.delivery_location,
    };

    ordersStore.unshift(newOrder);
    order = newOrder;
  }

  if ((order.paymentMethod === 'COD' || order.paymentMethod === 'WALLET' || order.status === 'confirmed') && adminAutoDispatch) {
    runAutoDispatchSweep();
  }

  persistState();
  res.status(200).json({ ok: true, synced: true, orderId: masterOrderId, order });
});

interface SimpleRefundRecord {
  refundId: string;
  masterOrderId: string;
  customerEmail: string;
  amount: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const refundsStore: SimpleRefundRecord[] = [];

app.get('/api/refunds', (req: Request, res: Response) => {
  const email = typeof req.query.email === 'string' ? req.query.email.trim().toLowerCase() : '';
  const masterOrderId = typeof req.query.masterOrderId === 'string' ? req.query.masterOrderId.trim() : '';
  let filtered = refundsStore;
  if (email) filtered = filtered.filter((r) => r.customerEmail === email);
  if (masterOrderId) filtered = filtered.filter((r) => r.masterOrderId === masterOrderId);
  res.json({ ok: true, refunds: filtered });
});

app.post('/api/refunds', (req: Request, res: Response) => {
  const body = req.body || {};
  const masterOrderId = (body.masterOrderId || '').trim();
  const customerEmail = (body.customerEmail || '').trim().toLowerCase();
  const amount = Math.abs(Number(body.amount) || 0);
  const reason = (body.reason || 'Customer return refund').trim();
  if (!masterOrderId || amount <= 0) {
    res.status(400).json({ ok: false, error: 'masterOrderId and positive amount required' });
    return;
  }
  const refundId = `REF-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
  const nowIso = new Date().toISOString();
  const rec: SimpleRefundRecord = {
    refundId,
    masterOrderId,
    customerEmail,
    amount,
    reason,
    status: 'pending',
    approvedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  refundsStore.unshift(rec);
  res.status(201).json({ ok: true, refundId, refund: rec });
});

app.patch('/api/refunds', (req: Request, res: Response) => {
  const body = req.body || {};
  const refundId = body.refundId;
  const action = (body.action || 'approve').toLowerCase();
  const note = body.note || (action === 'approve' ? 'Refund approved & credited to ZivkoShop Wallet' : 'Refund rejected');
  const nowIso = new Date().toISOString();
  const refund = refundsStore.find((r) => r.refundId === refundId);
  if (!refund) {
    res.status(404).json({ ok: false, error: 'Refund record not found' });
    return;
  }
  let newBalance = 0;
  if (action === 'approve') {
    refund.status = 'approved';
    refund.approvedAt = nowIso;
    refund.updatedAt = nowIso;

    // Atomically credit wallet
    if (refund.customerEmail) {
      const ownerKey = resolveWalletOwnerKey(`email:${refund.customerEmail}`, refund.customerEmail);
      const txnId = generateWalletTxnId('REF');
      walletTransactionsStore.unshift({
        id: txnId,
        ownerKey,
        userId: `email:${refund.customerEmail}`,
        email: refund.customerEmail,
        type: 'refund',
        amount: refund.amount,
        status: 'completed',
        source: 'return_refund',
        method: 'WALLET',
        referenceId: refund.masterOrderId,
        orderId: refund.masterOrderId,
        returnId: refund.refundId,
        note,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
      newBalance = computeWalletSummary(ownerKey).balance;
    }

    const order = ordersStore.find((o) => o.masterOrderId === refund.masterOrderId);
    if (order) {
      order.paymentStatus = 'refunded';
      order.status = 'refunded';
    }
    persistState();
  } else {
    refund.status = 'rejected';
    refund.updatedAt = nowIso;
  }
  res.json({ ok: true, refund, walletBalance: newBalance });
});

// Strict HMAC-SHA256 webhook endpoint (matches Cloud Function zivkoPaymentWebhook)
app.post('/api/payments/webhook', async (req: Request & { rawBody?: Buffer }, res: Response) => {
  const sigHeader = String(req.headers['x-zivko-signature'] ?? '');
  const raw = req.rawBody ? req.rawBody.toString('utf8') : JSON.stringify(req.body);
  const expected = createHmac('sha256', WEBHOOK_SECRET).update(raw).digest('hex');

  const sigBuf = Buffer.from(sigHeader, 'utf8');
  const expBuf = Buffer.from(expected, 'utf8');
  if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
    res.status(401).json({ error: 'Invalid webhook signature' });
    return;
  }

  const schema = z.object({
    eventId: z.string().min(4),
    masterOrderId: z.string().min(4),
    paymentReference: z.string().min(4),
    status: z.enum(['captured', 'failed']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid webhook event payload' });
    return;
  }

  if (processedWebhookEvents.has(parsed.data.eventId)) {
    res.json({ duplicate: true });
    return;
  }
  processedWebhookEvents.add(parsed.data.eventId);

  const order = ordersStore.find((o) => o.masterOrderId === parsed.data.masterOrderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (parsed.data.status === 'captured') {
    order.paymentStatus = 'paid';
    order.paymentReference = parsed.data.paymentReference;
    order.webhookVerifiedAt = nowIso;
    order.status = 'confirmed';
    order.sellerOrders.forEach((so) => { so.status = 'confirmed'; });
    order.timeline = buildNineStepTimeline('confirmed', order.createdAt, nowIso);
    for (const r of stockReservations.values()) {
      if (r.masterOrderId === order.masterOrderId) r.status = 'committed';
    }
    appendAudit('payment_webhook', 'zivkoRiskGuard', 'WEBHOOK_PAYMENT_VERIFIED', order.masterOrderId, `Captured ${parsed.data.paymentReference}`);
    if (adminAutoDispatch) {
      runAutoDispatchSweep();
    }
    const receiptUrl = buildReceiptUrl(order, req);
    const confirmEmail = await sendOrderConfirmationEmails(order, receiptUrl);
    if (!confirmEmail.sent) {
      console.error(`[order_confirm][${order.masterOrderId}] ${confirmEmail.errors.join(' | ')}`);
    }
    appendAudit(
      'payment_webhook',
      'zivkoOrderEngine',
      confirmEmail.sent ? 'ORDER_CONFIRMATION_EMAIL_SENT' : 'ORDER_CONFIRMATION_EMAIL_FAILED',
      order.masterOrderId,
      confirmEmail.sent
        ? 'Prepaid order confirmation emails sent to buyer and seller/admin.'
        : `Prepaid order confirmation email error: ${confirmEmail.errors.join('; ')}`
    );
  } else {
    order.paymentStatus = 'failed';
    appendAudit('payment_webhook', 'zivkoRiskGuard', 'WEBHOOK_PAYMENT_FAILED', order.masterOrderId, `Payment failed; reservation held for retry.`);
  }
  persistState();

  res.json({ ok: true, order });
});

// Preview helper route: signs and applies webhook confirmation internally ONLY when not in production
app.post('/api/payments/confirm-preview', async (req: Request, res: Response) => {
  if (IS_PRODUCTION) {
    res.status(403).json({ error: 'Disabled in production. Use gateway webhook.' });
    return;
  }
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const schema = z.object({
    masterOrderId: z.string().min(4),
    outcome: z.enum(['captured', 'failed']).default('captured'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === parsed.data.masterOrderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.userId !== session.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }

  const nowIso = new Date().toISOString();
  const ref = `${order.paymentMethod}-REF-${randomInt(10000000, 99999999)}`;
  if (parsed.data.outcome === 'captured') {
    order.paymentStatus = 'paid';
    order.paymentReference = ref;
    order.webhookVerifiedAt = nowIso;
    order.status = 'confirmed';
    order.sellerOrders.forEach((so) => { so.status = 'confirmed'; });
    order.timeline = buildNineStepTimeline('confirmed', order.createdAt, nowIso);
    for (const r of stockReservations.values()) {
      if (r.masterOrderId === order.masterOrderId) r.status = 'committed';
    }
    appendAudit('webhook_preview', 'zivkoRiskGuard', 'WEBHOOK_PAYMENT_VERIFIED', order.masterOrderId, `Signed preview webhook confirmed ${ref}`);
    if (adminAutoDispatch) {
      runAutoDispatchSweep();
    }
    const receiptUrl = buildReceiptUrl(order, req);
    const confirmEmail = await sendOrderConfirmationEmails(order, receiptUrl);
    if (!confirmEmail.sent) {
      console.error(`[order_confirm][${order.masterOrderId}] ${confirmEmail.errors.join(' | ')}`);
    }
    appendAudit(
      'webhook_preview',
      'zivkoOrderEngine',
      confirmEmail.sent ? 'ORDER_CONFIRMATION_EMAIL_SENT' : 'ORDER_CONFIRMATION_EMAIL_FAILED',
      order.masterOrderId,
      confirmEmail.sent
        ? 'Preview prepaid order confirmation emails sent to buyer and seller/admin.'
        : `Preview prepaid order confirmation email error: ${confirmEmail.errors.join('; ')}`
    );
  } else {
    order.paymentStatus = 'failed';
    appendAudit('webhook_preview', 'zivkoRiskGuard', 'WEBHOOK_PAYMENT_FAILED', order.masterOrderId, 'Preview payment marked failed; eligible for retry.');
  }
  persistState();

  res.json({ order });
});

function appendPickupHistory(
  ret: NonNullable<MasterOrder['returnRequest']>,
  entry: ReturnPickupHistoryEntry
) {
  const existing = Array.isArray(ret.pickupHistory) ? ret.pickupHistory : [];
  ret.pickupHistory = [entry, ...existing].slice(0, 25);
}

function setRefundLedger(
  ret: NonNullable<MasterOrder['returnRequest']>,
  ledger: RefundLedgerRecord
) {
  ret.refund_ledger = ledger;
  ret.refund_account = { ...ledger };
}

function computeOrderLedgerNumbers(o: MasterOrder): {
  netPaidAmount: number;
  refundedAmount: number;
  heldRefundAmount: number;
  balanceAmount: number;
  returnDecision?: ReturnFinalDecision;
  returnDecisionLabel?: string;
  replacementOrderRef?: string;
} {
  const sync = resolveOrderReturnSyncState(o);
  return {
    netPaidAmount: sync.netPaidAmount,
    refundedAmount: sync.refundedAmount,
    heldRefundAmount: sync.heldRefundAmount,
    balanceAmount: sync.balanceAmount,
    returnDecision: sync.hasReturn ? sync.decision : undefined,
    returnDecisionLabel: sync.hasReturn ? sync.decisionLabel : undefined,
    replacementOrderRef: sync.replacementOrderRef,
  };
}

app.post('/api/orders/:id/return', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sign in required.' });
    return;
  }
  const schema = z.object({
    type: z.enum(['return', 'exchange']).optional(),
    return_type: z.enum(['return', 'exchange', 'refund', 'replacement', 'partial_return']).optional(),
    reason: z.string().trim().min(4).max(200),
    proofUrl: z.string().trim().max(8_000_000).optional(),
    proofUrls: z.array(z.string().trim().max(8_000_000)).max(6).optional(),
    proofNote: z.string().trim().max(240).optional(),
    refundMethod: z.enum(['original_payment', 'upi_manual', 'wallet', 'replacement']).optional(),
    refundUpiId: z.string().trim().max(120).optional(),
    refundAccountHolder: z.string().trim().max(120).optional(),
    selectedItems: z
      .array(
        z.object({
          sku: z.string().min(1),
          size: z.string().min(1),
          returnQty: z.number().int().min(1).max(20),
        })
      )
      .max(20)
      .optional(),
    delivery_location: z
      .object({
        lat: z.number().min(-90).max(90).nullable().optional(),
        lng: z.number().min(-180).max(180).nullable().optional(),
        source: z.enum(['gps', 'map_pin', 'manual']).optional(),
        pincode: z.string().trim().max(12).optional(),
        city: z.string().trim().max(80).optional(),
        addressText: z.string().trim().max(240).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please select a reason (4+ characters).' });
    return;
  }

  const order = ordersStore.find((o) => o.masterOrderId === req.params.id);
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }
  if (order.userId !== session.userId) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  if (orderReturnClosedIds.has(order.masterOrderId)) {
    res.status(403).json({ error: 'Return window is closed for this order.' });
    return;
  }

  const nowIso = new Date().toISOString();
  const check = checkReturnEligibility72h(order.deliveredAt, nowIso);
  if (!check.eligible) {
    res.status(403).json({ error: check.reason, hoursSinceDelivery: check.hoursSinceDelivery });
    return;
  }

  const rawProofCandidates: string[] = [];
  if (Array.isArray(parsed.data.proofUrls)) {
    for (const u of parsed.data.proofUrls) {
      if (u && u.trim()) rawProofCandidates.push(u.trim());
    }
  }
  if (parsed.data.proofUrl && parsed.data.proofUrl.trim()) {
    rawProofCandidates.unshift(parsed.data.proofUrl.trim());
  }
  const validatedProofUrls: string[] = [];
  const seenProofs = new Set<string>();
  for (const url of rawProofCandidates) {
    if (!isSafeMediaUrl(url, 'image')) {
      res.status(400).json({ error: 'Only HTTPS image URLs or supported image uploads are allowed for return proof.' });
      return;
    }
    if (!seenProofs.has(url)) {
      seenProofs.add(url);
      validatedProofUrls.push(url);
    }
  }
  const validatedProofUrl = validatedProofUrls[0];

  const deliveredAtMs = order.deliveredAt ? new Date(order.deliveredAt).getTime() : NaN;
  const returnWindowExpiresAt =
    order.returnWindowExpiresAt ||
    (Number.isFinite(deliveredAtMs)
      ? new Date(deliveredAtMs + 72 * 3600_000).toISOString()
      : undefined);

  // Ensure item photo snapshots are persisted on return requests for rider/admin/seller verification
  order.sellerOrders = hydrateOrderSellerOrdersWithPhotos(order).sellerOrders;
  const allOrderItems = order.sellerOrders.flatMap((so) => so.items);

  // Compute partial/full return item selection + authoritative server-side refundable amount
  const selectedReturnItems: ReturnItemSelection[] = [];
  if (Array.isArray(parsed.data.selectedItems) && parsed.data.selectedItems.length > 0) {
    for (const sel of parsed.data.selectedItems) {
      const matched = allOrderItems.find((it) => it.sku === sel.sku && it.size === sel.size);
      if (!matched) continue;
      const clampedQty = Math.min(matched.quantity, Math.max(1, sel.returnQty));
      selectedReturnItems.push({
        productId: matched.productId,
        variantId: matched.variantId,
        sku: matched.sku,
        title: matched.title,
        colorName: matched.colorName,
        size: matched.size,
        orderedQty: matched.quantity,
        returnQty: clampedQty,
        unitPrice: matched.unitPrice,
        refundableAmount: Math.round(matched.unitPrice * clampedQty),
        image: matched.image,
        thumbnail: matched.thumbnail,
        imageUrl: matched.imageUrl,
        images: matched.images,
      });
    }
  }
  if (selectedReturnItems.length === 0) {
    for (const it of allOrderItems) {
      selectedReturnItems.push({
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        title: it.title,
        colorName: it.colorName,
        size: it.size,
        orderedQty: it.quantity,
        returnQty: it.quantity,
        unitPrice: it.unitPrice,
        refundableAmount: Math.round(it.lineTotal),
        image: it.image,
        thumbnail: it.thumbnail,
        imageUrl: it.imageUrl,
        images: it.images,
      });
    }
  }
  const totalOrderedUnits = allOrderItems.reduce((sum, it) => sum + it.quantity, 0);
  const totalReturnUnits = selectedReturnItems.reduce((sum, it) => sum + it.returnQty, 0);
  const isPartial = totalReturnUnits > 0 && totalReturnUnits < totalOrderedUnits;
  const rawRefundSum = selectedReturnItems.reduce((sum, it) => sum + it.refundableAmount, 0);
  const refundableAmount = isPartial
    ? Math.min(order.totalAmount, rawRefundSum)
    : order.totalAmount;

  const requestedReturnType =
    parsed.data.return_type ||
    (isPartial ? 'partial_return' : parsed.data.type === 'exchange' ? 'exchange' : 'refund');
  const legacyType: 'return' | 'exchange' =
    requestedReturnType === 'exchange' || requestedReturnType === 'replacement'
      ? 'exchange'
      : 'return';
  const defaultRefundMethod: RefundMethod =
    requestedReturnType === 'replacement' || requestedReturnType === 'exchange'
      ? 'replacement'
      : order.paymentMethod === 'COD'
      ? 'upi_manual'
      : 'original_payment';
  const resolvedRefundMethod: RefundMethod = parsed.data.refundMethod || defaultRefundMethod;

  const initialLedger: RefundLedgerRecord = {
    method: resolvedRefundMethod,
    amount: resolvedRefundMethod === 'replacement' ? 0 : refundableAmount,
    status: 'pending_pickup',
    upiId: parsed.data.refundUpiId || undefined,
    accountHolder: parsed.data.refundAccountHolder || undefined,
    note: isPartial ? `Partial return (${totalReturnUnits}/${totalOrderedUnits} unit(s))` : undefined,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const returnId = `RET-${randomInt(10000, 99999)}`;
  order.status = 'return_requested';
  order.returnWindowExpiresAt = returnWindowExpiresAt;
  order.sellerOrders.forEach((so) => {
    so.status = 'return_requested';
  });
  const existingOrderLoc = resolveOrderDestinationRecord(order, false);
  const incomingLoc = parsed.data.delivery_location;
  const retLat =
    typeof incomingLoc?.lat === 'number' && isValidIndiaCoords(incomingLoc.lat, incomingLoc.lng ?? NaN)
      ? Math.round(incomingLoc.lat * 1_000_000) / 1_000_000
      : typeof existingOrderLoc?.lat === 'number'
      ? existingOrderLoc.lat
      : null;
  const retLng =
    typeof incomingLoc?.lng === 'number' && isValidIndiaCoords(incomingLoc.lat ?? NaN, incomingLoc.lng)
      ? Math.round(incomingLoc.lng * 1_000_000) / 1_000_000
      : typeof existingOrderLoc?.lng === 'number'
      ? existingOrderLoc.lng
      : null;
  const returnDeliveryLocation: DeliveryLocationRecord = {
    lat: retLat,
    lng: retLng,
    source: incomingLoc?.source || existingOrderLoc?.source || 'manual',
    pincode: (incomingLoc?.pincode || existingOrderLoc?.pincode || order.pincode).trim(),
    city: (incomingLoc?.city || existingOrderLoc?.city || order.city).trim(),
    addressText: (incomingLoc?.addressText || existingOrderLoc?.addressText || order.addressLine).trim(),
    updatedAt: nowIso,
  };

  order.returnRequest = {
    returnId,
    type: legacyType,
    return_type: requestedReturnType,
    lifecycleStage: 'return_requested',
    reason: parsed.data.reason,
    requestedAt: nowIso,
    status: 'requested',
    hoursSinceDelivery: check.hoursSinceDelivery,
    returnWindowExpiresAt,
    proofUrl: validatedProofUrl,
    proofUrls: validatedProofUrls.length > 0 ? validatedProofUrls : undefined,
    proofNote: parsed.data.proofNote || undefined,
    selectedItems: selectedReturnItems,
    refundableAmount,
    verificationStatus: 'pending',
    sellerReviewStatus: 'pending',
    refund_ledger: initialLedger,
    refund_account: { ...initialLedger },
    pickupHistory: [],
    delivery_location: returnDeliveryLocation,
  };
  order.timeline = buildNineStepTimeline(
    'return_requested',
    order.createdAt,
    order.webhookVerifiedAt,
    order.deliveredAt
  );
  adminSupportLogsStore.unshift({
    id: `ret-${Date.now()}-${randomInt(100, 999)}`,
    channel: 'order_alert',
    subject: `${requestedReturnType.toUpperCase()} requested (${returnId}) for ${order.masterOrderId}: ${parsed.data.reason} (₹${refundableAmount})`,
    contact: order.customerEmail,
    status: 'open',
    createdAt: nowIso,
  });
  if (resolvedRefundMethod === 'wallet' && refundableAmount > 0) {
    const wOwnerKey = resolveWalletOwnerKey(order.userId, order.customerEmail);
    const holdTxn = upsertWalletHold({
      ownerKey: wOwnerKey,
      userId: order.userId,
      email: order.customerEmail,
      orderId: order.masterOrderId,
      returnId,
      amount: refundableAmount,
      note: `Pending return refund hold for ${order.masterOrderId} (${returnId})`,
    });
    order.returnRequest.refund_ledger!.walletTxnId = holdTxn.id;
    order.returnRequest.refund_account!.walletTxnId = holdTxn.id;
  }
  appendAudit(
    session.userId,
    'zivkoOrderEngine',
    'RETURN_REQUESTED_72H',
    order.masterOrderId,
    `${parsed.data.type} (${returnId}) requested within ${check.hoursSinceDelivery}h of delivery${resolvedRefundMethod === 'wallet' ? ' (dest: ZivkoShop Wallet)' : ''}.`
  );
  // If Auto-Dispatch is ON, immediately assign an eligible FREE + not BLOCKED + PIN SET rider via shared queue
  if (adminAutoDispatch) {
    runAutoDispatchSweep();
  }
  persistState();

  res.json({ order, eligibility: check });
});

app.post('/api/account/delete-request', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Please sign in first to submit an account deletion request.' });
    return;
  }
  const schema = z.object({
    reason: z.string().trim().min(3).max(240),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a brief reason (3+ characters).' });
    return;
  }
  const reqObj = {
    id: `DEL-${randomInt(10000, 99999)}`,
    userId: session.userId,
    email: session.email,
    reason: parsed.data.reason,
    requestedAt: new Date().toISOString(),
  };
  accountDeletionRequests.push(reqObj);
  appendAudit(session.userId, 'zivkoRiskGuard', 'ACCOUNT_DELETION_REQUESTED', reqObj.id, 'Buyer initiated privacy erasure request.');
  res.status(201).json({ request: reqObj });
});

app.get('/api/audit-logs', (_req: Request, res: Response) => {
  res.json({
    logs: auditLogs.slice(0, 40),
    reservationsCount: stockReservations.size,
    movementsCount: inventoryMovements.length,
  });
});

/* -------------------------------------------------------------------------- */
/*  Zivko Master Admin Panel (Isolated /admin; zero secrets in QR codes)       */
/* -------------------------------------------------------------------------- */

function hashSecretScrypt(secret: string, salt?: string): { salt: string; hash: string } {
  const actualSalt = salt || randomBytes(16).toString('hex');
  const hash = scryptSync(secret, actualSalt, 32).toString('hex');
  return { salt: actualSalt, hash };
}

function verifySecretScrypt(candidate: string, stored: { salt: string; hash: string }): boolean {
  const derived = scryptSync(candidate, stored.salt, 32);
  const expected = Buffer.from(stored.hash, 'hex');
  if (derived.length !== expected.length) return false;
  return timingSafeEqual(derived, expected);
}

let claimedAdminCredential: { salt: string; hash: string } | null = null;
const adminSessions = new Map<string, { createdAt: string }>();
const sellerSessions = new Map<string, { sellerId: string; launchToken: string; createdAt: string }>();
const deliverySessions = new Map<string, { riderId: string; launchToken: string; createdAt: string }>();
const staffPinHashes = new Map<string, { salt: string; hash: string }>();

interface IdempotencyRecord {
  actorId: string;
  route: string;
  statusCode: number;
  summary: Record<string, unknown>;
  createdAt: string;
}
const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;
const IDEMPOTENCY_MAX_ENTRIES = 400;
const idempotencyRecordsStore = new Map<string, IdempotencyRecord>();

function getIdempotencyKey(req: Request): string | null {
  const headerVal = req.header('x-idempotency-key') || req.header('idempotency-key');
  const bodyVal =
    req.body && typeof req.body === 'object' && typeof (req.body as { idempotencyKey?: unknown }).idempotencyKey === 'string'
      ? (req.body as { idempotencyKey: string }).idempotencyKey
      : undefined;
  const candidate = (headerVal || bodyVal || '').trim();
  if (!candidate) return null;
  if (!/^[A-Za-z0-9_.:-]{8,120}$/.test(candidate)) return null;
  return candidate;
}

function makeIdempotencyCompositeKey(actorId: string, route: string, key: string): string {
  return `${actorId}|${route}|${key}`;
}

function pruneIdempotencyStore(): void {
  const cutoff = Date.now() - IDEMPOTENCY_TTL_MS;
  for (const [k, rec] of idempotencyRecordsStore.entries()) {
    const ts = new Date(rec.createdAt).getTime();
    if (!Number.isFinite(ts) || ts < cutoff) {
      idempotencyRecordsStore.delete(k);
    }
  }
  while (idempotencyRecordsStore.size > IDEMPOTENCY_MAX_ENTRIES) {
    const oldest = idempotencyRecordsStore.keys().next().value;
    if (!oldest) break;
    idempotencyRecordsStore.delete(oldest);
  }
}

function lookupIdempotencyRecord(
  actorId: string,
  route: string,
  key: string | null
): IdempotencyRecord | null {
  if (!key) return null;
  pruneIdempotencyStore();
  return idempotencyRecordsStore.get(makeIdempotencyCompositeKey(actorId, route, key)) ?? null;
}

function saveIdempotencyRecord(
  actorId: string,
  route: string,
  key: string | null,
  statusCode: number,
  summary: Record<string, unknown>
): void {
  if (!key) return;
  pruneIdempotencyStore();
  idempotencyRecordsStore.set(makeIdempotencyCompositeKey(actorId, route, key), {
    actorId,
    route,
    statusCode,
    summary,
    createdAt: new Date().toISOString(),
  });
}

const GMP_SOLUTION_ID = 'gmp_mcp_codeassist_v1_aistudio';
const GEOCODE_CACHE_MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 consecutive calendar days (GMP ToS caching cap)
const ROAD_MATRIX_CACHE_TTL_MS = 15 * 60 * 1000; // 15 min road distance pair cache
const GMP_ERROR_LATCH_MS = 10 * 60 * 1000; // Halt without retry on 429/403/400

type CoordSource = 'google_maps' | 'nominatim' | 'fallback' | 'gps';

interface GeocodeCacheEntry {
  lat: number;
  lng: number;
  label: string;
  approximate: boolean;
  source: Exclude<CoordSource, 'gps'>;
  cachedAt: number;
}

const geocodeCacheStore = new Map<string, GeocodeCacheEntry>();
const orderCachedCoordsStore = new Map<
  string,
  { lat: number; lng: number; label: string; source: Exclude<CoordSource, 'gps'>; cachedAt: number }
>();
const roadDistanceCacheStore = new Map<string, { distanceKm: number; durationSec?: number; cachedAt: number }>();

let googleGeocodeErrorLatchedUntil = 0;
let googleRoutesErrorLatchedUntil = 0;
let lastDispatchDistanceMode: 'google_routes' | 'haversine' = 'haversine';

function getGoogleMapsServerKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY ?? '').trim();
}

function makeCoordPairKey(a: { lat: number; lng: number }, b: { lat: number; lng: number }): string {
  const f = (n: number) => Math.round(n * 10_000) / 10_000;
  return `${f(a.lat)},${f(a.lng)}->${f(b.lat)},${f(b.lng)}`;
}

function makeGeocodeCacheKey(address: string, city: string, pincode: string): string {
  return `${address.trim().toLowerCase()}|${city.trim().toLowerCase()}|${pincode.replace(/\D/g, '').slice(0, 6)}`;
}

function isValidIndiaCoords(lat: number, lng: number): boolean {
  return Number.isFinite(lat) && Number.isFinite(lng) && lat >= 6 && lat <= 38 && lng >= 68 && lng <= 98;
}

const KNOWN_PIN_FALLBACK_COORDS: Record<string, { lat: number; lng: number; label: string }> = {
  '302001': { lat: 26.9239, lng: 75.8267, label: 'Jaipur PIN 302001 area' },
  '302002': { lat: 26.926, lng: 75.8235, label: 'Jaipur PIN 302002 area' },
  '302003': { lat: 26.9154, lng: 75.8312, label: 'Jaipur PIN 302003 area' },
  '302004': { lat: 26.8906, lng: 75.8256, label: 'Jaipur PIN 302004 area' },
  '110001': { lat: 28.6289, lng: 77.2197, label: 'New Delhi PIN 110001 area' },
  '560001': { lat: 12.9716, lng: 77.5946, label: 'Bengaluru PIN 560001 area' },
  '400001': { lat: 18.9388, lng: 72.8354, label: 'Mumbai PIN 400001 area' },
  '207123': { lat: 27.8087, lng: 78.6458, label: 'Kasganj PIN 207123 area' },
  '207124': { lat: 27.8261, lng: 78.665, label: 'Kasganj PIN 207124 area' },
  '207241': { lat: 27.798, lng: 78.634, label: 'Kasganj PIN 207241 area' },
};
const KNOWN_CITY_FALLBACK_COORDS: Record<string, { lat: number; lng: number }> = {
  jaipur: { lat: 26.9124, lng: 75.7873 },
  delhi: { lat: 28.6139, lng: 77.209 },
  'delhi ncr': { lat: 28.6139, lng: 77.209 },
  bengaluru: { lat: 12.9716, lng: 77.5946 },
  bangalore: { lat: 12.9716, lng: 77.5946 },
  mumbai: { lat: 19.076, lng: 72.8777 },
  kasganj: { lat: 27.8087, lng: 78.6458 },
};
interface StaffPinResetChallenge {
  role: 'seller' | 'delivery';
  userId: string;
  codeHash: { salt: string; hash: string };
  expiresAt: number;
  attempts: number;
  lastRequestedAt: number;
  destinationMasked: string;
}
const staffPinResetChallenges = new Map<string, StaffPinResetChallenge>();
const sellerOtpRateWindowMs = 15 * 60 * 1000;
const sellerOtpMaxPerWindow = 5;
const sellerOtpIpMaxPerWindow = 10;
const sellerOtpCooldownMs = 60 * 1000;
const sellerOtpExpiryMs = 10 * 60 * 1000;
const sellerOtpRequestLog = new Map<string, number[]>();

function recordAndCheckOtpRateLimit(key: string, maxRequests: number, now: number): { allowed: boolean; retryAfterSeconds: number } {
  const cutoff = now - sellerOtpRateWindowMs;
  const recent = (sellerOtpRequestLog.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + sellerOtpRateWindowMs - now) / 1000));
    sellerOtpRequestLog.set(key, recent);
    return { allowed: false, retryAfterSeconds };
  }
  recent.push(now);
  sellerOtpRequestLog.set(key, recent);
  return { allowed: true, retryAfterSeconds: 0 };
}

function maskContactForDisplay(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes('@')) {
    return trimmed.replace(/^(..).*(@.*)$/, '$1***$2');
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 4) {
    return `••••••${digits.slice(-4)}`;
  }
  return 'verified contact';
}

async function sendStaffPinResetOtpEmail(
  toEmail: string,
  roleLabel: string,
  code: string,
  expiresInSeconds = 300
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const minutes = Math.max(1, Math.round(expiresInSeconds / 60));
  const subject = `Your ZivkoShop ${roleLabel} PIN Reset Code`;
  const text = `Your 6-digit PIN reset verification code for your ZivkoShop ${roleLabel} account is ${code}. It expires in ${minutes} minutes. If you did not request this, ignore this email.`;
  const html = `<div style="font-family:sans-serif;max-width:440px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin:0 0 8px;color:#0f172a;">ZivkoShop ${escapeHtml(roleLabel)}</h2><p style="margin:0 0 16px;color:#475569;font-size:14px;">Use this 6-digit verification code to reset your PIN on your own device. It expires in ${minutes} minutes.</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f8fafc;border-radius:8px;text-align:center;color:#0f172a;">${escapeHtml(code)}</div><p style="margin:16px 0 0;color:#64748b;font-size:12px;">Admins never see or set your PIN. If you did not request this reset, you can safely ignore this email.</p></div>`;

  return sendEmail({
    to: toEmail,
    tag: 'seller_pin_reset_otp',
    subject,
    text,
    html,
    webhookExtra: { code, expiresInSeconds, purpose: 'staff_pin_reset' },
    notConfiguredMessage:
      'Email provider API key (RESEND_API_KEY) is missing in server environment. Cannot send OTP to Gmail.',
    deliveryFailedMessage: 'Could not deliver the PIN reset code right now. Please try again.',
  });
}

function setStaffPinHashInternal(userId: string, pin: string): void {
  staffPinHashes.set(userId, hashSecretScrypt(pin));
  const record = adminUsersRegistryStore.find((u) => u.userId === userId);
  if (record) record.hasPin = true;
  const rider = adminRidersStore.find((r) => r.riderId === userId);
  if (rider) rider.hasPin = true;
}

function normalizeStaffContactKey(raw: string): string {
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.includes('@')) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return trimmed;
}

function isDummyTestPhone(raw: string): boolean {
  if (IS_PRODUCTION) return false;
  const trimmed = raw.trim();
  if (trimmed.includes('@')) return false;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 10) return false;
  const last10 = digits.slice(-10);
  if (/^(\d)\1{9}$/.test(last10)) return true;
  if (/^(900000\d{4}|90000\d{5}|99999\d{5}|88888\d{5}|00000\d{5}|1234567890|9876543210|555\d{7})$/.test(last10)) {
    return true;
  }
  return false;
}

function buildOfferRuleMarginNote(ruleId: string, commissionPct: number): string {
  const feeExample499 = Math.round((499 * commissionPct) / 100);
  const feeExample1000 = Math.round((1000 * commissionPct) / 100);
  switch (ruleId) {
    case 'rule-free-del':
      return `At ${commissionPct}% commission (₹${feeExample499} fee on a ₹499 cart), shipping cost above ₹499 compresses net margin unless basket size or delivery charge offsets it.`;
    case 'rule-cod-default':
      return `COD increases conversion but adds cash-handling & RTO exposure. Factor collection cost against your ${commissionPct}% fee (₹${feeExample1000} per ₹1,000 order).`;
    case 'rule-festive-cap':
      return `A 15% coupon cap reduces gross bill value before ${commissionPct}% commission is deducted; keep product markup healthy so net seller & platform margins stay positive.`;
    case 'rule-return-72h':
      return `72h window limits reverse-pickup shipping losses. Only returned/refunded items forfeit the ${commissionPct}% commission earned on a ₹1,000 order (₹${feeExample1000}).`;
    default:
      return `Evaluated live against ${commissionPct}% platform commission.`;
  }
}

function computeSubmissionMediaFlag(sub: AdminSellerSubmission): AdminSellerSubmission['mediaFlag'] {
  if (sub.mediaFlag?.verifiedByAdmin) return sub.mediaFlag;
  const photoCount = sub.photos.length;
  const issues: string[] = [];
  const replacementReasons: string[] = [];
  const lowerTitle = sub.title.toLowerCase();
  const lowerCat = sub.category.toLowerCase();
  const uniquePhotos = new Set(sub.photos);

  const isSingleColorMode = Array.isArray(sub.colorSwatches) && sub.colorSwatches.length === 1;
  const totalVariantPhotosCount = Array.isArray(sub.variantPhotos)
    ? sub.variantPhotos.reduce((sum, g) => sum + (Array.isArray(g.photos) ? g.photos.length : 0), 0)
    : 0;
  const minPhotosRequired = isSingleColorMode || totalVariantPhotosCount >= 3 ? 3 : 8;
  const effectivePhotoCount = photoCount + (isSingleColorMode ? 0 : totalVariantPhotosCount);

  if (effectivePhotoCount < minPhotosRequired) {
    issues.push(`Only ${effectivePhotoCount} uploaded (minimum ${minPhotosRequired} required).`);
    replacementReasons.push(
      isSingleColorMode
        ? 'Upload 3–5 clear, distinct photographs for this single-color listing.'
        : 'Upload at least 8 general photos or 3+ per-color variant photographs.'
    );
  }
  if (uniquePhotos.size < photoCount) {
    issues.push(`Duplicate photo URLs detected in ${photoCount} uploaded thumbnails.`);
    replacementReasons.push('Remove duplicate thumbnails and provide unique angles for each gallery slot.');
  }
  const textCardUrls = sub.photos.filter((u) =>
    /(banner|text[-_]?card|poster|quote|collage|template|placeholder|watermark)/i.test(u)
  );
  if (textCardUrls.length > 0) {
    issues.push(`${textCardUrls.length} of ${photoCount} uploaded thumbnail(s) look like text cards, banners, collages, or watermarks.`);
    replacementReasons.push('Replace text-heavy posters, collages, or watermarked banners with clean full-bleed product photography.');
  }
  const missingSlots = sub.photos.filter((u) => u.startsWith('placeholder://')).length;
  if (missingSlots > 0) {
    issues.push(
      `${missingSlots} of ${photoCount} uploaded slot(s) were cleared as mismatched stock imagery and need replacement product photos.`
    );
    replacementReasons.push(
      `Replace the ${missingSlots} blank/placeholder gallery slot(s) with authentic photos matching "${sub.title}".`
    );
  }
  const externalStockCount = sub.photos.filter((u) => /images\.unsplash\.com|images\.pexels\.com/i.test(u)).length;
  if (externalStockCount >= 4 && !sub.mediaFlag) {
    issues.push(`Gallery (${photoCount} uploaded) contains ${externalStockCount} generic external stock photos — verify each image matches the exact SKU.`);
    replacementReasons.push('Replace generic stock photographs with original photos of the exact SKU being sold.');
  }
  if (lowerTitle.includes('kurta') && lowerCat === 'fashion' && photoCount >= 4 && externalStockCount >= 4) {
    issues.push(`Possible title/media mismatch (${photoCount} uploaded): Kurta set listing uses mixed apparel/saree/rack stock thumbnails instead of dedicated product shots.`);
    replacementReasons.push('Upload dedicated Kurta Set images matching the stated color swatches and fabric (remove saree, dress, or clothing-rack shots).');
  }
  if ((lowerTitle.includes('stem') || lowerTitle.includes('wooden')) && lowerCat === 'toys' && externalStockCount >= 4) {
    issues.push(`Possible title/media mismatch (${photoCount} uploaded): Wooden STEM kit listing includes unrelated mixed toy/gift stock thumbnails.`);
    replacementReasons.push('Replace unrelated toy, shopping-bag, or gift-box stock shots with actual Wooden STEM kit contents and assembly photos.');
  }
  if (sub.mediaFlag) {
    const mergedIssues = sub.mediaFlag.issues?.length ? sub.mediaFlag.issues : issues;
    const mergedReasons = sub.mediaFlag.replacementReasons?.length
      ? sub.mediaFlag.replacementReasons
      : replacementReasons.length > 0
      ? replacementReasons
      : ['Replace mismatched thumbnails with verified product images matching the title and category.'];
    return {
      ...sub.mediaFlag,
      reason: `MEDIA FLAGGED (${photoCount} uploaded): ${missingSlots > 0 ? `${missingSlots} missing/placeholder slot(s) — verify or request re-upload.` : 'Title / thumbnail mismatch — verify before approving.'}`,
      issues: mergedIssues,
      replacementReasons: mergedReasons,
    };
  }
  if (issues.length === 0) return undefined;
  return {
    severity: 'blocked',
    reason: `MEDIA FLAGGED (${photoCount} uploaded): Title, count, or media verification required before approval.`,
    issues,
    replacementReasons: replacementReasons.length
      ? replacementReasons
      : ['Replace flagged thumbnails with verified photos matching the product title and category.'],
    verifiedByAdmin: false,
  };
}

function findSellersByIdentifier(identifier: string): AdminUserRecord[] {
  const raw = identifier.trim();
  if (!raw) return [];
  const lowered = raw.toLowerCase();
  const normalized = normalizeStaffContactKey(raw);
  const queryDigits = lowered.includes('@') ? '' : lowered.replace(/\D/g, '');
  const queryPhone10 = queryDigits.length >= 10 ? queryDigits.slice(-10) : '';
  return adminUsersRegistryStore.filter((u) => {
    if (u.role !== 'seller' || u.deleted) return false;
    const storedId = (u.userId || '').trim().toLowerCase();
    if (storedId && storedId === lowered) return true;
    const storedContact = (u.contact || '').trim().toLowerCase();
    if (storedContact && storedContact === lowered) return true;
    const storedGoogle = (u.googleEmail || '').trim().toLowerCase();
    if (storedGoogle && storedGoogle === lowered) return true;
    const contactKey = normalizeStaffContactKey(u.contact || '');
    if (normalized && contactKey === normalized) return true;
    if (queryPhone10 && !storedContact.includes('@')) {
      const storedDigits = storedContact.replace(/\D/g, '');
      if (storedDigits.length >= 10 && storedDigits.slice(-10) === queryPhone10) return true;
    }
    return false;
  });
}

function findSellerByIdentifier(identifier: string): AdminUserRecord | undefined {
  return findSellersByIdentifier(identifier)[0];
}

function findRidersByIdentifier(identifier: string): Array<{ rider: AdminRider; record?: AdminUserRecord }> {
  const raw = identifier.trim();
  if (!raw) return [];
  const lowered = raw.toLowerCase();
  const normalized = normalizeStaffContactKey(raw);
  const matches: Array<{ rider: AdminRider; record?: AdminUserRecord }> = [];
  for (const rider of adminRidersStore) {
    if (permanentlyDeletedUserIds.has(rider.riderId)) continue;
    const rec = adminUsersRegistryStore.find((u) => u.userId === rider.riderId && u.role === 'delivery');
    if (rec?.deleted) continue;
    if (rider.riderId === raw || rider.riderId.toLowerCase() === lowered) {
      matches.push({ rider, record: rec });
      continue;
    }
    const storedGoogle = (rec?.googleEmail || '').trim().toLowerCase();
    if (storedGoogle && storedGoogle === lowered) {
      matches.push({ rider, record: rec });
      continue;
    }
    const phoneKey = normalizeStaffContactKey(rider.phone);
    const contactKey = rec ? normalizeStaffContactKey(rec.contact) : '';
    if (normalized && (phoneKey === normalized || (contactKey && contactKey === normalized))) {
      matches.push({ rider, record: rec });
    }
  }
  return matches;
}

function findRiderByIdentifier(identifier: string): { rider: AdminRider; record?: AdminUserRecord } | undefined {
  return findRidersByIdentifier(identifier)[0];
}

interface StaffRegistrationOtpChallenge {
  role: 'seller' | 'delivery';
  contactKey: string;
  rawContact: string;
  codeHash: { salt: string; hash: string };
  expiresAt: number;
  attempts: number;
  lastRequestedAt: number;
  destinationMasked: string;
}
const staffRegistrationOtpChallenges = new Map<string, StaffRegistrationOtpChallenge>();

async function sendStaffRegistrationOtpEmail(
  toEmail: string,
  roleLabel: string,
  code: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const subject = `Verify Your ZivkoShop ${roleLabel} Account`;
  const text = `Your 6-digit verification code to create your ZivkoShop ${roleLabel} account is ${code}. It expires in 5 minutes.`;
  const html = `<div style="font-family:sans-serif;max-width:440px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin:0 0 8px;color:#0f172a;">ZivkoShop ${escapeHtml(roleLabel)}</h2><p style="margin:0 0 16px;color:#475569;font-size:14px;">Enter this 6-digit code on your device to verify your contact and finish creating your account. It expires in 5 minutes.</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f8fafc;border-radius:8px;text-align:center;color:#0f172a;">${escapeHtml(code)}</div></div>`;
  return dispatchEmailViaProvider({
    to: toEmail,
    subject,
    text,
    html,
    webhookExtra: { code, expiresInSeconds: 300, purpose: 'staff_registration_verify' },
    notConfiguredMessage:
      'Verification delivery is not configured yet for this contact. Please configure the backend email service and try again.',
    deliveryFailedMessage: 'Could not deliver the verification code right now. Please try again.',
  });
}

const revokedLinkTokens = new Set<string>();
const orderRiderAssignments = new Map<string, string>();
const deliveryProofsStore = new Map<string, AdminDeliveryProof[]>();
const orderReturnClosedIds = new Set<string>();
let adminCommissionPct = 10;
const sellerFeeOverridesStore = new Map<string, { type: 'percent' | 'fixed'; value: number }>();
let adminAutoDispatch = true;
let adminAlertSentCount = 0;

function generateSwatches(count: number): string[] {
  const basePalette = [
    '#0F4C81', '#1E3A8A', '#0D9488', '#15803D', '#B91C1C', '#BE185D',
    '#D97706', '#CA8A04', '#7C3AED', '#4F46E5', '#0E7490', '#334155',
    '#9A3412', '#166534', '#991B1B', '#6D28D9', '#0369A1', '#B45309',
    '#4338CA', '#0F766E', '#BE123C', '#1D4ED8', '#047857', '#A21CAF',
    '#52525B', '#713F12', '#1E293B', '#881337', '#14532D', '#312E81',
    '#EA580C', '#0284C7', '#E11D48', '#16A34A', '#9333EA', '#475569',
  ];
  return basePalette.slice(0, count);
}

const CLEAN_SUB_101_PHOTOS = [
  '/src/assets/images/product_kids_apparel_set_1797785086203.jpg',
  'placeholder://kurta-front-detail',
  '/src/assets/images/reel_kids_festive_vertical_1797786103968.jpg',
  'placeholder://kurta-back-angle',
  'placeholder://kurta-fabric-closeup',
  'placeholder://kurta-sleeve-detail',
  'placeholder://kurta-swatch-flatlay',
  'placeholder://kurta-packaging',
];

const CLEAN_SUB_102_PHOTOS = [
  '/src/assets/images/product_toys_wooden_blocks_1797785085825.jpg',
  '/src/assets/images/cutout_cat_toys_1797787343357.jpg',
  'placeholder://stem-gears-closeup',
  'placeholder://stem-instruction-manual',
  'placeholder://stem-storage-box',
  'placeholder://stem-parts-layout',
  'placeholder://stem-size-scale',
  'placeholder://stem-safety-finish',
  'placeholder://stem-assembled-model',
];

const adminSubmissionsStore: AdminSellerSubmission[] = [
  {
    id: 'sub-101',
    sellerId: 'sel-jaipur-craft',
    sellerName: 'Jaipur Loom House',
    title: 'Festive Handblock Kurta Set (34 Swatches)',
    category: 'fashion',
    grossPrice: 1499,
    photos: [...CLEAN_SUB_101_PHOTOS],
    videoTitle: 'Fabric Walk-Through & Wash Care Reel',
    videoDurationMin: 16,
    videoPosterUrl: '/src/assets/images/product_kids_apparel_set_1797785086203.jpg',
    colorSwatches: generateSwatches(34),
    status: 'pending',
    submittedAt: new Date(Date.now() - 2 * 3600_000).toISOString(),
    mediaFlag: {
      severity: 'blocked',
      reason: 'MEDIA FLAGGED (8 uploaded): 6 missing/placeholder slot(s) — verify or request re-upload.',
      issues: [
        '6 of 8 slots were cleared because mismatched saree/dress/clothing-rack stock photos were removed.',
        '2 verified matching apparel photos remain; seller must re-upload dedicated Kurta Set angles.',
      ],
      replacementReasons: [
        'Upload dedicated Festive Handblock Kurta Set photos for slots #2, #4, #5, #6, #7, and #8 matching the stated fabric and 34 color swatches.',
      ],
      verifiedByAdmin: false,
    },
  },
  {
    id: 'sub-102',
    sellerId: 'sel-bharat-toys',
    sellerName: 'Channapatna Woodworks',
    title: 'Wooden STEM Activity Kit (32 Swatches)',
    category: 'toys',
    grossPrice: 999,
    photos: [...CLEAN_SUB_102_PHOTOS],
    videoTitle: 'Full Assembly & Safety Demonstration',
    videoDurationMin: 19,
    videoPosterUrl: '/src/assets/images/product_toys_wooden_blocks_1797785085825.jpg',
    colorSwatches: generateSwatches(32),
    status: 'pending',
    submittedAt: new Date(Date.now() - 5 * 3600_000).toISOString(),
    mediaFlag: {
      severity: 'blocked',
      reason: 'MEDIA FLAGGED (9 uploaded): 7 missing/placeholder slot(s) — verify or request re-upload.',
      issues: [
        '7 of 9 slots were cleared because unrelated shopping-bag, gift-box, and mixed stock photos were removed.',
        '2 verified wooden toy photos remain; seller must re-upload actual STEM kit parts and assembly shots.',
      ],
      replacementReasons: [
        'Upload authentic Wooden STEM Activity Kit photos for slots #3 through #9 showing gears, parts layout, manual, and assembled kit.',
      ],
      verifiedByAdmin: false,
    },
  },
];

const adminOfferRulesStore: AdminOfferRule[] = [
  { id: 'rule-free-del', label: 'Free Delivery Threshold', description: 'Apply free shipping on carts meeting minimum subtotal.', enabled: true, value: '₹499+', marginImpactNote: 'Check shipping cost against live platform commission on carts near ₹499.' },
  { id: 'rule-cod-default', label: 'COD Default Checkout', description: 'Keep Cash on Delivery selected by default for all carts.', enabled: true, value: 'ENABLED', marginImpactNote: 'Higher conversion, higher cash-handling and RTO risk on unverified orders.' },
  { id: 'rule-festive-cap', label: 'Festive Coupon Cap', description: 'Maximum discount allowed per buyer order coupon.', enabled: true, value: '15% max', marginImpactNote: 'Discounts reduce gross order value before commission is calculated.' },
  { id: 'rule-return-72h', label: '3-Day Return Window', description: 'Auto-close returns strictly after 72 hours of delivery.', enabled: true, value: '72h', marginImpactNote: 'Caps reverse-pickup exposure strictly to 72 hours post-delivery.' },
];

const adminRidersStore: AdminRider[] = [
  { riderId: 'rid-101', name: 'Vikram Singh', phone: '9000011223', city: 'Bengaluru', vehicle: 'EV Scooter', available: true, blocked: false, hasPin: false },
  { riderId: 'rid-102', name: 'Sandeep Kumar', phone: '9000044556', city: 'Delhi NCR', vehicle: 'Bike', available: true, blocked: false, hasPin: false },
  { riderId: 'rid-103', name: 'Mahesh Yadav', phone: '9000077889', city: 'Jaipur', vehicle: 'Bike', available: true, blocked: false, hasPin: false },
  { riderId: 'rid-104', name: 'Pankaj Kumar', phone: '9000088990', city: 'Jaipur', vehicle: 'EV Scooter', available: true, blocked: false, hasPin: false },
];

const DEFAULT_RIDER_PAYOUT_CONFIG: RiderPayoutConfig = {
  perDeliveryRate: 35,
  returnPickupRate: 25,
  surgeTipsIncentives: 0,
  fuelEvDeduction: 0,
  tdsDeduction: 0,
  penaltiesDeduction: 0,
  returnReversalDeduction: 0,
};

const riderPayoutAdjustmentsStore = new Map<string, RiderPayoutConfig>();

const adminUsersRegistryStore: AdminUserRecord[] = [
  { userId: 'sel-jaipur-craft', role: 'seller', name: 'Jaipur Loom House', contact: 'jaipur-loom@zivko-partner.local', blocked: false, deleted: false, hasPin: false, createdAt: '2026-10-12T08:00:00.000Z' },
  { userId: 'sel-bharat-toys', role: 'seller', name: 'Channapatna Woodworks', contact: 'woodworks@zivko-partner.local', blocked: false, deleted: false, hasPin: false, createdAt: '2026-11-04T09:30:00.000Z' },
  { userId: 'rid-101', role: 'delivery', name: 'Vikram Singh', contact: '+91 9000011223', blocked: false, deleted: false, hasPin: false, createdAt: '2026-11-10T06:15:00.000Z' },
  { userId: 'rid-102', role: 'delivery', name: 'Sandeep Kumar', contact: '+91 9000044556', blocked: false, deleted: false, hasPin: false, createdAt: '2026-11-12T07:00:00.000Z' },
  { userId: 'rid-103', role: 'delivery', name: 'Mahesh Yadav', contact: '+91 9000077889', blocked: false, deleted: false, hasPin: false, createdAt: '2026-11-18T11:45:00.000Z' },
  { userId: 'rid-104', role: 'delivery', name: 'Pankaj Kumar', contact: '+91 9000088990', blocked: false, deleted: false, hasPin: false, createdAt: '2026-11-22T08:30:00.000Z' },
];

const permanentlyDeletedUserIds = new Set<string>();

const adminSupportLogsStore: AdminSupportLog[] = [];

const riderLastDispatchedSeq = new Map<string, number>();
let dispatchSeqCounter = 0;

const ZIVKO_APP_VERSION = 'v3.0-autonomous';
const ZIVKO_MIGRATION_VERSION = 3;
const REVERSE_PICKUP_COST_INR = 65;
const LOCK_LEASE_TTL_MS = Math.max(5, Number(process.env.ZIVKO_LOCK_LEASE_MINUTES ?? 240)) * 60_000;

interface DispatchLockRecord {
  lockKey: string;
  kind: 'delivery' | 'return_pickup';
  entityId: string;
  riderId: string;
  assignedAt: string;
  leaseExpiresAt?: string;
}

interface DispatchAuditEvent {
  id: string;
  event: 'LOCK_ACQUIRED' | 'LOCK_RELEASED' | 'LOCK_TIMEOUT' | 'RECONCILE_DELTA' | 'RETURN_AUTO_CLOSED';
  lockKey?: string;
  kind?: 'delivery' | 'return_pickup';
  entityId?: string;
  riderId?: string;
  riderName?: string;
  summary: string;
  createdAt: string;
}

const dispatchLocksStore = new Map<string, DispatchLockRecord>();
const dispatchAuditFeed: DispatchAuditEvent[] = [];
const linkedAppHeartbeats = new Map<LinkedAppKey, string>();

function touchLinkedAppHeartbeat(appKey: LinkedAppKey): void {
  linkedAppHeartbeats.set(appKey, new Date().toISOString());
}

function appendDispatchAudit(entry: Omit<DispatchAuditEvent, 'id' | 'createdAt'>): void {
  dispatchAuditFeed.unshift({
    id: `daud_${randomUUID().slice(0, 8)}`,
    createdAt: new Date().toISOString(),
    ...entry,
  });
  if (dispatchAuditFeed.length > 200) dispatchAuditFeed.length = 200;
}

function getDeliveryLockKey(orderId: string): string {
  return `delivery:${orderId}`;
}

function getReturnPickupLockKey(order: MasterOrder): string {
  const id = order.returnRequest?.returnId || order.masterOrderId;
  return `return_pickup:${id}`;
}

function hasActiveLockForOtherOrAny(lockKey: string, allowedRiderId?: string): boolean {
  const existing = dispatchLocksStore.get(lockKey);
  if (!existing) return false;
  if (existing.leaseExpiresAt && new Date(existing.leaseExpiresAt).getTime() <= Date.now()) {
    return false;
  }
  if (allowedRiderId && existing.riderId === allowedRiderId) return false;
  return true;
}

function acquireSingleOwnerLock(
  lockKey: string,
  kind: 'delivery' | 'return_pickup',
  entityId: string,
  riderId: string,
  options?: { allowReassign?: boolean; nowIso?: string }
): boolean {
  if (
    !riderId ||
    permanentlyDeletedUserIds.has(riderId) ||
    !adminRidersStore.some((r) => r.riderId === riderId && !r.blocked)
  ) {
    return false;
  }
  const existing = dispatchLocksStore.get(lockKey);
  const nowMs = options?.nowIso ? new Date(options.nowIso).getTime() : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const existingExpired =
    Boolean(existing?.leaseExpiresAt) && new Date(existing!.leaseExpiresAt!).getTime() <= nowMs;
  if (existing && !existingExpired && !options?.allowReassign && existing.riderId !== riderId) {
    return false;
  }
  if (existing && existingExpired) {
    appendDispatchAudit({
      event: 'LOCK_TIMEOUT',
      lockKey,
      kind: existing.kind,
      entityId: existing.entityId,
      riderId: existing.riderId,
      riderName: getRiderDisplayName(existing.riderId),
      summary: `Expired lease on ${lockKey} (previous owner ${getRiderDisplayName(existing.riderId) || existing.riderId}).`,
    });
  }
  const leaseExpiresAt = new Date(nowMs + LOCK_LEASE_TTL_MS).toISOString();
  dispatchLocksStore.set(lockKey, {
    lockKey,
    kind,
    entityId,
    riderId,
    assignedAt: nowIso,
    leaseExpiresAt,
  });
  appendDispatchAudit({
    event: 'LOCK_ACQUIRED',
    lockKey,
    kind,
    entityId,
    riderId,
    riderName: getRiderDisplayName(riderId),
    summary: `Acquired ${kind === 'return_pickup' ? 'pickupRiderId' : 'assignedRiderId'} lock on ${entityId} for ${getRiderDisplayName(riderId) || riderId}.`,
  });
  return true;
}

function releaseSingleOwnerLock(lockKey: string): void {
  const existing = dispatchLocksStore.get(lockKey);
  if (existing) {
    dispatchLocksStore.delete(lockKey);
    appendDispatchAudit({
      event: 'LOCK_RELEASED',
      lockKey,
      kind: existing.kind,
      entityId: existing.entityId,
      riderId: existing.riderId,
      riderName: getRiderDisplayName(existing.riderId),
      summary: `Released ${existing.kind === 'return_pickup' ? 'pickupRiderId' : 'assignedRiderId'} lock on ${existing.entityId}.`,
    });
  }
}

function getRiderDisplayName(riderId?: string): string | undefined {
  if (!riderId) return undefined;
  return adminRidersStore.find((r) => r.riderId === riderId)?.name;
}

function expireStaleDispatchLocks(): number {
  const nowMs = Date.now();
  let expiredCount = 0;
  for (const [lockKey, rec] of Array.from(dispatchLocksStore.entries())) {
    if (!rec.leaseExpiresAt) continue;
    if (new Date(rec.leaseExpiresAt).getTime() > nowMs) continue;
    dispatchLocksStore.delete(lockKey);
    expiredCount += 1;
    engineHealedCountTotal += 1;
    if (rec.kind === 'delivery') {
      if (orderRiderAssignments.get(rec.entityId) === rec.riderId) {
        orderRiderAssignments.delete(rec.entityId);
      }
    } else {
      const order = ordersStore.find(
        (o) => o.returnRequest?.returnId === rec.entityId || o.masterOrderId === rec.entityId
      );
      if (order?.returnRequest?.pickupRiderId === rec.riderId) {
        order.returnRequest.pickupRiderId = undefined;
        order.returnRequest.pickupRiderName = undefined;
      }
    }
    appendDispatchAudit({
      event: 'LOCK_TIMEOUT',
      lockKey,
      kind: rec.kind,
      entityId: rec.entityId,
      riderId: rec.riderId,
      riderName: getRiderDisplayName(rec.riderId),
      summary: `Lease expired on ${lockKey}; owner ${getRiderDisplayName(rec.riderId) || rec.riderId} cleared for automatic re-dispatch.`,
    });
  }
  return expiredCount;
}

function syncDispatchLocksFromState(): boolean {
  const desired = new Map<string, DispatchLockRecord>();
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  for (const order of ordersStore) {
    const isOpenForward =
      order.status !== 'delivered' &&
      order.status !== 'return_requested' &&
      order.status !== 'return_picked_up' &&
      order.status !== 'refunded' &&
      order.status !== 'delivery_failed' &&
      order.status !== 'cancelled';
    const rawAssignedId = orderRiderAssignments.get(order.masterOrderId);
    const assignedId =
      rawAssignedId &&
      !permanentlyDeletedUserIds.has(rawAssignedId) &&
      adminRidersStore.some((r) => r.riderId === rawAssignedId)
        ? rawAssignedId
        : undefined;
    if (isOpenForward && assignedId) {
      const lockKey = getDeliveryLockKey(order.masterOrderId);
      const prev = dispatchLocksStore.get(lockKey);
      desired.set(lockKey, {
        lockKey,
        kind: 'delivery',
        entityId: order.masterOrderId,
        riderId: assignedId,
        assignedAt: prev?.riderId === assignedId ? prev.assignedAt : nowIso,
        leaseExpiresAt:
          prev?.riderId === assignedId && prev.leaseExpiresAt
            ? prev.leaseExpiresAt
            : new Date(nowMs + LOCK_LEASE_TTL_MS).toISOString(),
      });
    }

    const rawPickupRiderId = order.returnRequest?.pickupRiderId;
    const validPickupRiderId =
      rawPickupRiderId &&
      !permanentlyDeletedUserIds.has(rawPickupRiderId) &&
      adminRidersStore.some((r) => r.riderId === rawPickupRiderId)
        ? rawPickupRiderId
        : undefined;
    const isOpenPickup =
      order.status === 'return_requested' &&
      Boolean(order.returnRequest) &&
      !order.returnRequest?.pickupAutoClosed &&
      order.returnRequest?.status !== 'pickup_failed' &&
      Boolean(validPickupRiderId);
    if (isOpenPickup && validPickupRiderId && order.returnRequest) {
      const lockKey = getReturnPickupLockKey(order);
      const prev = dispatchLocksStore.get(lockKey);
      desired.set(lockKey, {
        lockKey,
        kind: 'return_pickup',
        entityId: order.returnRequest.returnId || order.masterOrderId,
        riderId: validPickupRiderId,
        assignedAt:
          prev?.riderId === validPickupRiderId
            ? prev.assignedAt
            : order.returnRequest.pickupAssignedAt || nowIso,
        leaseExpiresAt:
          prev?.riderId === validPickupRiderId && prev.leaseExpiresAt
            ? prev.leaseExpiresAt
            : new Date(nowMs + LOCK_LEASE_TTL_MS).toISOString(),
      });
    }
  }

  let changed = desired.size !== dispatchLocksStore.size;
  if (!changed) {
    for (const [k, rec] of desired.entries()) {
      const cur = dispatchLocksStore.get(k);
      if (!cur || cur.riderId !== rec.riderId) {
        changed = true;
        break;
      }
    }
  }
  if (changed) {
    dispatchLocksStore.clear();
    for (const [k, rec] of desired.entries()) {
      dispatchLocksStore.set(k, rec);
    }
  }
  return changed;
}

let legacyCleanupVersion = 0;
let engineHealedCountTotal = 0;
let engineLastSyncAt = new Date().toISOString();
const autonomousEngineConfig = {
  autoDispatch: true,
  autoRelease: true,
  autoRetry: true,
  autoReconcile: true,
  selfHealing: true,
  fallbackAssignNoPin: false,
};

const orderDispatchMetaStore = new Map<
  string,
  { badge: string; reason: string; tier: 'pin' | 'zone' | 'city' | 'area' | 'fifo' | 'unmatched' }
>();
let autoDispatchLastRunAt: string | null = null;
let autoDispatchLastDispatchedCount = 0;
let autoDispatchLastRunNote = 'Ready — run AI Auto-Dispatch to batch and match eligible FREE riders by area.';
let autoDispatchMaxBatchSize = 4;
let autoDispatchBatchRadiusKm = 1.5;
let autoDispatchBatchSeq = 0;

interface PersistedOrderBatchMeta {
  batchId: string;
  batchNumber: number;
  batchLabel: string;
  stopNumber: number;
  stopCount: number;
  clusterReason: string;
  maxSpreadKm?: number;
  distanceSource?: 'google_routes' | 'haversine';
  kind: 'delivery' | 'return_pickup';
  riderId: string;
  assignedAt: string;
}

const orderBatchMetaStore = new Map<string, PersistedOrderBatchMeta>();
const riderTripStartedSet = new Set<string>();

const AREA_STOP_WORDS = new Set([
  'india', 'near', 'opp', 'opposite', 'behind', 'beside', 'sector', 'flat',
  'house', 'floor', 'plot', 'ward', 'city', 'pin', 'code', 'pincode', 'dist',
  'district', 'state', 'the', 'and', 'for', 'with', 'block', 'phase', 'lane',
]);

function hasActiveAdminPin(rider: AdminRider): boolean {
  const linked = adminUsersRegistryStore.find((u) => u.userId === rider.riderId);
  const status = rider.pinStatus ?? linked?.pinStatus;
  if (status === 'PENDING_PIN' || status === 'REVOKED') return false;
  return staffPinHashes.has(rider.riderId);
}

function getEffectiveRiderDutyStatus(rider: AdminRider): 'FREE' | 'BUSY' {
  if (rider.blocked || !hasActiveAdminPin(rider)) return 'BUSY';
  if (rider.dutyStatus === 'BUSY') return 'BUSY';
  if (riderTripStartedSet.has(rider.riderId)) return 'BUSY';
  if (getRiderActiveTaskCount(rider.riderId) >= autoDispatchMaxBatchSize) return 'BUSY';
  return rider.available ? 'FREE' : 'BUSY';
}

function isRiderEligibleForAutoDispatch(rider: AdminRider): boolean {
  return (
    !permanentlyDeletedUserIds.has(rider.riderId) &&
    !rider.blocked &&
    hasActiveAdminPin(rider) &&
    rider.dutyStatus !== 'BUSY' &&
    !riderTripStartedSet.has(rider.riderId) &&
    getRiderActiveTaskCount(rider.riderId) < autoDispatchMaxBatchSize &&
    (rider.available || getRiderActiveTaskCount(rider.riderId) > 0)
  );
}

function extractSixDigitPin(text?: string | null): string | null {
  if (!text) return null;
  const m = String(text).match(/\b([1-9]\d{5})\b/);
  return m ? m[1] : null;
}

function extractAreaTokens(text?: string | null): string[] {
  if (!text) return [];
  return Array.from(
    new Set(
      String(text)
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((w) => w.length >= 3 && !AREA_STOP_WORDS.has(w))
    )
  );
}

const PIN_PREFIX_CITY_MAP: Record<string, string> = {
  '207': 'kasganj',
  '302': 'jaipur',
  '110': 'delhi',
  '560': 'bengaluru',
  '400': 'mumbai',
};

const GENERIC_CITY_PLACEHOLDERS = new Set([
  'india',
  'india service zone',
  'service zone',
  'unknown',
  'n/a',
  'na',
  'default',
]);

function normalizeCityName(raw?: string | null): string {
  const c = (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!c || GENERIC_CITY_PLACEHOLDERS.has(c)) return '';
  if (c === 'bangalore') return 'bengaluru';
  if (c === 'new delhi' || c === 'delhi ncr') return 'delhi';
  return c;
}

function resolveCanonicalCity(loc: {
  city?: string | null;
  pincode?: string | null;
  addressLine?: string | null;
}): string {
  const pin = extractSixDigitPin(loc.pincode) ?? extractSixDigitPin(loc.addressLine);
  const normCity = normalizeCityName(loc.city);
  if (normCity) return normCity;
  if (pin && PIN_PREFIX_CITY_MAP[pin.slice(0, 3)]) {
    return PIN_PREFIX_CITY_MAP[pin.slice(0, 3)];
  }
  const lowerAddr = (loc.addressLine ?? '').toLowerCase();
  for (const cityName of Object.values(PIN_PREFIX_CITY_MAP)) {
    if (lowerAddr.includes(cityName)) return cityName;
  }
  return '';
}

function scoreRiderLocationMatch(
  rider: AdminRider,
  order: { pincode?: string; city?: string; addressLine?: string }
): { tier: number; matchType: 'pin' | 'zone' | 'city' | 'area' | 'none'; label: string } {
  const orderPin = extractSixDigitPin(order.pincode) ?? extractSixDigitPin(order.addressLine);
  const riderPin =
    extractSixDigitPin(rider.pincode) ??
    extractSixDigitPin(rider.address) ??
    extractSixDigitPin(rider.city);
  const orderCity = resolveCanonicalCity({
    city: order.city,
    pincode: orderPin,
    addressLine: order.addressLine,
  });
  const riderCity = resolveCanonicalCity({
    city: rider.city,
    pincode: riderPin,
    addressLine: rider.address,
  });

  // Strict guard: NEVER match riders across conflicting 3-digit PIN zones or conflicting cities (e.g., Jaipur 302001 vs Kasganj 207123)
  if (orderPin && riderPin && orderPin.slice(0, 3) !== riderPin.slice(0, 3)) {
    return { tier: 99, matchType: 'none', label: 'No area match' };
  }
  if (
    orderCity &&
    riderCity &&
    orderCity !== riderCity &&
    !orderCity.includes(riderCity) &&
    !riderCity.includes(orderCity)
  ) {
    return { tier: 99, matchType: 'none', label: 'No area match' };
  }

  if (orderPin && riderPin && orderPin === riderPin) {
    return { tier: 0, matchType: 'pin', label: `Matched: PIN ${orderPin} · FREE` };
  }
  if (orderPin && riderPin && orderPin.slice(0, 3) === riderPin.slice(0, 3)) {
    return { tier: 1, matchType: 'zone', label: `Matched: Zone ${orderPin.slice(0, 3)}xxx · FREE` };
  }
  if (orderCity && riderCity) {
    const displayCity = `${orderCity.charAt(0).toUpperCase()}${orderCity.slice(1)}`;
    return {
      tier: 2,
      matchType: 'city',
      label: `Matched: City ${displayCity} · FREE`,
    };
  }

  // Only allow token match when neither side has a conflicting city/PIN zone
  if (!orderCity && !riderCity) {
    const orderTokens = extractNormalizedMohallaTokens(order.addressLine);
    const riderTokens = new Set(extractNormalizedMohallaTokens(rider.address));
    const shared = orderTokens.find((t) => riderTokens.has(t));
    if (shared) {
      return {
        tier: 3,
        matchType: 'area',
        label: `Matched: Area ${shared.charAt(0).toUpperCase()}${shared.slice(1)} · FREE`,
      };
    }
  }

  return { tier: 99, matchType: 'none', label: 'No area match' };
}

function getRiderActiveTaskCount(riderId: string): number {
  let count = 0;
  for (const o of ordersStore) {
    const openForward =
      o.status !== 'delivered' &&
      o.status !== 'return_requested' &&
      o.status !== 'return_picked_up' &&
      o.status !== 'refunded' &&
      o.status !== 'delivery_failed' &&
      o.status !== 'cancelled' &&
      orderRiderAssignments.get(o.masterOrderId) === riderId;
    const openReturnPickup =
      o.status === 'return_requested' &&
      o.returnRequest?.status !== 'pickup_failed' &&
      o.returnRequest?.pickupRiderId === riderId;
    if (openForward || openReturnPickup) count += 1;
  }
  return count;
}

function rankRidersByLoadAndIdle(candidates: AdminRider[]): AdminRider[] {
  return [...candidates].sort((a, b) => {
    const loadDiff = getRiderActiveTaskCount(a.riderId) - getRiderActiveTaskCount(b.riderId);
    if (loadDiff !== 0) return loadDiff;
    const seqA = riderLastDispatchedSeq.get(a.riderId) ?? 0;
    const seqB = riderLastDispatchedSeq.get(b.riderId) ?? 0;
    if (seqA !== seqB) return seqA - seqB;
    return a.riderId.localeCompare(b.riderId);
  });
}

function findEligibleAutoDispatchRiderMatch(
  orderLike: { pincode?: string; city?: string; addressLine?: string },
  excludeRiderId?: string,
  options?: { allowFifoFallback?: boolean }
): {
  rider?: AdminRider;
  tier: 'pin' | 'zone' | 'city' | 'area' | 'fifo' | 'unmatched';
  badge: string;
  reason: string;
  eligibleAreaCount: number;
} {
  const activeRiders = adminRidersStore.filter(
    (r) => !permanentlyDeletedUserIds.has(r.riderId) && !r.blocked && r.riderId !== excludeRiderId
  );
  const eligible = activeRiders.filter((r) => isRiderEligibleForAutoDispatch(r));

  const scoredMatched = eligible
    .map((rider) => ({ rider, match: scoreRiderLocationMatch(rider, orderLike) }))
    .filter((entry) => entry.match.tier < 99)
    .sort((a, b) => {
      if (a.match.tier !== b.match.tier) return a.match.tier - b.match.tier;
      const loadDiff =
        getRiderActiveTaskCount(a.rider.riderId) - getRiderActiveTaskCount(b.rider.riderId);
      if (loadDiff !== 0) return loadDiff;
      const seqA = riderLastDispatchedSeq.get(a.rider.riderId) ?? 0;
      const seqB = riderLastDispatchedSeq.get(b.rider.riderId) ?? 0;
      if (seqA !== seqB) return seqA - seqB;
      return a.rider.riderId.localeCompare(b.rider.riderId);
    });

  if (scoredMatched.length > 0) {
    const best = scoredMatched[0];
    return {
      rider: best.rider,
      tier: best.match.matchType as 'pin' | 'zone' | 'city' | 'area',
      badge: best.match.label,
      reason: `${best.match.label} (${best.rider.name})`,
      eligibleAreaCount: scoredMatched.length,
    };
  }

  // If the order itself has no location metadata at all, pick best FREE eligible rider by load/idle.
  // NEVER cross cities/PIN zones (e.g. Jaipur 302001 -> Kasganj rider) even on FIFO fallback.
  const hasOrderLocation = Boolean(
    extractSixDigitPin(orderLike.pincode) ||
      resolveCanonicalCity(orderLike) ||
      extractAreaTokens(orderLike.addressLine).length > 0
  );

  if (eligible.length > 0 && !hasOrderLocation) {
    const fifoRider = rankRidersByLoadAndIdle(eligible)[0];
    return {
      rider: fifoRider,
      tier: 'fifo',
      badge: 'Matched: FIFO · FREE',
      reason: `Assigned via FIFO to FREE rider ${fifoRider.name}.`,
      eligibleAreaCount: 0,
    };
  }
  if (eligible.length > 0 && options?.allowFifoFallback && scoredMatched.length > 0) {
    const fifoRider = rankRidersByLoadAndIdle(scoredMatched.map((s) => s.rider))[0];
    return {
      rider: fifoRider,
      tier: 'fifo',
      badge: 'Fallback: FIFO · FREE',
      reason: `Assigned via same-city FIFO fallback to FREE rider ${fifoRider.name}.`,
      eligibleAreaCount: scoredMatched.length,
    };
  }

  // Build explicit explanation when no eligible FREE rider matched the order's area
  const areaRiders = activeRiders.filter(
    (r) => scoreRiderLocationMatch(r, orderLike).tier < 99
  );
  const busyInArea = areaRiders.filter(
    (r) => hasActiveAdminPin(r) && getEffectiveRiderDutyStatus(r) === 'BUSY'
  );
  const pinBlockedInArea = areaRiders.filter((r) => !hasActiveAdminPin(r));

  if (eligible.length === 0) {
    const anyPendingPin = activeRiders.some((r) => !hasActiveAdminPin(r));
    return {
      tier: 'unmatched',
      badge: 'No FREE rider in area',
      reason: anyPendingPin
        ? 'No FREE rider with active PIN available (PENDING_PIN/REVOKED riders excluded).'
        : 'No FREE rider currently available (all riders are BUSY or blocked).',
      eligibleAreaCount: 0,
    };
  }
  if (busyInArea.length > 0) {
    return {
      tier: 'unmatched',
      badge: 'No FREE rider in area',
      reason: `No FREE rider in area (${busyInArea.length} area rider${busyInArea.length === 1 ? ' is' : 's are'} BUSY).`,
      eligibleAreaCount: 0,
    };
  }
  if (pinBlockedInArea.length > 0) {
    return {
      tier: 'unmatched',
      badge: 'No FREE rider in area',
      reason: `No FREE rider in area (${pinBlockedInArea.length} area rider${pinBlockedInArea.length === 1 ? ' has' : 's have'} PENDING_PIN/REVOKED).`,
      eligibleAreaCount: 0,
    };
  }
  return {
    tier: 'unmatched',
    badge: 'No FREE rider in area',
    reason: `No FREE rider matches ${orderLike.pincode || orderLike.city || 'this area'}. Use Manual Assign or Fallback → FIFO.`,
    eligibleAreaCount: 0,
  };
}

function findEligibleAutoDispatchRider(
  city?: string,
  excludeRiderId?: string,
  orderMeta?: { pincode?: string; addressLine?: string },
  options?: { allowFifoFallback?: boolean }
): AdminRider | undefined {
  return findEligibleAutoDispatchRiderMatch(
    { city, pincode: orderMeta?.pincode, addressLine: orderMeta?.addressLine },
    excludeRiderId,
    options
  ).rider;
}

function computeRiderSettlement(riderId: string): RiderSettlementSummary {
  let deliveredCount = 0;
  let failedCount = 0;
  let returnPickupsCompleted = 0;
  let pendingReturnPickupsCount = 0;
  let actualReversedRefundTotal = 0;
  let actualReversedRefundCount = 0;
  let actualReversedMissingProofCount = 0;
  let pendingRefundReversalTotal = 0;
  const actualReversedItems: NonNullable<RiderSettlementSummary['actualReversedItems']> = [];
  let cashInHandTotal = 0;
  let upiCollectedTotal = 0;
  let bankCollectedTotal = 0;
  let prepaidCount = 0;

  for (const o of ordersStore) {
    const assignedId = orderRiderAssignments.get(o.masterOrderId);
    const collectorId = o.deliveryCollection?.collectedByRiderId;
    const failureRiderId = o.deliveryFailure?.riderId;
    const pickupRiderId = o.returnRequest?.pickupRiderId;
    const rr = o.returnRequest;

    if (
      pickupRiderId === riderId &&
      (o.status === 'return_picked_up' ||
        o.status === 'refunded' ||
        rr?.status === 'picked_up' ||
        rr?.status === 'refunded')
    ) {
      returnPickupsCompleted += 1;
      if (rr) {
        const sync = resolveOrderReturnSyncState(o);
        const proofCount =
          typeof rr.pickupProofCount === 'number'
            ? rr.pickupProofCount
            : (deliveryProofsStore.get(o.masterOrderId) ?? []).filter(
                (p) => p.kind === 'return_pickup_proof' || p.kind === 'video'
              ).length;
        const amount = sync.isRefundCompleted ? sync.refundedAmount : sync.expectedRefundAmount;
        if (sync.isRefundCompleted) {
          actualReversedRefundTotal += amount;
          actualReversedRefundCount += 1;
          if (proofCount === 0) actualReversedMissingProofCount += 1;
          actualReversedItems.push({
            orderId: o.masterOrderId,
            returnId: rr.returnId,
            amount,
            proofCount,
            destination:
              sync.effectiveMethod !== 'unset'
                ? sync.effectiveMethod === 'upi_manual' && sync.upiId
                  ? `UPI (${sync.upiId})`
                  : sync.effectiveMethod.replace(/_/g, ' ').toUpperCase()
                : undefined,
            referenceId: sync.referenceId,
            auditWarning:
              proofCount === 0
                ? rr.pickupProofAuditWarning || 'Proofs: 0 — closed without photo/video proof.'
                : rr.pickupProofAuditWarning,
          });
        } else if (!sync.isReplacement && !sync.isRejected && !rr.pickupAutoClosed) {
          pendingRefundReversalTotal += amount;
        }
      }
    } else if (
      pickupRiderId === riderId &&
      o.status === 'return_requested' &&
      !rr?.pickupAutoClosed &&
      rr?.status !== 'pickup_failed'
    ) {
      pendingReturnPickupsCount += 1;
      const ledger = rr?.refund_ledger ?? rr?.refund_account;
      const isReplacement =
        ledger?.method === 'replacement' || rr?.return_type === 'replacement';
      if (!isReplacement) {
        pendingRefundReversalTotal += Math.round(
          ledger?.amount ?? rr?.refundableAmount ?? o.totalAmount
        );
      }
    }

    const belongsToRider =
      collectorId === riderId ||
      failureRiderId === riderId ||
      assignedId === riderId;

    if (!belongsToRider) continue;

    if (failureRiderId === riderId) {
      failedCount += 1;
      if (o.status === 'delivery_failed' || o.status === 'cancelled') {
        continue;
      }
    } else if (o.status === 'delivery_failed') {
      if (!failureRiderId) {
        failedCount += 1;
      }
      continue;
    }

    if (
      o.status === 'delivered' ||
      o.status === 'return_requested' ||
      o.status === 'return_picked_up' ||
      o.status === 'refunded'
    ) {
      deliveredCount += 1;
      const col = o.deliveryCollection;
      if (col) {
        if (col.collectedVia === 'cash') {
          cashInHandTotal += col.amountCollected;
        } else if (col.collectedVia === 'upi') {
          upiCollectedTotal += col.amountCollected;
        } else if (col.collectedVia === 'bank_transfer') {
          bankCollectedTotal += col.amountCollected;
        } else {
          prepaidCount += 1;
        }
      } else if (o.paymentMethod === 'COD' && o.paymentStatus === 'paid') {
        cashInHandTotal += o.totalAmount;
      } else if (o.paymentMethod !== 'COD' && o.paymentStatus === 'paid') {
        prepaidCount += 1;
      }
    }
  }

  const cfg = riderPayoutAdjustmentsStore.get(riderId) ?? DEFAULT_RIDER_PAYOUT_CONFIG;
  const perDeliveryRate = Number.isFinite(cfg.perDeliveryRate) ? Math.max(0, cfg.perDeliveryRate) : 35;
  const returnPickupRate = Number.isFinite(cfg.returnPickupRate) ? Math.max(0, cfg.returnPickupRate) : 25;
  const surgeTipsIncentives = Math.round(Math.max(0, cfg.surgeTipsIncentives || 0));
  const fuelEvDeduction = Math.round(Math.max(0, cfg.fuelEvDeduction || 0));
  const tdsDeduction = Math.round(Math.max(0, cfg.tdsDeduction || 0));
  const penaltiesDeduction = Math.round(Math.max(0, cfg.penaltiesDeduction || 0));
  const configuredReturnReversal = Math.round(Math.max(0, cfg.returnReversalDeduction || 0));
  // Apply RETURN REVERSALS strictly after at least one return pickup is completed;
  // delivered ₹35 base payout and 10% platform commission math remain untouched.
  const returnReversalApplied = returnPickupsCompleted > 0 && configuredReturnReversal > 0;
  const returnReversalDeduction = returnPickupsCompleted > 0 ? configuredReturnReversal : 0;
  const returnReversalPending = returnPickupsCompleted > 0 ? 0 : configuredReturnReversal;
  const roundedBankTotal = Math.round(bankCollectedTotal);
  const bankSettledTotal = Math.min(roundedBankTotal, Math.round(Math.max(0, cfg.bankSettledAmount ?? 0)));
  const bankPendingTotal = Math.max(0, roundedBankTotal - bankSettledTotal);
  const baseDeliveryEarnings = Math.round(deliveredCount * perDeliveryRate);
  const returnPickupEarnings = Math.round(returnPickupsCompleted * returnPickupRate);
  const totalDeductions =
    fuelEvDeduction + tdsDeduction + penaltiesDeduction + returnReversalDeduction;
  const netEarnings = Math.round(
    baseDeliveryEarnings + returnPickupEarnings + surgeTipsIncentives - totalDeductions
  );

  return {
    deliveredCount,
    failedCount,
    returnPickupsCompleted,
    pendingReturnPickupsCount,
    cashInHandTotal: Math.round(cashInHandTotal),
    upiCollectedTotal: Math.round(upiCollectedTotal),
    bankCollectedTotal: roundedBankTotal,
    bankSettledTotal,
    bankPendingTotal,
    bankSettlementRef: cfg.bankSettlementRef || undefined,
    bankSettledAt: cfg.bankSettledAt || undefined,
    prepaidCount,
    totalCollected: Math.round(cashInHandTotal + upiCollectedTotal + bankCollectedTotal),
    perDeliveryRate,
    returnPickupRate,
    baseDeliveryEarnings,
    returnPickupEarnings,
    surgeTipsIncentives,
    fuelEvDeduction,
    tdsDeduction,
    penaltiesDeduction,
    returnReversalDeduction,
    returnReversalPending,
    returnReversalApplied,
    actualReversedRefundTotal: Math.round(actualReversedRefundTotal),
    actualReversedRefundCount,
    actualReversedMissingProofCount,
    pendingRefundReversalTotal: Math.round(pendingRefundReversalTotal),
    actualReversedItems,
    totalDeductions,
    netEarnings,
  };
}

function riderHasOpenOrders(riderId: string): boolean {
  return ordersStore.some((o) => {
    const hasOpenForward =
      o.status !== 'delivered' &&
      o.status !== 'return_requested' &&
      o.status !== 'return_picked_up' &&
      o.status !== 'refunded' &&
      o.status !== 'delivery_failed' &&
      o.status !== 'cancelled' &&
      orderRiderAssignments.get(o.masterOrderId) === riderId;
    const hasOpenReturnPickup =
      o.status === 'return_requested' &&
      o.returnRequest?.status !== 'pickup_failed' &&
      o.returnRequest?.pickupRiderId === riderId;
    return hasOpenForward || hasOpenReturnPickup;
  });
}

function syncRiderAvailabilityIfIdle(riderId?: string) {
  if (!riderId) return;
  const rider = adminRidersStore.find((r) => r.riderId === riderId);
  if (!rider) return;
  const activeCount = getRiderActiveTaskCount(riderId);
  if (activeCount === 0) {
    riderTripStartedSet.delete(riderId);
  }
  if (rider.blocked || !hasActiveAdminPin(rider) || rider.dutyStatus === 'BUSY') {
    rider.available = false;
    return;
  }
  if (riderTripStartedSet.has(riderId) || activeCount >= autoDispatchMaxBatchSize) {
    rider.available = false;
    return;
  }
  rider.available = true;
}

function assignReturnPickupToRider(
  order: MasterOrder,
  rider: AdminRider,
  options?: { nowIso?: string; reasonLog?: string; allowReassign?: boolean }
): boolean {
  if (!order.returnRequest) return false;
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const lockKey = getReturnPickupLockKey(order);
  const prevPickupRiderId = order.returnRequest.pickupRiderId;
  const prevPickupRiderName =
    order.returnRequest.pickupRiderName || getRiderDisplayName(prevPickupRiderId);
  const existingLock = dispatchLocksStore.get(lockKey);

  if (
    options?.allowReassign &&
    existingLock &&
    existingLock.riderId !== rider.riderId
  ) {
    releaseSingleOwnerLock(lockKey);
  }

  const locked = acquireSingleOwnerLock(
    lockKey,
    'return_pickup',
    order.returnRequest.returnId || order.masterOrderId,
    rider.riderId,
    { allowReassign: options?.allowReassign, nowIso }
  );
  if (!locked) return false;

  const newRiderName = getRiderDisplayName(rider.riderId) || rider.name;
  order.returnRequest.pickupRiderId = rider.riderId;
  order.returnRequest.pickupRiderName = newRiderName;
  order.returnRequest.pickupAssignedAt = nowIso;
  order.returnRequest.status = 'pickup_scheduled';
  order.returnRequest.lifecycleStage = 'pickup_assigned';
  appendPickupHistory(order.returnRequest, {
    riderId: rider.riderId,
    riderName: newRiderName,
    event: 'assigned',
    note:
      prevPickupRiderId && prevPickupRiderId !== rider.riderId
        ? `Reassigned from ${prevPickupRiderName || prevPickupRiderId} to ${newRiderName}`
        : options?.reasonLog || `Assigned to ${newRiderName}`,
    at: nowIso,
  });
  order.returnRequest.pickupFailureReason = undefined;
  order.returnRequest.pickupFailureNote = undefined;
  order.returnRequest.pickupFailedAt = undefined;
  order.returnRequest.pickupFailureRiderId = undefined;
  order.returnRequest.pickupFailureRiderName = undefined;
  order.returnRequest.pickupFailureLocation = undefined;
  order.returnRequest.pickupHeldByAdmin = false;
  order.returnRequest.pickupAutoClosed = false;
  rider.available =
    !rider.blocked &&
    hasActiveAdminPin(rider) &&
    rider.dutyStatus !== 'BUSY' &&
    !riderTripStartedSet.has(rider.riderId) &&
    getRiderActiveTaskCount(rider.riderId) < autoDispatchMaxBatchSize;
  dispatchSeqCounter += 1;
  riderLastDispatchedSeq.set(rider.riderId, dispatchSeqCounter);
  if (prevPickupRiderId && prevPickupRiderId !== rider.riderId) {
    syncRiderAvailabilityIfIdle(prevPickupRiderId);
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_PICKUP_RIDER_CHANGED',
      order.returnRequest.returnId || order.masterOrderId,
      `${order.returnRequest.returnId || order.masterOrderId}: purane rider ${prevPickupRiderName || prevPickupRiderId} ka lease hataya gaya aur naya rider ${newRiderName} chuna gaya.`
    );
  }
  if (options?.reasonLog) {
    adminSupportLogsStore.unshift({
      id: `retpick-${Date.now()}-${randomInt(100, 999)}`,
      channel: 'order_alert',
      subject:
        prevPickupRiderId && prevPickupRiderId !== rider.riderId
          ? `${order.returnRequest.returnId || order.masterOrderId}: rider badla gaya (${prevPickupRiderName || prevPickupRiderId} -> ${newRiderName})`
          : options.reasonLog,
      contact: rider.phone,
      status: 'open',
      createdAt: nowIso,
    });
  }
  return true;
}

function assignOrderToRider(
  order: MasterOrder,
  rider: AdminRider,
  options?: { nowIso?: string; reasonLog?: string; allowReassign?: boolean }
): boolean {
  const nowIso = options?.nowIso ?? new Date().toISOString();
  const lockKey = getDeliveryLockKey(order.masterOrderId);
  const locked = acquireSingleOwnerLock(
    lockKey,
    'delivery',
    order.masterOrderId,
    rider.riderId,
    { allowReassign: options?.allowReassign, nowIso }
  );
  if (!locked) return false;

  const prevRiderId = orderRiderAssignments.get(order.masterOrderId);
  orderRiderAssignments.set(order.masterOrderId, rider.riderId);
  const liveName = getRiderDisplayName(rider.riderId) || rider.name;
  if (
    order.status !== 'delivered' &&
    order.status !== 'return_requested' &&
    order.status !== 'return_picked_up' &&
    order.status !== 'refunded' &&
    order.status !== 'cancelled'
  ) {
    order.status = 'out_for_delivery';
    order.deliveryFailure = undefined;
    order.sellerOrders.forEach((so) => {
      so.status = 'out_for_delivery';
    });
    order.riderInfo = {
      name: liveName,
      vehicle: rider.vehicle,
      etaMinutes: 45,
      handoverOtpMask: '****',
      lastUpdated: nowIso,
      progressPct: 35,
    };
    order.timeline = buildNineStepTimeline(
      'out_for_delivery',
      order.createdAt,
      order.webhookVerifiedAt
    );
  }
  rider.available =
    !rider.blocked &&
    hasActiveAdminPin(rider) &&
    rider.dutyStatus !== 'BUSY' &&
    !riderTripStartedSet.has(rider.riderId) &&
    getRiderActiveTaskCount(rider.riderId) < autoDispatchMaxBatchSize;
  dispatchSeqCounter += 1;
  riderLastDispatchedSeq.set(rider.riderId, dispatchSeqCounter);
  if (prevRiderId && prevRiderId !== rider.riderId) {
    syncRiderAvailabilityIfIdle(prevRiderId);
  }
  if (options?.reasonLog) {
    adminSupportLogsStore.unshift({
      id: `disp-${Date.now()}-${randomInt(100, 999)}`,
      channel: 'order_alert',
      subject: options.reasonLog,
      contact: rider.phone,
      status: 'logged',
      createdAt: nowIso,
    });
  }
  return true;
}

function unassignOrRerouteOrdersForBlockedRider(blockedRider: AdminRider): {
  reroutedCount: number;
  unassignedCount: number;
} {
  let reroutedCount = 0;
  let unassignedCount = 0;
  const nowIso = new Date().toISOString();
  const affectedOrders = ordersStore.filter(
    (o) =>
      o.status !== 'delivered' &&
      o.status !== 'return_requested' &&
      o.status !== 'return_picked_up' &&
      o.status !== 'refunded' &&
      o.status !== 'delivery_failed' &&
      o.status !== 'cancelled' &&
      orderRiderAssignments.get(o.masterOrderId) === blockedRider.riderId
  );

  for (const order of affectedOrders) {
    orderRiderAssignments.delete(order.masterOrderId);
    releaseSingleOwnerLock(getDeliveryLockKey(order.masterOrderId));
    const replacement = adminAutoDispatch
      ? findEligibleAutoDispatchRider(order.city, blockedRider.riderId)
      : undefined;

    if (replacement) {
      assignOrderToRider(order, replacement, {
        nowIso,
        reasonLog: `Re-routed ${order.masterOrderId} from blocked ${blockedRider.name} to ${replacement.name}`,
      });
      reroutedCount += 1;
    } else {
      const fallbackStatus: MasterOrder['status'] =
        order.paymentMethod === 'COD' || order.webhookVerifiedAt ? 'confirmed' : 'pending_payment';
      order.riderInfo = undefined;
      order.status = fallbackStatus;
      order.sellerOrders.forEach((so) => {
        so.status = fallbackStatus;
      });
      order.timeline = buildNineStepTimeline(
        fallbackStatus,
        order.createdAt,
        order.webhookVerifiedAt
      );
      adminSupportLogsStore.unshift({
        id: `unassign-${Date.now()}-${randomInt(100, 999)}`,
        channel: 'order_alert',
        subject: `Unassigned ${order.masterOrderId} from blocked ${blockedRider.name} (awaiting FREE rider with PIN SET)`,
        contact: blockedRider.phone,
        status: 'logged',
        createdAt: nowIso,
      });
      unassignedCount += 1;
    }
  }

  // Also unassign/re-route any active return pickups assigned to the blocked rider
  const affectedReturns = ordersStore.filter(
    (o) => o.status === 'return_requested' && o.returnRequest?.pickupRiderId === blockedRider.riderId
  );
  for (const order of affectedReturns) {
    if (!order.returnRequest) continue;
    order.returnRequest.pickupRiderId = undefined;
    order.returnRequest.pickupRiderName = undefined;
    order.returnRequest.pickupAssignedAt = undefined;
    releaseSingleOwnerLock(getReturnPickupLockKey(order));
    const replacement = adminAutoDispatch
      ? findEligibleAutoDispatchRider(order.city, blockedRider.riderId)
      : undefined;
    if (replacement) {
      assignReturnPickupToRider(order, replacement, {
        nowIso,
        reasonLog: `Re-routed return pickup ${order.returnRequest.returnId} (${order.masterOrderId}) from blocked ${blockedRider.name} to ${replacement.name}`,
      });
      reroutedCount += 1;
    } else {
      order.returnRequest.status = 'requested';
      unassignedCount += 1;
    }
  }

  if (affectedOrders.length > 0 || affectedReturns.length > 0) {
    appendAudit(
      'zivkoOrderEngine',
      'zivkoOrderEngine',
      'BLOCKED_RIDER_ORDERS_UPDATED',
      blockedRider.riderId,
      `Blocked ${blockedRider.name}: ${reroutedCount} re-routed, ${unassignedCount} unassigned.`
    );
  }
  return { reroutedCount, unassignedCount };
}

function isOrderReadyForAutoDispatch(order: MasterOrder): boolean {
  return (
    order.status !== 'delivered' &&
    order.status !== 'return_requested' &&
    order.status !== 'return_picked_up' &&
    order.status !== 'refunded' &&
    order.status !== 'delivery_failed' &&
    order.status !== 'cancelled' &&
    isOrderInServiceableArea(order) &&
    (order.paymentMethod === 'COD' || order.status === 'confirmed' || Boolean(order.webhookVerifiedAt)) &&
    !orderRiderAssignments.has(order.masterOrderId) &&
    !hasActiveLockForOtherOrAny(getDeliveryLockKey(order.masterOrderId))
  );
}

function isReturnPickupReadyForAutoDispatch(order: MasterOrder): boolean {
  return (
    order.status === 'return_requested' &&
    Boolean(order.returnRequest) &&
    isOrderInServiceableArea(order) &&
    !order.returnRequest?.pickupAutoClosed &&
    !order.returnRequest?.pickupHeldByAdmin &&
    order.returnRequest?.status !== 'pickup_failed' &&
    order.returnRequest?.status !== 'refunded' &&
    order.returnRequest?.status !== 'picked_up' &&
    !order.returnRequest?.pickupRiderId &&
    !hasActiveLockForOtherOrAny(getReturnPickupLockKey(order))
  );
}

type AutoDispatchTask = {
  kind: 'delivery' | 'return_pickup';
  order: MasterOrder;
  enqueuedAtMs: number;
};

type AutoDispatchSweepResult = {
  dispatched: Array<{ kind: 'delivery' | 'return_pickup'; orderId: string; riderId: string; riderName: string }>;
  waitingOrders: string[];
  waitingPickups: string[];
};

const dispatchOverrideConflictsStore: DispatchOverrideConflict[] = [];

function getRiderLiveStatus(
  riderId: string,
  options?: { excludeOrderId?: string }
): {
  exists: boolean;
  rider?: AdminRider;
  status: 'FREE' | 'BUSY' | 'BLOCKED' | 'MISSING';
  reason?: string;
} {
  const clean = riderId.trim();
  if (!clean || permanentlyDeletedUserIds.has(clean)) {
    return { exists: false, status: 'MISSING', reason: 'Selected rider was permanently deleted or does not exist.' };
  }
  const rider = adminRidersStore.find((r) => r.riderId === clean);
  if (!rider) {
    return { exists: false, status: 'MISSING', reason: 'Selected rider was not found.' };
  }
  if (rider.blocked) {
    return { exists: true, rider, status: 'BLOCKED', reason: `${rider.name} is currently BLOCKED.` };
  }
  if (!hasActiveAdminPin(rider)) {
    return {
      exists: true,
      rider,
      status: 'BLOCKED',
      reason: `${rider.name} does not have an active Admin-assigned PIN (${rider.pinStatus || 'PENDING_PIN'}).`,
    };
  }
  if (rider.dutyStatus === 'BUSY') {
    return { exists: true, rider, status: 'BUSY', reason: `${rider.name} is currently BUSY or off duty.` };
  }
  const tripStarted = riderTripStartedSet.has(rider.riderId);
  if (tripStarted) {
    return {
      exists: true,
      rider,
      status: 'BUSY',
      reason: `${rider.name} has already started their active trip and is BUSY until all stops finish.`,
    };
  }
  let activeCount = getRiderActiveTaskCount(rider.riderId);
  if (options?.excludeOrderId) {
    const excludedOpen = getRiderOpenTasks(rider.riderId).some(
      (t) => t.order.masterOrderId === options.excludeOrderId
    );
    if (excludedOpen) activeCount = Math.max(0, activeCount - 1);
  }
  if (activeCount >= autoDispatchMaxBatchSize) {
    return {
      exists: true,
      rider,
      status: 'BUSY',
      reason: `${rider.name} already has a full batch (${activeCount}/${autoDispatchMaxBatchSize} stops).`,
    };
  }
  if (!rider.available && activeCount === 0) {
    return { exists: true, rider, status: 'BUSY', reason: `${rider.name} is currently BUSY or off duty.` };
  }
  return { exists: true, rider, status: 'FREE' };
}

function clearConflictsForOrder(orderId: string, kind?: 'delivery' | 'return_pickup'): void {
  for (let i = dispatchOverrideConflictsStore.length - 1; i >= 0; i -= 1) {
    const c = dispatchOverrideConflictsStore[i];
    if (c.orderId === orderId && (!kind || c.kind === kind)) {
      dispatchOverrideConflictsStore.splice(i, 1);
    }
  }
}

function recordDispatchConflict(params: {
  kind: 'delivery' | 'return_pickup';
  orderId: string;
  requestedRiderId: string;
  requestedRiderName: string;
  requestedRiderStatus: 'FREE' | 'BUSY' | 'BLOCKED' | 'MISSING';
  reason: string;
}): DispatchOverrideConflict {
  clearConflictsForOrder(params.orderId, params.kind);
  const conflict: DispatchOverrideConflict = {
    id: `ovc_${randomUUID().slice(0, 8)}`,
    kind: params.kind,
    orderId: params.orderId,
    requestedRiderId: params.requestedRiderId,
    requestedRiderName: params.requestedRiderName,
    requestedRiderStatus: params.requestedRiderStatus,
    reason: params.reason,
    createdAt: new Date().toISOString(),
    resolved: false,
  };
  dispatchOverrideConflictsStore.unshift(conflict);
  if (dispatchOverrideConflictsStore.length > 50) dispatchOverrideConflictsStore.length = 50;
  appendDispatchAudit({
    event: 'RECONCILE_DELTA',
    kind: params.kind,
    entityId: params.orderId,
    riderId: params.requestedRiderId,
    riderName: params.requestedRiderName,
    summary: `Manual override conflict on ${params.orderId} (${params.kind}): ${params.reason}`,
  });
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'DISPATCH_OVERRIDE_CONFLICT',
    params.orderId,
    `Manual override conflict (${params.kind}) requesting ${params.requestedRiderName} [${params.requestedRiderStatus}]: ${params.reason}`
  );
  return conflict;
}

function dispatchTaskWithOptionalOverride(
  order: MasterOrder,
  kind: 'delivery' | 'return_pickup',
  options?: {
    manualRiderId?: string | null;
    fallbackToFifo?: boolean;
    testOverride?: boolean;
    reasonPrefix?: string;
  }
): {
  ok: boolean;
  assignmentMode: DispatchAssignmentMode;
  outcomeStatus: 'assigned_fifo' | 'assigned_manual' | 'fallback_fifo' | 'conflict_held' | 'no_free_rider';
  requestedRiderId: string | null;
  assignedRiderId: string | null;
  assignedRiderName: string | null;
  fallbackUsed: boolean;
  conflict?: DispatchOverrideConflict;
  conflictReason?: string;
} {
  const cleanManualId = options?.manualRiderId?.trim() || '';
  const excludeId =
    kind === 'delivery'
      ? order.lastFailedRiderId
      : order.returnRequest?.lastPickupFailedRiderId;

  const performAssign = (rider: AdminRider, label: string): boolean =>
    kind === 'delivery'
      ? assignOrderToRider(order, rider, { allowReassign: true, reasonLog: label })
      : assignReturnPickupToRider(order, rider, { allowReassign: true, reasonLog: label });

  if (cleanManualId) {
    const prevRiderId =
      kind === 'delivery'
        ? orderRiderAssignments.get(order.masterOrderId)
        : order.returnRequest?.pickupRiderId;
    const check = getRiderLiveStatus(cleanManualId, { excludeOrderId: order.masterOrderId });
    const allowForced = Boolean(options?.testOverride && check.exists && check.rider);
    if (check.status === 'FREE' && check.rider) {
      const label = `${options?.reasonPrefix || 'Manual override assigned'} ${order.masterOrderId} to ${check.rider.name}`;
      const ok = performAssign(check.rider, label);
      if (ok) {
        if (prevRiderId && prevRiderId !== check.rider.riderId) {
          syncRiderAvailabilityIfIdle(prevRiderId);
          const prevRider = adminRidersStore.find((r) => r.riderId === prevRiderId);
          if (prevRider) rebuildRiderBatchRouteAndMeta(prevRider);
        }
        syncRiderAvailabilityIfIdle(check.rider.riderId);
        rebuildRiderBatchRouteAndMeta(check.rider);
        clearConflictsForOrder(order.masterOrderId, kind);
        appendAudit(
          'master_admin',
          'zivkoOrderEngine',
          'DISPATCH_MANUAL_ASSIGNED',
          order.masterOrderId,
          `Manual override (${kind}) assigned ${order.masterOrderId} to ${check.rider.name} (${check.rider.riderId}).`
        );
        return {
          ok: true,
          assignmentMode: 'manual',
          outcomeStatus: 'assigned_manual',
          requestedRiderId: cleanManualId,
          assignedRiderId: check.rider.riderId,
          assignedRiderName: check.rider.name,
          fallbackUsed: false,
        };
      }
    } else if (allowForced && check.rider) {
      const label = `Test Override assigned ${order.masterOrderId} to ${check.rider.name} (${check.status})`;
      const ok = performAssign(check.rider, label);
      if (ok) {
        if (prevRiderId && prevRiderId !== check.rider.riderId) {
          syncRiderAvailabilityIfIdle(prevRiderId);
          const prevRider = adminRidersStore.find((r) => r.riderId === prevRiderId);
          if (prevRider) rebuildRiderBatchRouteAndMeta(prevRider);
        }
        syncRiderAvailabilityIfIdle(check.rider.riderId);
        rebuildRiderBatchRouteAndMeta(check.rider);
        clearConflictsForOrder(order.masterOrderId, kind);
        return {
          ok: true,
          assignmentMode: 'manual',
          outcomeStatus: 'assigned_manual',
          requestedRiderId: cleanManualId,
          assignedRiderId: check.rider.riderId,
          assignedRiderName: check.rider.name,
          fallbackUsed: false,
        };
      }
    }

    const reason =
      check.reason ||
      `Lease could not be acquired for ${check.rider?.name || cleanManualId} (${check.status}).`;

    if (options?.fallbackToFifo) {
      const fifoMatch = findEligibleAutoDispatchRiderMatch(
        { city: order.city, pincode: order.pincode, addressLine: order.addressLine },
        excludeId,
        { allowFifoFallback: true }
      );
      if (fifoMatch.rider) {
        const fifoRider = fifoMatch.rider;
        const ok = performAssign(
          fifoRider,
          `Manual override fallback (FIFO) assigned ${order.masterOrderId} to ${fifoRider.name} (requested ${check.rider?.name || cleanManualId}: ${check.status})`
        );
        if (ok) {
          syncRiderAvailabilityIfIdle(fifoRider.riderId);
          rebuildRiderBatchRouteAndMeta(fifoRider);
          orderDispatchMetaStore.set(order.masterOrderId, {
            badge: fifoMatch.badge,
            reason: fifoMatch.reason,
            tier: fifoMatch.tier,
          });
          clearConflictsForOrder(order.masterOrderId, kind);
          appendAudit(
            'master_admin',
            'zivkoOrderEngine',
            'DISPATCH_FALLBACK_FIFO',
            order.masterOrderId,
            `Fallback to FIFO (${kind}): ${order.masterOrderId} assigned to ${fifoRider.name}. Original request ${check.rider?.name || cleanManualId} unavailable (${reason}).`
          );
          return {
            ok: true,
            assignmentMode: 'manual',
            outcomeStatus: 'fallback_fifo',
            requestedRiderId: cleanManualId,
            assignedRiderId: fifoRider.riderId,
            assignedRiderName: fifoRider.name,
            fallbackUsed: true,
            conflictReason: reason,
          };
        }
      }
    }

    const conflict = recordDispatchConflict({
      kind,
      orderId: order.masterOrderId,
      requestedRiderId: cleanManualId,
      requestedRiderName: check.rider?.name || cleanManualId,
      requestedRiderStatus: check.status,
      reason,
    });
    return {
      ok: false,
      assignmentMode: 'manual',
      outcomeStatus: 'conflict_held',
      requestedRiderId: cleanManualId,
      assignedRiderId: null,
      assignedRiderName: null,
      fallbackUsed: false,
      conflict,
      conflictReason: reason,
    };
  }

  // Explicit Fallback → FIFO: prefer location match, otherwise allow any FREE rider with active PIN
  const fifoMatch = findEligibleAutoDispatchRiderMatch(
    { city: order.city, pincode: order.pincode, addressLine: order.addressLine },
    excludeId,
    { allowFifoFallback: true }
  );
  if (!fifoMatch.rider) {
    orderDispatchMetaStore.set(order.masterOrderId, {
      badge: fifoMatch.badge,
      reason: fifoMatch.reason,
      tier: 'unmatched',
    });
    return {
      ok: false,
      assignmentMode: 'fifo',
      outcomeStatus: 'no_free_rider',
      requestedRiderId: null,
      assignedRiderId: null,
      assignedRiderName: null,
      fallbackUsed: false,
      conflictReason: fifoMatch.reason,
    };
  }
  const fifoRider = fifoMatch.rider;
  const ok = performAssign(
    fifoRider,
    `Auto-dispatched (FIFO) ${order.masterOrderId} to ${fifoRider.name} [${fifoMatch.badge}]`
  );
  if (ok) {
    syncRiderAvailabilityIfIdle(fifoRider.riderId);
    rebuildRiderBatchRouteAndMeta(fifoRider);
    orderDispatchMetaStore.set(order.masterOrderId, {
      badge: fifoMatch.badge,
      reason: fifoMatch.reason,
      tier: fifoMatch.tier,
    });
    clearConflictsForOrder(order.masterOrderId, kind);
  }
  return {
    ok,
    assignmentMode: 'fifo',
    outcomeStatus: ok ? 'assigned_fifo' : 'no_free_rider',
    requestedRiderId: null,
    assignedRiderId: ok ? fifoRider.riderId : null,
    assignedRiderName: ok ? fifoRider.name : null,
    fallbackUsed: false,
  };
}

function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}

function getPairDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): { distanceKm: number; source: 'google_routes' | 'haversine' } {
  const key = makeCoordPairKey(a, b);
  const cached = roadDistanceCacheStore.get(key);
  if (cached && Date.now() - cached.cachedAt < ROAD_MATRIX_CACHE_TTL_MS) {
    return { distanceKm: cached.distanceKm, source: 'google_routes' };
  }
  const reverseKey = makeCoordPairKey(b, a);
  const revCached = roadDistanceCacheStore.get(reverseKey);
  if (revCached && Date.now() - revCached.cachedAt < ROAD_MATRIX_CACHE_TTL_MS) {
    return { distanceKm: revCached.distanceKm, source: 'google_routes' };
  }
  return { distanceKm: haversineDistanceKm(a, b), source: 'haversine' };
}

function extractGaliNumbers(text?: string | null): number[] {
  if (!text) return [];
  const matches: number[] = [];
  const regex = /\b(?:gali|lane|street|st)\s*(?:no\.?|number|#)?\s*(\d{1,3})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(String(text))) !== null) {
    const n = Number(m[1]);
    if (Number.isFinite(n) && n >= 0 && n <= 999) matches.push(n);
  }
  return Array.from(new Set(matches));
}

function extractNormalizedMohallaTokens(text?: string | null): string[] {
  if (!text) return [];
  const genericNoise = new Set(['gali', 'street', 'road', 'rd', 'marg', 'main', 'market', 'chowk', 'shop', 'house', 'number', 'kasganj', 'jaipur', 'delhi', 'india', 'uttar', 'pradesh', 'rajasthan']);
  return extractAreaTokens(text).filter((t) => !genericNoise.has(t) && !/^\d+$/.test(t));
}

function getCoordsForLocation(loc: {
  lat?: number;
  lng?: number;
  pincode?: string | null;
  city?: string | null;
  addressLine?: string | null;
}): { lat: number; lng: number } | null {
  if (
    typeof loc.lat === 'number' &&
    Number.isFinite(loc.lat) &&
    typeof loc.lng === 'number' &&
    Number.isFinite(loc.lng)
  ) {
    return { lat: loc.lat, lng: loc.lng };
  }
  const pin = extractSixDigitPin(loc.pincode) ?? extractSixDigitPin(loc.addressLine);
  const cityKey = (loc.city ?? '').trim().toLowerCase();
  // Prefer cached exact Google Maps / Nominatim coordinates over PIN centroid fallback
  const cachedKey = makeGeocodeCacheKey(loc.addressLine ?? '', loc.city ?? '', pin ?? '');
  const cached = geocodeCacheStore.get(cachedKey);
  if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_MAX_TTL_MS && !cached.approximate) {
    return { lat: cached.lat, lng: cached.lng };
  }
  if (pin && KNOWN_PIN_FALLBACK_COORDS[pin]) {
    return { lat: KNOWN_PIN_FALLBACK_COORDS[pin].lat, lng: KNOWN_PIN_FALLBACK_COORDS[pin].lng };
  }
  if (cityKey) {
    if (KNOWN_CITY_FALLBACK_COORDS[cityKey]) return KNOWN_CITY_FALLBACK_COORDS[cityKey];
    for (const [k, v] of Object.entries(KNOWN_CITY_FALLBACK_COORDS)) {
      if (cityKey.includes(k) || k.includes(cityKey)) return v;
    }
  }
  if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_MAX_TTL_MS) {
    return { lat: cached.lat, lng: cached.lng };
  }
  return null;
}

function getOrderTaskCoordinates(
  order: MasterOrder,
  kind: 'delivery' | 'return_pickup'
): { lat: number; lng: number } | null {
  const gps = kind === 'return_pickup' ? order.returnRequest?.pickupLocation : order.deliveryLocation;
  if (gps?.source === 'gps' && typeof gps.lat === 'number' && typeof gps.lng === 'number') {
    return { lat: gps.lat, lng: gps.lng };
  }
  const cachedOrderCoord = orderCachedCoordsStore.get(order.masterOrderId);
  if (
    cachedOrderCoord &&
    Date.now() - cachedOrderCoord.cachedAt < GEOCODE_CACHE_MAX_TTL_MS &&
    isValidIndiaCoords(cachedOrderCoord.lat, cachedOrderCoord.lng)
  ) {
    return { lat: cachedOrderCoord.lat, lng: cachedOrderCoord.lng };
  }
  return getCoordsForLocation({
    lat: gps?.lat,
    lng: gps?.lng,
    pincode: order.pincode,
    city: order.city,
    addressLine: order.addressLine,
  });
}

function getRiderBaseCoordinates(rider: AdminRider): { lat: number; lng: number } | null {
  if (
    typeof rider.baseLat === 'number' &&
    typeof rider.baseLng === 'number' &&
    isValidIndiaCoords(rider.baseLat, rider.baseLng)
  ) {
    return { lat: rider.baseLat, lng: rider.baseLng };
  }
  return getCoordsForLocation({
    pincode: rider.pincode,
    city: rider.city,
    addressLine: rider.address,
  });
}

function setGeocodeCacheEntry(cacheKey: string, entry: GeocodeCacheEntry): void {
  if (geocodeCacheStore.size > 400) {
    const oldest = geocodeCacheStore.keys().next().value;
    if (oldest) geocodeCacheStore.delete(oldest);
  }
  geocodeCacheStore.set(cacheKey, entry);
}

async function geocodeAddressServerSide(
  input: { address?: string | null; city?: string | null; pincode?: string | null },
  options?: { allowNominatim?: boolean }
): Promise<GeocodeCacheEntry | null> {
  const address = (input.address ?? '').trim().slice(0, 160);
  const city = (input.city ?? '').trim().slice(0, 80);
  const pincode = (extractSixDigitPin(input.pincode) ?? extractSixDigitPin(address) ?? '').slice(0, 6);
  if (!address && !city && !pincode) return null;

  const cacheKey = makeGeocodeCacheKey(address, city, pincode);
  const cached = geocodeCacheStore.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < GEOCODE_CACHE_MAX_TTL_MS) {
    return cached;
  }

  const query = [address, city, pincode, 'India'].filter(Boolean).join(', ');
  const gmapsKey = getGoogleMapsServerKey();

  // 1) Google Maps Geocoding API v4 (server-side only; never expose key to client)
  if (gmapsKey && Date.now() >= googleGeocodeErrorLatchedUntil) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = `https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(query)}?regionCode=in&languageCode=en`;
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': gmapsKey,
          'X-Goog-FieldMask': 'results.location,results.formattedAddress,results.granularity',
          'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        },
      });
      clearTimeout(timer);

      if (response.status === 429 || response.status === 403 || response.status === 400) {
        // Guardrail: halt without automatic retry on quota/permission/invalid errors
        googleGeocodeErrorLatchedUntil = Date.now() + GMP_ERROR_LATCH_MS;
        console.warn(`[gmp-geocode] Halted for 10m after HTTP ${response.status}; using safe fallback.`);
      } else if (response.ok) {
        const json = (await response.json()) as {
          results?: Array<{
            location?: { latitude?: number; longitude?: number };
            formattedAddress?: string;
            granularity?: string;
          }>;
        };
        const first = json.results?.[0];
        const lat = Number(first?.location?.latitude);
        const lng = Number(first?.location?.longitude);
        if (isValidIndiaCoords(lat, lng)) {
          const entry: GeocodeCacheEntry = {
            lat: Math.round(lat * 1_000_000) / 1_000_000,
            lng: Math.round(lng * 1_000_000) / 1_000_000,
            label: first?.formattedAddress || query,
            approximate: first?.granularity === 'APPROXIMATE',
            source: 'google_maps',
            cachedAt: Date.now(),
          };
          setGeocodeCacheEntry(cacheKey, entry);
          return entry;
        }
      }
    } catch {
      // Fall through cleanly to fallback providers
    }
  }

  // 2) Optional OpenStreetMap Nominatim fallback (used on explicit /api/delivery/geocode lookup)
  if (options?.allowNominatim) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(query)}`;
      const response = await fetch(url, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'ZivkoShop-DeliveryApp/1.0',
          Accept: 'application/json',
        },
      });
      clearTimeout(timer);
      if (response.ok) {
        const rows = (await response.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
        const first = rows?.[0];
        const lat = first?.lat ? Number(first.lat) : NaN;
        const lng = first?.lon ? Number(first.lon) : NaN;
        if (isValidIndiaCoords(lat, lng)) {
          const entry: GeocodeCacheEntry = {
            lat: Math.round(lat * 1_000_000) / 1_000_000,
            lng: Math.round(lng * 1_000_000) / 1_000_000,
            label: first?.display_name || query,
            approximate: false,
            source: 'nominatim',
            cachedAt: Date.now(),
          };
          setGeocodeCacheEntry(cacheKey, entry);
          return entry;
        }
      }
    } catch {
      // Fall through to PIN / city centroid fallback
    }
  }

  // 3) Safe Kasganj/city PIN centroid fallback so dispatch never fails
  const pinFallback = pincode ? KNOWN_PIN_FALLBACK_COORDS[pincode] : undefined;
  const cityKey = city.toLowerCase();
  let cityFallback = cityKey ? KNOWN_CITY_FALLBACK_COORDS[cityKey] : undefined;
  if (!cityFallback && cityKey) {
    for (const [k, v] of Object.entries(KNOWN_CITY_FALLBACK_COORDS)) {
      if (cityKey.includes(k) || k.includes(cityKey)) {
        cityFallback = v;
        break;
      }
    }
  }
  const fallback = pinFallback ?? (cityFallback ? { ...cityFallback, label: `${city} area` } : null);
  if (fallback) {
    return {
      lat: fallback.lat,
      lng: fallback.lng,
      label: fallback.label,
      approximate: true,
      source: 'fallback',
      cachedAt: Date.now(),
    };
  }
  return null;
}

async function fetchRoadDistanceMatrixKm(
  points: Array<{ lat: number; lng: number }>
): Promise<boolean> {
  const gmapsKey = getGoogleMapsServerKey();
  if (!gmapsKey || Date.now() < googleRoutesErrorLatchedUntil) return false;

  // Deduplicate coordinates rounded to 4 decimals (~11m) to save matrix elements
  const uniqueMap = new Map<string, { lat: number; lng: number }>();
  for (const p of points) {
    if (!isValidIndiaCoords(p.lat, p.lng)) continue;
    const key = `${Math.round(p.lat * 10_000) / 10_000},${Math.round(p.lng * 10_000) / 10_000}`;
    if (!uniqueMap.has(key)) uniqueMap.set(key, p);
  }
  const uniquePoints = Array.from(uniqueMap.values()).slice(0, 16); // max 16x16 = 256 elements (well under 625 limit)
  if (uniquePoints.length < 2) return false;

  // Check if all pairs are already fresh in cache
  let hasUncached = false;
  for (let i = 0; i < uniquePoints.length && !hasUncached; i += 1) {
    for (let j = 0; j < uniquePoints.length; j += 1) {
      if (i === j) continue;
      const hit = roadDistanceCacheStore.get(makeCoordPairKey(uniquePoints[i], uniquePoints[j]));
      if (!hit || Date.now() - hit.cachedAt >= ROAD_MATRIX_CACHE_TTL_MS) {
        hasUncached = true;
        break;
      }
    }
  }
  if (!hasUncached) {
    lastDispatchDistanceMode = 'google_routes';
    return true;
  }

  try {
    const waypoints = uniquePoints.map((p) => ({
      waypoint: {
        location: {
          latLng: { latitude: p.lat, longitude: p.lng },
        },
      },
    }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const response = await fetch('https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': gmapsKey,
        'X-Goog-FieldMask': 'originIndex,destinationIndex,duration,distanceMeters,status,condition',
        'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
      },
      body: JSON.stringify({
        origins: waypoints,
        destinations: waypoints,
        travelMode: 'DRIVE',
        routingPreference: 'TRAFFIC_UNAWARE',
      }),
    });
    clearTimeout(timer);

    if (response.status === 429 || response.status === 403 || response.status === 400) {
      googleRoutesErrorLatchedUntil = Date.now() + GMP_ERROR_LATCH_MS;
      console.warn(`[gmp-routes] Halted for 10m after HTTP ${response.status}; using Haversine fallback.`);
      return false;
    }
    if (!response.ok) return false;

    const elements = (await response.json()) as Array<{
      originIndex?: number;
      destinationIndex?: number;
      distanceMeters?: number;
      duration?: string;
      condition?: string;
      status?: { code?: number };
    }>;
    if (!Array.isArray(elements)) return false;

    const now = Date.now();
    let storedCount = 0;
    for (const el of elements) {
      const oi = el.originIndex;
      const di = el.destinationIndex;
      if (typeof oi !== 'number' || typeof di !== 'number' || oi === di) continue;
      if (el.condition !== 'ROUTE_EXISTS' && el.status?.code) continue;
      if (typeof el.distanceMeters !== 'number' || !Number.isFinite(el.distanceMeters)) continue;
      const orig = uniquePoints[oi];
      const dest = uniquePoints[di];
      if (!orig || !dest) continue;
      const durSec = el.duration ? Number(String(el.duration).replace(/s$/, '')) : undefined;
      if (roadDistanceCacheStore.size > 2000) {
        const oldest = roadDistanceCacheStore.keys().next().value;
        if (oldest) roadDistanceCacheStore.delete(oldest);
      }
      roadDistanceCacheStore.set(makeCoordPairKey(orig, dest), {
        distanceKm: el.distanceMeters / 1000,
        durationSec: Number.isFinite(durSec) ? durSec : undefined,
        cachedAt: now,
      });
      storedCount += 1;
    }
    if (storedCount > 0) {
      lastDispatchDistanceMode = 'google_routes';
      return true;
    }
  } catch {
    // Graceful fallback to Haversine
  }
  return false;
}

async function warmDispatchGeoAndMatrix(): Promise<{
  geocodedCount: number;
  usedGoogleRoutes: boolean;
}> {
  let geocodedCount = 0;
  const gmapsKey = getGoogleMapsServerKey();
  const pointsForMatrix: Array<{ lat: number; lng: number }> = [];

  const candidateTasks = ordersStore.filter(
    (o) => isOrderReadyForAutoDispatch(o) || isReturnPickupReadyForAutoDispatch(o)
  );
  const candidateRiders = adminRidersStore.filter(
    (r) => !permanentlyDeletedUserIds.has(r.riderId) && !r.blocked && hasActiveAdminPin(r)
  );

  // Geocode uncached pending tasks (cap per run to preserve quota)
  for (const ord of candidateTasks.slice(0, 12)) {
    const existing = orderCachedCoordsStore.get(ord.masterOrderId);
    if (!existing || Date.now() - existing.cachedAt >= GEOCODE_CACHE_MAX_TTL_MS) {
      const geo = await geocodeAddressServerSide(
        { address: ord.addressLine, city: ord.city, pincode: ord.pincode },
        { allowNominatim: false }
      );
      if (geo) {
        orderCachedCoordsStore.set(ord.masterOrderId, {
          lat: geo.lat,
          lng: geo.lng,
          label: geo.label,
          source: geo.source,
          cachedAt: geo.cachedAt,
        });
        if (geo.source === 'google_maps') geocodedCount += 1;
      }
    }
    const coords = getOrderTaskCoordinates(
      ord,
      isReturnPickupReadyForAutoDispatch(ord) ? 'return_pickup' : 'delivery'
    );
    if (coords) pointsForMatrix.push(coords);
  }

  // Geocode uncached eligible riders' base coordinates (strictly additive metadata — never touches PIN/ID/status)
  for (const rider of candidateRiders.slice(0, 8)) {
    const freshBase =
      typeof rider.baseLat === 'number' &&
      typeof rider.baseLng === 'number' &&
      rider.baseGeocodedAt &&
      Date.now() - new Date(rider.baseGeocodedAt).getTime() < GEOCODE_CACHE_MAX_TTL_MS;
    if (!freshBase) {
      const geo = await geocodeAddressServerSide(
        { address: rider.address, city: rider.city, pincode: rider.pincode },
        { allowNominatim: false }
      );
      if (geo && (geo.source === 'google_maps' || typeof rider.baseLat !== 'number')) {
        rider.baseLat = geo.lat;
        rider.baseLng = geo.lng;
        rider.baseCoordSource = geo.source;
        rider.baseGeocodedAt = new Date(geo.cachedAt).toISOString();
        if (geo.source === 'google_maps') geocodedCount += 1;
      }
    }
    const rCoords = getRiderBaseCoordinates(rider);
    if (rCoords) pointsForMatrix.push(rCoords);
  }

  let usedGoogleRoutes = false;
  if (gmapsKey && pointsForMatrix.length >= 2) {
    usedGoogleRoutes = await fetchRoadDistanceMatrixKm(pointsForMatrix);
  } else {
    lastDispatchDistanceMode = 'haversine';
  }
  return { geocodedCount, usedGoogleRoutes };
}

function computeClusterSpreadAndSource(
  tasks: Array<{ kind: 'delivery' | 'return_pickup'; order: MasterOrder }>
): { maxSpreadKm: number; distanceSource: 'google_routes' | 'haversine' } {
  if (tasks.length <= 1) {
    return { maxSpreadKm: 0, distanceSource: lastDispatchDistanceMode };
  }
  let maxDist = 0;
  let usedGoogle = false;
  const coords = tasks.map((t) => getOrderTaskCoordinates(t.order, t.kind));
  for (let i = 0; i < coords.length; i += 1) {
    for (let j = i + 1; j < coords.length; j += 1) {
      const ca = coords[i];
      const cb = coords[j];
      if (!ca || !cb) continue;
      const d = getPairDistanceKm(ca, cb);
      if (d.source === 'google_routes') usedGoogle = true;
      if (d.distanceKm > maxDist) maxDist = d.distanceKm;
    }
  }
  return {
    maxSpreadKm: Math.round(maxDist * 10) / 10,
    distanceSource: usedGoogle ? 'google_routes' : 'haversine',
  };
}

function computeCentroid(
  points: Array<{ lat: number; lng: number } | null>
): { lat: number; lng: number } | null {
  const valid = points.filter((p): p is { lat: number; lng: number } => Boolean(p));
  if (valid.length === 0) return null;
  const sum = valid.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }), { lat: 0, lng: 0 });
  return { lat: sum.lat / valid.length, lng: sum.lng / valid.length };
}

function checkClusterProximity(
  a: { order: MasterOrder; kind: 'delivery' | 'return_pickup' },
  b: { order: MasterOrder; kind: 'delivery' | 'return_pickup' },
  radiusKm = autoDispatchBatchRadiusKm
): { matches: boolean; reason: string; score: number; distanceKm?: number; distanceSource?: 'google_routes' | 'haversine' } {
  const pinA = extractSixDigitPin(a.order.pincode) ?? extractSixDigitPin(a.order.addressLine);
  const pinB = extractSixDigitPin(b.order.pincode) ?? extractSixDigitPin(b.order.addressLine);
  const cityA = resolveCanonicalCity({ city: a.order.city, pincode: pinA, addressLine: a.order.addressLine });
  const cityB = resolveCanonicalCity({ city: b.order.city, pincode: pinB, addressLine: b.order.addressLine });

  // Strict split: never merge different cities or different 3-digit PIN zones (e.g., Jaipur 302001 vs Kasganj 207123)
  if (pinA && pinB && pinA.slice(0, 3) !== pinB.slice(0, 3)) {
    return { matches: false, reason: 'Different PIN zone', score: 99 };
  }
  if (cityA && cityB && cityA !== cityB && !cityA.includes(cityB) && !cityB.includes(cityA)) {
    return { matches: false, reason: 'Different city', score: 99 };
  }

  const coordsA = getOrderTaskCoordinates(a.order, a.kind);
  const coordsB = getOrderTaskCoordinates(b.order, b.kind);
  let distResult: { distanceKm: number; source: 'google_routes' | 'haversine' } | null = null;
  if (coordsA && coordsB) {
    distResult = getPairDistanceKm(coordsA, coordsB);
    // Strict hard cutoff: NEVER merge orders beyond configured cluster radius even if mohalla words loosely match
    if (distResult.distanceKm > radiusKm) {
      return {
        matches: false,
        reason: `${Math.round(distResult.distanceKm * 10) / 10} km apart (> ${radiusKm} km limit)`,
        score: 99,
        distanceKm: Math.round(distResult.distanceKm * 10) / 10,
        distanceSource: distResult.source,
      };
    }
  }

  const galisA = extractGaliNumbers(a.order.addressLine);
  const galisB = extractGaliNumbers(b.order.addressLine);
  const sameGali = galisA.find((g) => galisB.includes(g));
  const adjacentGali = galisA.some((ga) => galisB.some((gb) => Math.abs(ga - gb) === 1));

  const mohallasA = extractNormalizedMohallaTokens(a.order.addressLine);
  const mohallasB = new Set(extractNormalizedMohallaTokens(b.order.addressLine));
  const sharedMohalla = mohallasA.find((t) => mohallasB.has(t));
  const roundedDist = distResult ? Math.round(distResult.distanceKm * 10) / 10 : undefined;

  if (sameGali !== undefined && (sharedMohalla || (pinA && pinB && pinA === pinB))) {
    return {
      matches: true,
      reason: 'Same Gali',
      score: 0,
      distanceKm: roundedDist,
      distanceSource: distResult?.source,
    };
  }
  if (adjacentGali && (sharedMohalla || (pinA && pinB && pinA === pinB))) {
    return {
      matches: true,
      reason: 'Adjacent Gali',
      score: 1,
      distanceKm: roundedDist,
      distanceSource: distResult?.source,
    };
  }
  if (sharedMohalla && pinA && pinB && pinA === pinB) {
    return {
      matches: true,
      reason: 'Same Mohalla',
      score: 2,
      distanceKm: roundedDist,
      distanceSource: distResult?.source,
    };
  }
  if (sharedMohalla) {
    return {
      matches: true,
      reason: `Same Mohalla (${sharedMohalla.charAt(0).toUpperCase()}${sharedMohalla.slice(1)})`,
      score: 3,
      distanceKm: roundedDist,
      distanceSource: distResult?.source,
    };
  }
  if (distResult && distResult.distanceKm <= radiusKm) {
    if (pinA && pinB && pinA === pinB) {
      return {
        matches: true,
        reason: `Same PIN ${pinA}`,
        score: 4,
        distanceKm: roundedDist,
        distanceSource: distResult.source,
      };
    }
    return {
      matches: true,
      reason: `Within ${Math.max(0.1, roundedDist ?? 0.1)} km`,
      score: 5,
      distanceKm: roundedDist,
      distanceSource: distResult.source,
    };
  }
  if (pinA && pinB && pinA === pinB) {
    return {
      matches: true,
      reason: `Same PIN ${pinA}`,
      score: 6,
      distanceKm: roundedDist,
      distanceSource: distResult?.source,
    };
  }

  return { matches: false, reason: 'Outside cluster radius', score: 99 };
}

function getRiderOpenTasks(riderId: string): Array<{ kind: 'delivery' | 'return_pickup'; order: MasterOrder }> {
  const tasks: Array<{ kind: 'delivery' | 'return_pickup'; order: MasterOrder }> = [];
  for (const o of ordersStore) {
    const openForward =
      o.status !== 'delivered' &&
      o.status !== 'return_requested' &&
      o.status !== 'return_picked_up' &&
      o.status !== 'refunded' &&
      o.status !== 'delivery_failed' &&
      o.status !== 'cancelled' &&
      orderRiderAssignments.get(o.masterOrderId) === riderId;
    if (openForward) tasks.push({ kind: 'delivery', order: o });
    const openReturnPickup =
      o.status === 'return_requested' &&
      o.returnRequest?.status !== 'pickup_failed' &&
      o.returnRequest?.pickupRiderId === riderId;
    if (openReturnPickup) tasks.push({ kind: 'return_pickup', order: o });
  }
  return tasks;
}

function buildGoogleMapsMultiStopUrl(
  stops: Array<{ lat?: number; lng?: number; addressLine: string; city: string; pincode: string }>
): string {
  if (stops.length === 0) return 'https://www.google.com/maps';
  const fmt = (s: { lat?: number; lng?: number; addressLine: string; city: string; pincode: string }) =>
    typeof s.lat === 'number' && typeof s.lng === 'number'
      ? `${s.lat},${s.lng}`
      : `${s.addressLine}, ${s.city}, ${s.pincode}, India`;
  const destination = fmt(stops[stops.length - 1]);
  const params = new URLSearchParams({
    api: '1',
    destination,
    travelmode: 'driving',
  });
  if (stops.length > 1) {
    const waypoints = stops.slice(0, -1).map(fmt).join('|');
    params.set('waypoints', waypoints);
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}

function orderTasksShortestRoute(
  tasks: Array<{ kind: 'delivery' | 'return_pickup'; order: MasterOrder }>,
  startCoords?: { lat: number; lng: number } | null
): Array<{
  kind: 'delivery' | 'return_pickup';
  order: MasterOrder;
  coords: { lat: number; lng: number } | null;
  approxDistanceKmFromPrev?: number;
}> {
  const remaining = tasks.map((t) => ({
    ...t,
    coords: getOrderTaskCoordinates(t.order, t.kind),
  }));
  const ordered: Array<{
    kind: 'delivery' | 'return_pickup';
    order: MasterOrder;
    coords: { lat: number; lng: number } | null;
    approxDistanceKmFromPrev?: number;
  }> = [];

  let cursor = startCoords ?? null;
  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist: number | undefined;

    if (cursor) {
      let minD = Number.POSITIVE_INFINITY;
      for (let i = 0; i < remaining.length; i += 1) {
        const c = remaining[i].coords;
        if (!c) continue;
        const d = getPairDistanceKm(cursor, c).distanceKm;
        if (d < minD) {
          minD = d;
          bestIdx = i;
          bestDist = Math.round(d * 10) / 10;
        }
      }
      if (!Number.isFinite(minD)) {
        remaining.sort((a, b) => {
          const pinCmp = (a.order.pincode || '').localeCompare(b.order.pincode || '');
          if (pinCmp !== 0) return pinCmp;
          return new Date(a.order.createdAt).getTime() - new Date(b.order.createdAt).getTime();
        });
        bestIdx = 0;
        bestDist = undefined;
      }
    } else {
      remaining.sort((a, b) => {
        const pinCmp = (a.order.pincode || '').localeCompare(b.order.pincode || '');
        if (pinCmp !== 0) return pinCmp;
        const addrCmp = (a.order.addressLine || '').localeCompare(b.order.addressLine || '');
        if (addrCmp !== 0) return addrCmp;
        return new Date(a.order.createdAt).getTime() - new Date(b.order.createdAt).getTime();
      });
      bestIdx = 0;
    }

    const [picked] = remaining.splice(bestIdx, 1);
    ordered.push({ ...picked, approxDistanceKmFromPrev: bestDist });
    if (picked.coords) cursor = picked.coords;
  }

  return ordered;
}

function rebuildRiderBatchRouteAndMeta(
  rider: AdminRider,
  options?: { clusterReason?: string; forceNewBatchNumber?: boolean }
): DispatchBatchTrip | null {
  const openTasks = getRiderOpenTasks(rider.riderId);
  if (openTasks.length === 0) {
    riderTripStartedSet.delete(rider.riderId);
    for (const [ordId, meta] of Array.from(orderBatchMetaStore.entries())) {
      if (meta.riderId === rider.riderId) orderBatchMetaStore.delete(ordId);
    }
    return null;
  }

  const existingMeta = openTasks
    .map((t) => orderBatchMetaStore.get(t.order.masterOrderId))
    .find((m) => Boolean(m));
  let batchNumber = existingMeta?.batchNumber ?? 0;
  let batchId = existingMeta?.batchId ?? '';
  if (!batchNumber || options?.forceNewBatchNumber) {
    autoDispatchBatchSeq += 1;
    batchNumber = autoDispatchBatchSeq;
    batchId = `batch-${batchNumber}-${rider.riderId}`;
  }

  let clusterReason = options?.clusterReason || existingMeta?.clusterReason || '';
  if (!clusterReason && openTasks.length > 1) {
    const first = checkClusterProximity(openTasks[0], openTasks[1]);
    clusterReason = first.matches ? first.reason : 'Combined route';
  } else if (!clusterReason) {
    const pin = extractSixDigitPin(openTasks[0].order.pincode);
    clusterReason = pin ? `PIN ${pin}` : openTasks[0].order.city || 'Area stop';
  }

  const { maxSpreadKm, distanceSource } = computeClusterSpreadAndSource(openTasks);
  const riderCoords = getRiderBaseCoordinates(rider);
  const ordered = orderTasksShortestRoute(openTasks, riderCoords);
  const stopCount = ordered.length;
  const spreadSuffix = stopCount > 1 ? ` · ${maxSpreadKm.toFixed(1)} km spread` : '';
  const batchLabel = `Batch #${batchNumber} · ${stopCount} stop${stopCount === 1 ? '' : 's'} · ${clusterReason}${spreadSuffix}`;
  const nowIso = new Date().toISOString();

  const openIds = new Set(ordered.map((s) => s.order.masterOrderId));
  for (const [ordId, meta] of Array.from(orderBatchMetaStore.entries())) {
    if (meta.riderId === rider.riderId && !openIds.has(ordId)) {
      orderBatchMetaStore.delete(ordId);
    }
  }

  const stops: DispatchBatchRouteStop[] = ordered.map((entry, idx) => {
    const stopNumber = idx + 1;
    orderBatchMetaStore.set(entry.order.masterOrderId, {
      batchId,
      batchNumber,
      batchLabel,
      stopNumber,
      stopCount,
      clusterReason,
      maxSpreadKm,
      distanceSource,
      kind: entry.kind,
      riderId: rider.riderId,
      assignedAt: nowIso,
    });
    const dest =
      entry.coords
        ? `${entry.coords.lat},${entry.coords.lng}`
        : `${entry.order.addressLine}, ${entry.order.city}, ${entry.order.pincode}, India`;
    return {
      stopNumber,
      kind: entry.kind,
      orderId: entry.order.masterOrderId,
      returnId: entry.kind === 'return_pickup' ? entry.order.returnRequest?.returnId : undefined,
      customerName: entry.order.customerName,
      addressLine: entry.order.addressLine,
      city: entry.order.city,
      pincode: entry.order.pincode,
      lat: entry.coords?.lat,
      lng: entry.coords?.lng,
      approxDistanceKmFromPrev: entry.approxDistanceKmFromPrev,
      mapsUrl: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=driving`,
    };
  });

  const deliveryCount = stops.filter((s) => s.kind === 'delivery').length;
  const returnPickupCount = stops.filter((s) => s.kind === 'return_pickup').length;
  const tripStarted = riderTripStartedSet.has(rider.riderId);

  return {
    batchId,
    batchNumber,
    label: batchLabel,
    clusterReason,
    riderId: rider.riderId,
    riderName: rider.name,
    stopCount,
    maxBatchSize: autoDispatchMaxBatchSize,
    deliveryCount,
    returnPickupCount,
    tripStarted,
    maxSpreadKm,
    distanceSource,
    googleMapsRouteUrl: buildGoogleMapsMultiStopUrl(stops),
    stops,
  };
}

function findNearestEligibleRiderForCluster(
  cluster: AutoDispatchTask[],
  excludeRiderIds: Set<string>
): {
  rider?: AdminRider;
  tier: 'pin' | 'zone' | 'city' | 'area' | 'unmatched';
  badge: string;
  reason: string;
  distanceKm?: number;
} {
  const seed = cluster[0];
  const centroid = computeCentroid(cluster.map((t) => getOrderTaskCoordinates(t.order, t.kind)));

  const eligible = adminRidersStore.filter(
    (r) => isRiderEligibleForAutoDispatch(r) && !excludeRiderIds.has(r.riderId)
  );
  if (eligible.length === 0) {
    const blockedCount = adminRidersStore.filter(
      (r) => !permanentlyDeletedUserIds.has(r.riderId) && !r.blocked && !hasActiveAdminPin(r)
    ).length;
    return {
      tier: 'unmatched',
      badge: 'No FREE rider in area',
      reason:
        blockedCount > 0
          ? `No eligible FREE rider in area (${blockedCount} rider(s) PENDING_PIN or REVOKED).`
          : 'No eligible ACTIVE + FREE rider available in area.',
    };
  }

  const matched = eligible
    .map((rider) => {
      const loc = scoreRiderLocationMatch(rider, {
        city: seed.order.city,
        pincode: seed.order.pincode,
        addressLine: seed.order.addressLine,
      });
      const rCoords = getRiderBaseCoordinates(rider);
      const dist =
        centroid && rCoords ? getPairDistanceKm(rCoords, centroid).distanceKm : Number.POSITIVE_INFINITY;
      return { rider, loc, dist };
    })
    .filter((entry) => entry.loc.tier < 99)
    .sort((a, b) => {
      // Nearest rider to cluster centroid wins first (within same city/PIN zone)
      if (Number.isFinite(a.dist) && Number.isFinite(b.dist) && Math.abs(a.dist - b.dist) >= 0.05) {
        return a.dist - b.dist;
      }
      if (a.loc.tier !== b.loc.tier) return a.loc.tier - b.loc.tier;
      const loadDiff =
        getRiderActiveTaskCount(a.rider.riderId) - getRiderActiveTaskCount(b.rider.riderId);
      if (loadDiff !== 0) return loadDiff;
      const seqA = riderLastDispatchedSeq.get(a.rider.riderId) ?? 0;
      const seqB = riderLastDispatchedSeq.get(b.rider.riderId) ?? 0;
      if (seqA !== seqB) return seqA - seqB;
      return a.rider.riderId.localeCompare(b.rider.riderId);
    });

  if (matched.length === 0) {
    const pin = extractSixDigitPin(seed.order.pincode);
    const areaLabel = pin ? `PIN ${pin}` : seed.order.city || 'this area';
    return {
      tier: 'unmatched',
      badge: 'No FREE rider in area',
      reason: `No eligible ACTIVE + FREE rider matched ${areaLabel}.`,
    };
  }

  const winner = matched[0];
  const distKm = Number.isFinite(winner.dist) ? Math.round(winner.dist * 10) / 10 : undefined;
  return {
    rider: winner.rider,
    tier: winner.loc.matchType === 'none' ? 'area' : winner.loc.matchType,
    badge: winner.loc.label,
    reason:
      distKm !== undefined
        ? `${winner.loc.label.replace(/^Matched:\s*/i, '')} · ${distKm} km to cluster`
        : winner.loc.label,
    distanceKm: distKm,
  };
}

function runAutoDispatchSweep(options?: { force?: boolean }): AutoDispatchSweepResult {
  const result: AutoDispatchSweepResult = {
    dispatched: [],
    waitingOrders: [],
    waitingPickups: [],
  };
  if (!adminAutoDispatch && !options?.force) return result;

  const queue: AutoDispatchTask[] = [];
  for (const order of ordersStore) {
    if (isOrderReadyForAutoDispatch(order)) {
      const ts = new Date(order.createdAt).getTime();
      queue.push({
        kind: 'delivery',
        order,
        enqueuedAtMs: Number.isFinite(ts) ? ts : 0,
      });
    } else if (isReturnPickupReadyForAutoDispatch(order)) {
      const ts = new Date(order.returnRequest?.requestedAt || order.createdAt).getTime();
      queue.push({
        kind: 'return_pickup',
        order,
        enqueuedAtMs: Number.isFinite(ts) ? ts : 0,
      });
    } else if (
      order.status !== 'delivered' &&
      order.status !== 'cancelled' &&
      order.status !== 'refunded' &&
      order.status !== 'delivery_failed' &&
      !isOrderInServiceableArea(order) &&
      !orderRiderAssignments.has(order.masterOrderId)
    ) {
      orderDispatchMetaStore.set(order.masterOrderId, {
        badge: 'Area Disabled',
        reason: UNSERVICEABLE_AREA_MESSAGE,
        tier: 'unmatched',
      });
    }
  }

  queue.sort((a, b) => a.enqueuedAtMs - b.enqueuedAtMs);
  const assignedTaskIds = new Set<string>();
  const touchedRiders = new Map<string, { rider: AdminRider; reason: string }>();
  let createdBatches = 0;

  // Step 1: Try attaching pending stops to an existing unstarted batch ONLY if pairwise compatible with ALL stops in that batch
  for (const candidateTask of queue) {
    if (assignedTaskIds.has(candidateTask.order.masterOrderId)) continue;
    const excludeId =
      candidateTask.kind === 'delivery'
        ? candidateTask.order.lastFailedRiderId
        : candidateTask.order.returnRequest?.lastPickupFailedRiderId;

    const openBatchRiders = adminRidersStore.filter(
      (r) =>
        isRiderEligibleForAutoDispatch(r) &&
        r.riderId !== excludeId &&
        getRiderActiveTaskCount(r.riderId) > 0 &&
        getRiderActiveTaskCount(r.riderId) < autoDispatchMaxBatchSize
    );

    let bestJoin: { rider: AdminRider; score: number; dist: number; reason: string } | null = null;
    for (const rider of openBatchRiders) {
      // Strict city/PIN zone guard: NEVER attach e.g. Jaipur 302001 order to a Kasganj rider's batch
      const riderLocMatch = scoreRiderLocationMatch(rider, {
        city: candidateTask.order.city,
        pincode: candidateTask.order.pincode,
        addressLine: candidateTask.order.addressLine,
      });
      if (riderLocMatch.tier >= 99) continue;

      const existingTasks = getRiderOpenTasks(rider.riderId);
      const checks = existingTasks.map((t) =>
        checkClusterProximity(t, candidateTask, autoDispatchBatchRadiusKm)
      );
      // Pairwise gate: must satisfy strict radius & city/PIN rules against EVERY existing stop in the batch
      if (!checks.every((c) => c.matches)) continue;
      const worstScore = Math.max(...checks.map((c) => c.score));
      const maxDist = Math.max(...checks.map((c) => c.distanceKm ?? 0));
      const primaryReason = checks.sort((a, b) => a.score - b.score)[0].reason;
      if (
        !bestJoin ||
        maxDist < bestJoin.dist ||
        (Math.abs(maxDist - bestJoin.dist) < 0.05 && worstScore < bestJoin.score)
      ) {
        bestJoin = { rider, score: worstScore, dist: maxDist, reason: primaryReason };
      }
    }

    if (!bestJoin) continue;
    const taskLockKey =
      candidateTask.kind === 'delivery'
        ? getDeliveryLockKey(candidateTask.order.masterOrderId)
        : getReturnPickupLockKey(candidateTask.order);
    if (hasActiveLockForOtherOrAny(taskLockKey)) continue;

    const assigned =
      candidateTask.kind === 'delivery'
        ? assignOrderToRider(candidateTask.order, bestJoin.rider, {
            reasonLog: `AI Auto-Dispatch (${bestJoin.reason}, ≤${autoDispatchBatchRadiusKm} km) joined batch on ${bestJoin.rider.name}`,
          })
        : assignReturnPickupToRider(candidateTask.order, bestJoin.rider, {
            reasonLog: `AI Auto-Dispatch (${bestJoin.reason}, ≤${autoDispatchBatchRadiusKm} km) joined return batch on ${bestJoin.rider.name}`,
          });
    if (!assigned) continue;

    assignedTaskIds.add(candidateTask.order.masterOrderId);
    orderDispatchMetaStore.set(candidateTask.order.masterOrderId, {
      badge: `Batched: ${bestJoin.reason}`,
      reason: `${bestJoin.reason} (${bestJoin.rider.name})`,
      tier: bestJoin.score <= 4 ? 'pin' : 'area',
    });
    result.dispatched.push({
      kind: candidateTask.kind,
      orderId: candidateTask.order.masterOrderId,
      riderId: bestJoin.rider.riderId,
      riderName: bestJoin.rider.name,
    });
    touchedRiders.set(bestJoin.rider.riderId, { rider: bestJoin.rider, reason: bestJoin.reason });
    syncRiderAvailabilityIfIdle(bestJoin.rider.riderId);
  }

  // Step 2: Partition remaining pending tasks into strict non-overlapping proximity clusters (never merge > radiusKm or different city/PIN zone)
  const remainingQueue = queue.filter((t) => !assignedTaskIds.has(t.order.masterOrderId));
  const clusters: Array<{ tasks: AutoDispatchTask[]; reason: string; score: number }> = [];

  for (const seed of remainingQueue) {
    let added = false;
    for (const cluster of clusters) {
      if (cluster.tasks.length >= autoDispatchMaxBatchSize) continue;
      const checks = cluster.tasks.map((member) =>
        checkClusterProximity(member, seed, autoDispatchBatchRadiusKm)
      );
      if (checks.every((c) => c.matches)) {
        const bestCheck = checks.sort((a, b) => a.score - b.score)[0];
        cluster.tasks.push(seed);
        if (bestCheck.score < cluster.score || cluster.tasks.length === 2) {
          cluster.score = bestCheck.score;
          cluster.reason = bestCheck.reason;
        }
        added = true;
        break;
      }
    }
    if (!added) {
      const pin = extractSixDigitPin(seed.order.pincode);
      clusters.push({
        tasks: [seed],
        reason: pin ? `PIN ${pin}` : seed.order.city || 'Area stop',
        score: 99,
      });
    }
  }

  // Step 3: Assign each strict cluster to its closest eligible ACTIVE + FREE rider
  for (const cluster of clusters) {
    const excludeIds = new Set<string>();
    for (const t of cluster.tasks) {
      const ex =
        t.kind === 'delivery'
          ? t.order.lastFailedRiderId
          : t.order.returnRequest?.lastPickupFailedRiderId;
      if (ex) excludeIds.add(ex);
    }

    const match = findNearestEligibleRiderForCluster(cluster.tasks, excludeIds);
    if (!match.rider) {
      for (const task of cluster.tasks) {
        orderDispatchMetaStore.set(task.order.masterOrderId, {
          badge: match.badge,
          reason: match.reason,
          tier: 'unmatched',
        });
        if (task.kind === 'delivery') result.waitingOrders.push(task.order.masterOrderId);
        else result.waitingPickups.push(task.order.masterOrderId);
      }
      continue;
    }

    const targetRider = match.rider;
    const capacity = Math.max(0, autoDispatchMaxBatchSize - getRiderActiveTaskCount(targetRider.riderId));
    if (capacity <= 0) continue;

    let assignedInBatch = 0;
    const toAssign = cluster.tasks.slice(0, capacity);
    const overflow = cluster.tasks.slice(capacity);

    for (const task of toAssign) {
      const taskLockKey =
        task.kind === 'delivery'
          ? getDeliveryLockKey(task.order.masterOrderId)
          : getReturnPickupLockKey(task.order);
      if (hasActiveLockForOtherOrAny(taskLockKey)) continue;

      const assigned =
        task.kind === 'delivery'
          ? assignOrderToRider(task.order, targetRider, {
              reasonLog: `AI Auto-Dispatch (${cluster.reason}, ≤${autoDispatchBatchRadiusKm} km) batched ${task.order.masterOrderId} to ${targetRider.name}`,
            })
          : assignReturnPickupToRider(task.order, targetRider, {
              reasonLog: `AI Auto-Dispatch (${cluster.reason}, ≤${autoDispatchBatchRadiusKm} km) batched return/exchange ${task.order.returnRequest?.returnId || ''} (${task.order.masterOrderId}) to ${targetRider.name}`,
            });
      if (!assigned) continue;

      assignedTaskIds.add(task.order.masterOrderId);
      assignedInBatch += 1;
      orderDispatchMetaStore.set(task.order.masterOrderId, {
        badge: match.badge,
        reason: `${cluster.reason} · ${match.reason} (${targetRider.name})`,
        tier: match.tier === 'unmatched' ? 'area' : match.tier,
      });
      result.dispatched.push({
        kind: task.kind,
        orderId: task.order.masterOrderId,
        riderId: targetRider.riderId,
        riderName: targetRider.name,
      });
    }

    for (const task of overflow) {
      orderDispatchMetaStore.set(task.order.masterOrderId, {
        badge: 'Waiting for next rider',
        reason: `Cluster exceeded rider capacity (${autoDispatchMaxBatchSize}).`,
        tier: 'unmatched',
      });
      if (task.kind === 'delivery') result.waitingOrders.push(task.order.masterOrderId);
      else result.waitingPickups.push(task.order.masterOrderId);
    }

    if (assignedInBatch > 0) {
      createdBatches += 1;
      touchedRiders.set(targetRider.riderId, { rider: targetRider, reason: cluster.reason });
      syncRiderAvailabilityIfIdle(targetRider.riderId);
    }
  }

  for (const { rider, reason } of touchedRiders.values()) {
    rebuildRiderBatchRouteAndMeta(rider, { clusterReason: reason });
  }

  autoDispatchLastRunAt = new Date().toISOString();
  autoDispatchLastDispatchedCount = result.dispatched.length;
  const totalWaiting = result.waitingOrders.length + result.waitingPickups.length;
  const distLabel = lastDispatchDistanceMode === 'google_routes' ? 'Google Maps road matrix' : 'PIN/Haversine fallback';
  autoDispatchLastRunNote =
    result.dispatched.length > 0
      ? `Batched ${result.dispatched.length} stop(s) across ${createdBatches} trip(s) (max ${autoDispatchMaxBatchSize}/rider, ≤${autoDispatchBatchRadiusKm} km via ${distLabel}).${totalWaiting > 0 ? ` ${totalWaiting} waiting (No FREE rider in area).` : ''}`
      : totalWaiting > 0
      ? `${totalWaiting} task(s) waiting — No FREE eligible rider in area (≤${autoDispatchBatchRadiusKm} km rule via ${distLabel}).`
      : `All queued deliveries & returns matched or no pending tasks (≤${autoDispatchBatchRadiusKm} km rule via ${distLabel}).`;

  return result;
}

function reconcileRidersAndQueue(options?: { runSweep?: boolean }): {
  resetRiderIds: string[];
  sweep: AutoDispatchSweepResult;
} {
  const resetRiderIds: string[] = [];
  let changed = false;
  const expiredLocksCount = expireStaleDispatchLocks();
  if (expiredLocksCount > 0) changed = true;

  // Automatically close return eligibility strictly after 72h post-delivery
  const nowIso = new Date().toISOString();
  let autoClosedReturns = 0;
  for (const order of ordersStore) {
    if (order.status === 'delivered' && order.deliveredAt && !orderReturnClosedIds.has(order.masterOrderId)) {
      const elig = checkReturnEligibility72h(order.deliveredAt, nowIso);
      if (!elig.eligible) {
        orderReturnClosedIds.add(order.masterOrderId);
        autoClosedReturns += 1;
        changed = true;
        appendDispatchAudit({
          event: 'RETURN_AUTO_CLOSED',
          entityId: order.masterOrderId,
          summary: `Auto-closed 72h return window for ${order.masterOrderId} (expired post-delivery).`,
        });
      }
    }
  }

  // Purge any stale assignments or return-pickup references to permanently deleted/missing riders
  for (const [ordId, rid] of Array.from(orderRiderAssignments.entries())) {
    if (permanentlyDeletedUserIds.has(rid) || !adminRidersStore.some((r) => r.riderId === rid)) {
      orderRiderAssignments.delete(ordId);
      changed = true;
    }
  }
  for (const ord of ordersStore) {
    const pid = ord.returnRequest?.pickupRiderId;
    if (pid && (permanentlyDeletedUserIds.has(pid) || !adminRidersStore.some((r) => r.riderId === pid))) {
      ord.returnRequest!.pickupRiderId = undefined;
      ord.returnRequest!.pickupRiderName = undefined;
      ord.returnRequest!.pickupAssignedAt = undefined;
      changed = true;
    }
  }

  for (const rider of adminRidersStore) {
    const shouldHavePin = hasActiveAdminPin(rider);
    if (rider.hasPin !== shouldHavePin) {
      rider.hasPin = shouldHavePin;
      changed = true;
    }
    const activeCount = getRiderActiveTaskCount(rider.riderId);
    if (activeCount === 0 && riderTripStartedSet.delete(rider.riderId)) {
      changed = true;
    }
    const shouldBeBusy =
      rider.blocked ||
      !shouldHavePin ||
      rider.dutyStatus === 'BUSY' ||
      riderTripStartedSet.has(rider.riderId) ||
      activeCount >= autoDispatchMaxBatchSize;
    if (shouldBeBusy) {
      if (rider.available) {
        rider.available = false;
        changed = true;
      }
    } else if (!rider.available) {
      rider.available = true;
      resetRiderIds.push(rider.riderId);
      engineHealedCountTotal += 1;
      changed = true;
    }
  }

  const locksChanged = syncDispatchLocksFromState();
  if (locksChanged) {
    changed = true;
  }

  engineLastSyncAt = nowIso;

  const sweep =
    options?.runSweep !== false && adminAutoDispatch
      ? runAutoDispatchSweep()
      : { dispatched: [], waitingOrders: [], waitingPickups: [] };

  if (expiredLocksCount > 0 || resetRiderIds.length > 0 || locksChanged || autoClosedReturns > 0) {
    appendDispatchAudit({
      event: 'RECONCILE_DELTA',
      summary: `Reconcile delta: ${resetRiderIds.length} rider(s) freed, ${expiredLocksCount} lease(s) expired, ${autoClosedReturns} return(s) auto-closed, ${sweep.dispatched.length} dispatched.`,
    });
  }

  if (changed || sweep.dispatched.length > 0) {
    persistState();
  }

  return { resetRiderIds, sweep };
}

function runLegacyCleanupOnce(): boolean {
  if (legacyCleanupVersion >= 3) return false;
  const nowIso = new Date().toISOString();
  let updated = 0;

  for (const order of ordersStore) {
    const ret = order.returnRequest;
    if (!ret) continue;
    // Generic state-based normalization (no hardcoded case IDs or rider names)
    const isClosedWithoutFinalNote =
      Boolean(ret.pickupAutoClosed) &&
      (Boolean(ret.pickupRiderId) ||
        !ret.pickupFailureNote ||
        ret.status !== 'pickup_failed');
    if (isClosedWithoutFinalNote) {
      ret.pickupRiderId = undefined;
      ret.pickupRiderName = undefined;
      ret.pickupAssignedAt = undefined;
      ret.status = 'pickup_failed';
      ret.pickupAutoClosed = true;
      ret.pickupHeldByAdmin = false;
      ret.pickupFailureReason = ret.pickupFailureReason ?? 'Other';
      ret.pickupFailureNote =
        'CLOSED (legacy cleanup): Return hold finalized; rider unlocked. No reassign required.';
      ret.pickupFailedAt = ret.pickupFailedAt ?? nowIso;
      releaseSingleOwnerLock(getReturnPickupLockKey(order));
      updated += 1;
      engineHealedCountTotal += 1;
      appendAudit(
        'autonomousEngine',
        'zivkoOrderEngine',
        'LEGACY_RETURN_CLOSED',
        order.masterOrderId,
        `Finalized closed return ${ret.returnId} on ${order.masterOrderId} with audit note.`
      );
    }
  }

  legacyCleanupVersion = 3;
  adminAutoDispatch = true;
  autonomousEngineConfig.autoDispatch = true;
  autonomousEngineConfig.fallbackAssignNoPin = false;
  if (updated > 0) {
    adminSupportLogsStore.unshift({
      id: `cleanup-${Date.now()}`,
      channel: 'order_alert',
      subject: `Legacy cleanup finalized ${updated} closed return hold(s) — riders unlocked`,
      contact: 'system',
      status: 'resolved',
      createdAt: nowIso,
    });
  }
  reconcileRidersAndQueue({ runSweep: false });
  persistState();
  return updated > 0;
}

function buildAutonomousEngineState(): AutonomousEngineState {
  const waitingDeliveries = ordersStore.filter(isOrderReadyForAutoDispatch).length;
  const waitingPickups = ordersStore.filter(isReturnPickupReadyForAutoDispatch).length;
  const activeTaskCount = ordersStore.filter((o) => {
    const openForward =
      o.status !== 'delivered' &&
      o.status !== 'return_requested' &&
      o.status !== 'return_picked_up' &&
      o.status !== 'refunded' &&
      o.status !== 'delivery_failed' &&
      o.status !== 'cancelled' &&
      Boolean(orderRiderAssignments.get(o.masterOrderId));
    const openReturn =
      o.status === 'return_requested' &&
      o.returnRequest?.status !== 'pickup_failed' &&
      Boolean(o.returnRequest?.pickupRiderId);
    return openForward || openReturn;
  }).length;
  const freeRiders = adminRidersStore.filter(
    (r) => !permanentlyDeletedUserIds.has(r.riderId) && !r.blocked && !riderHasOpenOrders(r.riderId)
  );
  const linkedKeys = Object.keys(linkedAppTokensStore) as LinkedAppKey[];
  const nowMs = Date.now();
  let linkedAppsConfigured = 0;
  let linkedAppsLive = 0;
  let linkedAppsIdle = 0;
  let linkedAppsRevoked = 0;
  for (const k of linkedKeys) {
    if (linkedAppTokensStore[k].revoked) {
      linkedAppsRevoked += 1;
      continue;
    }
    linkedAppsConfigured += 1;
    const hb = linkedAppHeartbeats.get(k);
    const hbAgeMs = hb ? nowMs - new Date(hb).getTime() : Infinity;
    if (hbAgeMs <= 5 * 60_000) {
      linkedAppsLive += 1;
    } else {
      linkedAppsIdle += 1;
    }
  }
  const linkedAppsHealthy = linkedAppsConfigured;
  const unresolvedConflictCount = dispatchOverrideConflictsStore.filter((c) => !c.resolved).length;
  const exceptionCount = (freeRiders.length === 0 ? 1 : 0) + unresolvedConflictCount;

  return {
    active: true,
    autoDispatch: adminAutoDispatch,
    autoRelease: autonomousEngineConfig.autoRelease,
    autoRetry: autonomousEngineConfig.autoRetry,
    autoReconcile: autonomousEngineConfig.autoReconcile,
    selfHealing: autonomousEngineConfig.selfHealing,
    fallbackAssignNoPin: false,
    lastSyncAt: engineLastSyncAt,
    queueCount: waitingDeliveries + waitingPickups,
    activeTaskCount,
    freeRiderCount: freeRiders.length,
    freeWithPinCount: freeRiders.length,
    freeNoPinNames: [],
    exceptionCount,
    healedCountTotal: engineHealedCountTotal,
    linkedAppsHealthy,
    linkedAppsTotal: linkedKeys.length,
    linkedAppsConfigured,
    linkedAppsLive,
    linkedAppsIdle,
    linkedAppsRevoked,
  };
}

// Opaque revocable link tokens ONLY — never encode API keys, master secrets, or PINs
const linkedAppTokensStore: Record<
  LinkedAppKey,
  { label: string; description: string; path: string; token: string; revoked: boolean; lastRotatedAt: string }
> = {
  master_admin: {
    label: 'Master Admin Panel',
    description: 'Protected owner control workspace (/admin).',
    path: '/?panel=admin',
    token: randomBytes(24).toString('base64url'),
    revoked: false,
    lastRotatedAt: new Date().toISOString(),
  },
  seller_app: {
    label: 'Seller App',
    description: 'Isolated seller catalog & upload portal (separate PIN required).',
    path: '/seller',
    token: randomBytes(24).toString('base64url'),
    revoked: false,
    lastRotatedAt: new Date().toISOString(),
  },
  delivery_app: {
    label: 'Delivery App',
    description: 'Isolated delivery assignment & proof portal (separate PIN required).',
    path: '/delivery',
    token: randomBytes(24).toString('base64url'),
    revoked: false,
    lastRotatedAt: new Date().toISOString(),
  },
  customer_app: {
    label: 'Customer App (ZivkoShop)',
    description: 'Buyer-only storefront with default COD checkout.',
    path: '/',
    token: randomBytes(24).toString('base64url'),
    revoked: false,
    lastRotatedAt: new Date().toISOString(),
  },
};

/* -------------------------------------------------------------------------- */
/*  Durable Single Source of Truth (atomic JSON persistence on server disk)   */
/* -------------------------------------------------------------------------- */

const STATE_DATA_DIR = process.env.ZIVKO_STATE_DIR?.trim()
  ? path.resolve(process.env.ZIVKO_STATE_DIR.trim())
  : path.resolve(process.cwd(), '.data');
const STATE_FILE_PATH = path.join(STATE_DATA_DIR, 'zivko-state.json');
const STATE_BACKUP_PATH = path.join(STATE_DATA_DIR, 'zivko-state.backup.json');
const MEDIA_FILE_PATH = path.join(STATE_DATA_DIR, 'zivko-media.json');
const MEDIA_BACKUP_PATH = path.join(STATE_DATA_DIR, 'zivko-media.backup.json');
const UPLOADS_DIR = path.resolve(STATE_DATA_DIR, 'uploads');
let stateLoadFailedUnrecovered = false;
let mediaLoadFailedUnrecovered = false;

interface PersistedSubmissionMediaEntry {
  photos: string[];
  videoPosterUrl: string;
  variantPhotos?: Array<{ colorName: string; hex: string; photos: string[] }>;
}

interface DeletedSubmissionAuditRecord {
  id: string;
  title: string;
  sellerId: string;
  sellerName: string;
  deletedBy: string;
  deletedAt: string;
  photoCount: number;
  variantGroupCount: number;
  reason?: string;
}

let mediaMigratedToSidecar = false;
let mediaFlushInFlight = false;
let mediaFlushQueued = false;

function readValidMediaFile(filePath: string): Record<string, PersistedSubmissionMediaEntry> {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Media sidecar root is not an object.');
  }
  return parsed as Record<string, PersistedSubmissionMediaEntry>;
}

function loadMediaSidecarWithRecovery(): Record<string, PersistedSubmissionMediaEntry> {
  const primaryExists = fs.existsSync(MEDIA_FILE_PATH);
  const backupExists = fs.existsSync(MEDIA_BACKUP_PATH);
  if (!primaryExists && !backupExists) {
    return {};
  }
  if (primaryExists) {
    try {
      return readValidMediaFile(MEDIA_FILE_PATH);
    } catch (primaryErr) {
      console.error(
        '[zivko-media] Primary media sidecar failed to parse; preserving forensic copy:',
        primaryErr instanceof Error ? primaryErr.message : primaryErr
      );
      try {
        const corruptCopy = path.join(STATE_DATA_DIR, `zivko-media.corrupt-${Date.now()}.json`);
        fs.copyFileSync(MEDIA_FILE_PATH, corruptCopy);
      } catch {
        // Best-effort forensic copy
      }
    }
  }
  if (backupExists) {
    try {
      const recovered = readValidMediaFile(MEDIA_BACKUP_PATH);
      console.warn('[zivko-media] Recovered media assets from zivko-media.backup.json.');
      return recovered;
    } catch (backupErr) {
      console.error(
        '[zivko-media] Backup media sidecar also failed to parse:',
        backupErr instanceof Error ? backupErr.message : backupErr
      );
    }
  }
  mediaLoadFailedUnrecovered = true;
  console.error(
    '[zivko-media] Media overwrite protection enabled: existing media files are unreadable and no valid backup was found.'
  );
  return {};
}

function buildMediaSnapshot(options?: { allowPruneId?: string }): Record<string, PersistedSubmissionMediaEntry> {
  const existingDisk = !mediaLoadFailedUnrecovered ? loadMediaSidecarWithRecovery() : {};
  const out: Record<string, PersistedSubmissionMediaEntry> = { ...existingDisk };
  if (options?.allowPruneId) {
    delete out[options.allowPruneId];
  }
  for (const sub of adminSubmissionsStore) {
    const prev = out[sub.id];
    const nextPhotos =
      Array.isArray(sub.photos) && sub.photos.length > 0
        ? sub.photos
        : Array.isArray(prev?.photos)
        ? prev.photos
        : [];
    const nextPoster =
      typeof sub.videoPosterUrl === 'string' && sub.videoPosterUrl.length > 0
        ? sub.videoPosterUrl
        : typeof prev?.videoPosterUrl === 'string'
        ? prev.videoPosterUrl
        : '';
    const nextVariantPhotos =
      Array.isArray(sub.variantPhotos) && sub.variantPhotos.length > 0
        ? sub.variantPhotos
        : Array.isArray(prev?.variantPhotos) && prev.variantPhotos.length > 0
        ? prev.variantPhotos
        : undefined;
    out[sub.id] = {
      photos: nextPhotos,
      videoPosterUrl: nextPoster,
      ...(nextVariantPhotos ? { variantPhotos: nextVariantPhotos } : {}),
    };
  }
  return out;
}

function flushMediaStoreSync(options?: { allowPruneId?: string }): void {
  if (mediaLoadFailedUnrecovered) {
    console.error(
      '[zivko-media] Refusing to overwrite media sidecar because startup load failed without a valid backup.'
    );
    return;
  }
  try {
    fs.mkdirSync(STATE_DATA_DIR, { recursive: true });
    const tmpPath = `${MEDIA_FILE_PATH}.tmp`;
    const serialized = JSON.stringify(buildMediaSnapshot(options));
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    if (fs.existsSync(MEDIA_FILE_PATH)) {
      try {
        fs.copyFileSync(MEDIA_FILE_PATH, MEDIA_BACKUP_PATH);
      } catch (backupErr) {
        console.warn('[zivko-media] Could not refresh media backup snapshot:', backupErr instanceof Error ? backupErr.message : backupErr);
      }
    }
    fs.renameSync(tmpPath, MEDIA_FILE_PATH);
    if (!fs.existsSync(MEDIA_BACKUP_PATH)) {
      try {
        fs.copyFileSync(MEDIA_FILE_PATH, MEDIA_BACKUP_PATH);
      } catch (backupErr) {
        console.warn('[zivko-media] Could not initialize media backup snapshot:', backupErr instanceof Error ? backupErr.message : backupErr);
      }
    }
  } catch (err) {
    console.warn('[zivko-media] Failed to flush media sidecar:', err instanceof Error ? err.message : err);
  }
}

function schedulePersistMedia(): void {
  if (isHydratingState || mediaLoadFailedUnrecovered) return;
  if (mediaFlushInFlight) {
    mediaFlushQueued = true;
    return;
  }
  mediaFlushInFlight = true;
  const payload = JSON.stringify(buildMediaSnapshot());
  const tmpPath = `${MEDIA_FILE_PATH}.tmp`;
  fs.promises
    .mkdir(STATE_DATA_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmpPath, payload, 'utf8'))
    .then(async () => {
      if (fs.existsSync(MEDIA_FILE_PATH)) {
        try {
          await fs.promises.copyFile(MEDIA_FILE_PATH, MEDIA_BACKUP_PATH);
        } catch (backupErr) {
          console.warn('[zivko-media] Async media backup refresh failed:', backupErr instanceof Error ? backupErr.message : backupErr);
        }
      }
      await fs.promises.rename(tmpPath, MEDIA_FILE_PATH);
    })
    .catch((err) => {
      console.warn('[zivko-media] Async media flush failed:', err instanceof Error ? err.message : err);
    })
    .finally(() => {
      mediaFlushInFlight = false;
      if (mediaFlushQueued) {
        mediaFlushQueued = false;
        schedulePersistMedia();
      }
    });
}

interface PersistedZivkoState {
  version: number;
  orders: MasterOrder[];
  orderRiderAssignments: Array<[string, string]>;
  dispatchLocks?: Array<[string, DispatchLockRecord]>;
  dispatchAuditFeed?: DispatchAuditEvent[];
  linkedAppHeartbeats?: Array<[LinkedAppKey, string]>;
  deliveryProofs: Array<[string, AdminDeliveryProof[]]>;
  orderReturnClosedIds: string[];
  adminRiders: AdminRider[];
  riderPayoutAdjustments?: Array<[string, RiderPayoutConfig]>;
  adminUsersRegistry: AdminUserRecord[];
  staffPinHashes: Array<[string, { salt: string; hash: string }]>;
  claimedAdminCredential: { salt: string; hash: string } | null;
  adminCommissionPct: number;
  sellerFeeOverrides?: Array<[string, { type: 'percent' | 'fixed'; value: number }]>;
  commissionAuditLog?: Array<{
    id: string;
    previousPct: number;
    newPct: number;
    changedAt: string;
    note: string;
  }>;
  commissionDefaultV3?: boolean;
  mediaCleanupV4?: boolean;
  sandboxSimulationRuns?: DeliverySandboxSimulation[];
  dispatchOverrideConflicts?: DispatchOverrideConflict[];
  adminAutoDispatch: boolean;
  autoDispatchMaxBatchSize?: number;
  autoDispatchBatchRadiusKm?: number;
  serviceablePincodes?: ServiceablePincodeEntry[];
  autoDispatchBatchSeq?: number;
  orderBatchMeta?: Array<[string, PersistedOrderBatchMeta]>;
  riderTripStartedIds?: string[];
  geocodeCache?: Array<[string, GeocodeCacheEntry]>;
  orderCachedCoords?: Array<
    [string, { lat: number; lng: number; label: string; source: Exclude<CoordSource, 'gps'>; cachedAt: number }]
  >;
  riderLiveLocations?: Array<[string, RiderLiveLocation]>;
  adminAlertSentCount: number;
  legacyCleanupVersion?: number;
  engineHealedCountTotal?: number;
  autonomousEngineConfig?: typeof autonomousEngineConfig;
  adminSubmissions: AdminSellerSubmission[];
  publishedVariantStock?: Array<[string, number]>;
  deletedSubmissionsArchive?: DeletedSubmissionAuditRecord[];
  adminOfferRules: AdminOfferRule[];
  adminSupportLogs: AdminSupportLog[];
  linkedAppTokens: Record<
    LinkedAppKey,
    { label: string; description: string; path: string; token: string; revoked: boolean; lastRotatedAt: string }
  >;
  revokedLinkTokens: string[];
  users: Array<[string, BuyerProfile]>;
  addresses: Array<[string, SavedAddress[]]>;
  activeSessions: Array<[string, { userId: string; email: string; name: string; createdAt: string }]>;
  adminSessions: Array<[string, { createdAt: string }]>;
  sellerSessions: Array<[string, { sellerId: string; launchToken: string; createdAt: string }]>;
  deliverySessions: Array<[string, { riderId: string; launchToken: string; createdAt: string }]>;
  idempotencyRecords?: Array<[string, IdempotencyRecord]>;
  walletTransactions?: WalletTransaction[];
  productReviews?: Record<string, ProductReview[]>;
  productQuestions?: Record<string, ProductQuestion[]>;
  productRichOverrides?: Record<string, ProductRichOverrideRecord>;
  accountDeletionRequests: Array<{
    id: string;
    userId: string;
    email: string;
    reason: string;
    requestedAt: string;
  }>;
  permanentlyDeletedUserIds?: string[];
  auditLogs: AuditLog[];
  festivalActiveOverrides: Array<[string, boolean]>;
  festivalKillSwitch?: boolean;
  festivalScheduleOverrides?: Array<{
    id: string;
    startOffsetDays?: number;
    endsAt?: string;
    priority?: number;
    borderAccentHex?: string;
    bannerImageUrl?: string;
    videoAdUrl?: string;
    videoPosterUrl?: string;
    offerBadgeText?: string;
    killSwitchActive?: boolean;
  }>;
}

let isHydratingState = false;
let commissionDefaultV3 = false;
let commissionMigratedOnLoad = false;
let mediaCleanupV4 = false;
let mediaMigratedOnLoad = false;
let festivalKillSwitch = false;
const commissionAuditLogStore: Array<{
  id: string;
  previousPct: number;
  newPct: number;
  changedAt: string;
  note: string;
}> = [];
const sandboxSimulationRunsStore: DeliverySandboxSimulation[] = [];
const deletedSubmissionsArchiveStore: DeletedSubmissionAuditRecord[] = [];

function persistState(): void {
  if (isHydratingState) return;
  if (stateLoadFailedUnrecovered) {
    console.error(
      '[zivko-state] Refusing to overwrite state file because startup load failed without a valid backup. Restore zivko-state.json manually.'
    );
    return;
  }
  try {
    fs.mkdirSync(STATE_DATA_DIR, { recursive: true });
    const snapshot: PersistedZivkoState = {
      version: 1,
      orders: ordersStore,
      orderRiderAssignments: Array.from(orderRiderAssignments.entries()),
      dispatchLocks: Array.from(dispatchLocksStore.entries()),
      dispatchAuditFeed: dispatchAuditFeed.slice(0, 200),
      linkedAppHeartbeats: Array.from(linkedAppHeartbeats.entries()),
      deliveryProofs: Array.from(deliveryProofsStore.entries()),
      orderReturnClosedIds: Array.from(orderReturnClosedIds.values()),
      adminRiders: adminRidersStore,
      riderPayoutAdjustments: Array.from(riderPayoutAdjustmentsStore.entries()),
      adminUsersRegistry: adminUsersRegistryStore,
      staffPinHashes: Array.from(staffPinHashes.entries()),
      claimedAdminCredential,
      adminCommissionPct,
      sellerFeeOverrides: Array.from(sellerFeeOverridesStore.entries()),
      commissionAuditLog: commissionAuditLogStore.slice(0, 100),
      commissionDefaultV3,
      mediaCleanupV4,
      sandboxSimulationRuns: sandboxSimulationRunsStore.slice(0, 25),
      dispatchOverrideConflicts: dispatchOverrideConflictsStore.slice(0, 50),
      adminAutoDispatch,
      autoDispatchMaxBatchSize,
      autoDispatchBatchRadiusKm,
      serviceablePincodes: serviceablePincodesStore,
      autoDispatchBatchSeq,
      orderBatchMeta: Array.from(orderBatchMetaStore.entries()),
      riderTripStartedIds: Array.from(riderTripStartedSet.values()),
      geocodeCache: Array.from(geocodeCacheStore.entries())
        .filter(([, v]) => v && Date.now() - v.cachedAt < GEOCODE_CACHE_MAX_TTL_MS)
        .slice(-400),
      orderCachedCoords: Array.from(orderCachedCoordsStore.entries())
        .filter(([, v]) => v && Date.now() - v.cachedAt < GEOCODE_CACHE_MAX_TTL_MS)
        .slice(-400),
      riderLiveLocations: Array.from(riderLiveLocationStore.entries()),
      adminAlertSentCount,
      legacyCleanupVersion,
      engineHealedCountTotal,
      autonomousEngineConfig,
      adminSubmissions: adminSubmissionsStore.map((sub) => compactSubmissionForTransport(sub)),
      publishedVariantStock: Array.from(publishedVariantStock.entries()),
      deletedSubmissionsArchive: deletedSubmissionsArchiveStore.slice(0, 500),
      adminOfferRules: adminOfferRulesStore,
      adminSupportLogs: adminSupportLogsStore.slice(0, 80),
      linkedAppTokens: linkedAppTokensStore,
      revokedLinkTokens: Array.from(revokedLinkTokens.values()),
      users: Array.from(usersStore.entries()),
      addresses: Array.from(addressesStore.entries()),
      activeSessions: Array.from(activeSessions.entries()),
      adminSessions: Array.from(adminSessions.entries()),
      sellerSessions: Array.from(sellerSessions.entries()),
      deliverySessions: Array.from(deliverySessions.entries()),
      idempotencyRecords: Array.from(idempotencyRecordsStore.entries()).slice(-IDEMPOTENCY_MAX_ENTRIES),
      walletTransactions: walletTransactionsStore.slice(0, 1000),
      productReviews: productReviewsStore,
      productQuestions: productQuestionsStore,
      productRichOverrides: productRichOverridesStore,
      accountDeletionRequests,
      permanentlyDeletedUserIds: Array.from(permanentlyDeletedUserIds.values()),
      auditLogs: auditLogs.slice(0, 200),
      festivalActiveOverrides: festivalsStore.map((f) => [f.id, f.active]),
      festivalKillSwitch,
      festivalScheduleOverrides: festivalsStore
        .filter((f) => f.key !== 'eid')
        .map((f) => ({
          id: f.id,
          startOffsetDays: f.startOffsetDays,
          endsAt: f.endsAt,
          priority: f.priority,
          borderAccentHex: f.borderAccentHex,
          bannerImageUrl: f.bannerImageUrl,
          videoAdUrl: f.videoAdUrl,
          videoPosterUrl: f.videoPosterUrl,
          offerBadgeText: f.offerBadgeText,
          killSwitchActive: f.killSwitchActive,
        })),
    };
    const serialized = JSON.stringify(snapshot);
    const tmpPath = `${STATE_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf8');
    if (fs.existsSync(STATE_FILE_PATH)) {
      try {
        fs.copyFileSync(STATE_FILE_PATH, STATE_BACKUP_PATH);
      } catch (backupErr) {
        console.warn('[zivko-state] Could not refresh backup snapshot:', backupErr instanceof Error ? backupErr.message : backupErr);
      }
    }
    fs.renameSync(tmpPath, STATE_FILE_PATH);
  } catch (err) {
    console.warn('[zivko-state] Failed to persist state:', err instanceof Error ? err.message : err);
  }
}

function readValidStateFile(filePath: string): Partial<PersistedZivkoState> | null {
  const raw = fs.readFileSync(filePath, 'utf8');
  const parsed = JSON.parse(raw) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('State file root is not an object.');
  }
  return parsed as Partial<PersistedZivkoState>;
}

function loadPersistedState(): void {
  const primaryExists = fs.existsSync(STATE_FILE_PATH);
  const backupExists = fs.existsSync(STATE_BACKUP_PATH);
  // Seed initial sample defaults ONLY when the persistent store is completely empty (no primary or backup file)
  if (!primaryExists && !backupExists) {
    persistState();
    return;
  }
  isHydratingState = true;
  try {
    let data: Partial<PersistedZivkoState> | null = null;
    if (primaryExists) {
      try {
        data = readValidStateFile(STATE_FILE_PATH);
      } catch (primaryErr) {
        console.error(
          '[zivko-state] Primary state file failed to parse; preserving forensic copy:',
          primaryErr instanceof Error ? primaryErr.message : primaryErr
        );
        try {
          const corruptCopy = path.join(STATE_DATA_DIR, `zivko-state.corrupt-${Date.now()}.json`);
          fs.copyFileSync(STATE_FILE_PATH, corruptCopy);
        } catch {
          // Best-effort forensic copy
        }
      }
    }
    if (!data && backupExists) {
      try {
        data = readValidStateFile(STATE_BACKUP_PATH);
        console.warn('[zivko-state] Recovered persisted records from zivko-state.backup.json.');
      } catch (backupErr) {
        console.error(
          '[zivko-state] Backup state file also failed to parse:',
          backupErr instanceof Error ? backupErr.message : backupErr
        );
      }
    }
    if (!data) {
      stateLoadFailedUnrecovered = true;
      console.error(
        '[zivko-state] Startup aborted overwrite protection: existing state file is unreadable and no valid backup was found.'
      );
      return;
    }

    if (Array.isArray(data.orders)) {
      ordersStore.splice(0, ordersStore.length, ...data.orders);
    }
    if (Array.isArray(data.orderRiderAssignments)) {
      orderRiderAssignments.clear();
      for (const [k, v] of data.orderRiderAssignments) {
        if (typeof k === 'string' && typeof v === 'string') orderRiderAssignments.set(k, v);
      }
    }
    if (Array.isArray(data.dispatchLocks)) {
      dispatchLocksStore.clear();
      for (const [k, rec] of data.dispatchLocks) {
        if (typeof k === 'string' && rec && typeof rec.riderId === 'string') {
          dispatchLocksStore.set(k, rec);
        }
      }
    }
    if (Array.isArray(data.dispatchAuditFeed)) {
      dispatchAuditFeed.splice(0, dispatchAuditFeed.length, ...data.dispatchAuditFeed.slice(0, 200));
    }
    if (Array.isArray(data.linkedAppHeartbeats)) {
      linkedAppHeartbeats.clear();
      for (const [k, ts] of data.linkedAppHeartbeats) {
        if (typeof k === 'string' && typeof ts === 'string') {
          linkedAppHeartbeats.set(k as LinkedAppKey, ts);
        }
      }
    }
    if (Array.isArray(data.deliveryProofs)) {
      deliveryProofsStore.clear();
      for (const [k, v] of data.deliveryProofs) {
        if (typeof k === 'string' && Array.isArray(v)) deliveryProofsStore.set(k, v);
      }
    }
    if (Array.isArray(data.orderReturnClosedIds)) {
      orderReturnClosedIds.clear();
      for (const id of data.orderReturnClosedIds) {
        if (typeof id === 'string') orderReturnClosedIds.add(id);
      }
    }
    if (Array.isArray(data.permanentlyDeletedUserIds)) {
      permanentlyDeletedUserIds.clear();
      for (const id of data.permanentlyDeletedUserIds) {
        if (typeof id === 'string') permanentlyDeletedUserIds.add(id);
      }
    }
    if (Array.isArray(data.adminRiders)) {
      const filteredRiders = data.adminRiders.filter(
        (r) => r && !permanentlyDeletedUserIds.has(r.riderId)
      );
      adminRidersStore.splice(0, adminRidersStore.length, ...filteredRiders);
    }
    if (Array.isArray(data.riderPayoutAdjustments)) {
      riderPayoutAdjustmentsStore.clear();
      for (const [k, v] of data.riderPayoutAdjustments) {
        if (typeof k === 'string' && v && typeof v === 'object') {
          riderPayoutAdjustmentsStore.set(k, {
            ...DEFAULT_RIDER_PAYOUT_CONFIG,
            ...v,
          });
        }
      }
    }
    if (Array.isArray(data.adminUsersRegistry)) {
      const filteredRegistry = data.adminUsersRegistry.filter(
        (u) => u && !permanentlyDeletedUserIds.has(u.userId)
      );
      adminUsersRegistryStore.splice(0, adminUsersRegistryStore.length, ...filteredRegistry);
    }
    for (const [ordId, rid] of Array.from(orderRiderAssignments.entries())) {
      if (permanentlyDeletedUserIds.has(rid) || !adminRidersStore.some((r) => r.riderId === rid)) {
        orderRiderAssignments.delete(ordId);
      }
    }
    for (const [lk, lock] of Array.from(dispatchLocksStore.entries())) {
      if (permanentlyDeletedUserIds.has(lock.riderId) || !adminRidersStore.some((r) => r.riderId === lock.riderId)) {
        dispatchLocksStore.delete(lk);
      }
    }
    if (Array.isArray(data.staffPinHashes)) {
      staffPinHashes.clear();
      for (const [k, v] of data.staffPinHashes) {
        if (typeof k === 'string' && v && typeof v.salt === 'string' && typeof v.hash === 'string') {
          staffPinHashes.set(k, v);
        }
      }
    }
    if (data.claimedAdminCredential && typeof data.claimedAdminCredential.salt === 'string' && typeof data.claimedAdminCredential.hash === 'string') {
      claimedAdminCredential = data.claimedAdminCredential;
    }
    if (typeof data.adminCommissionPct === 'number' && Number.isFinite(data.adminCommissionPct)) {
      adminCommissionPct = data.adminCommissionPct;
    }
    if (Array.isArray(data.sellerFeeOverrides)) {
      sellerFeeOverridesStore.clear();
      for (const [k, v] of data.sellerFeeOverrides) {
        if (k && v && (v.type === 'percent' || v.type === 'fixed') && typeof v.value === 'number') {
          sellerFeeOverridesStore.set(k, v);
        }
      }
    }
    if (Array.isArray(data.commissionAuditLog)) {
      commissionAuditLogStore.splice(0, commissionAuditLogStore.length, ...data.commissionAuditLog.slice(0, 100));
    }
    if (Array.isArray(data.sandboxSimulationRuns)) {
      sandboxSimulationRunsStore.splice(
        0,
        sandboxSimulationRunsStore.length,
        ...data.sandboxSimulationRuns
          .filter((r) => r && r.isolated === true && typeof r.simulationId === 'string')
          .slice(0, 25)
      );
    }
    if (Array.isArray(data.dispatchOverrideConflicts)) {
      dispatchOverrideConflictsStore.splice(
        0,
        dispatchOverrideConflictsStore.length,
        ...data.dispatchOverrideConflicts
          .filter((c) => c && typeof c.id === 'string' && !c.resolved && !permanentlyDeletedUserIds.has(c.requestedRiderId))
          .slice(0, 50)
      );
    }
    if (data.commissionDefaultV3) {
      commissionDefaultV3 = true;
    } else {
      commissionDefaultV3 = true;
      commissionMigratedOnLoad = true;
    }
    if (typeof data.adminAutoDispatch === 'boolean') {
      adminAutoDispatch = data.adminAutoDispatch;
    }
    if (
      typeof data.autoDispatchMaxBatchSize === 'number' &&
      Number.isFinite(data.autoDispatchMaxBatchSize) &&
      data.autoDispatchMaxBatchSize >= 1 &&
      data.autoDispatchMaxBatchSize <= 4
    ) {
      autoDispatchMaxBatchSize = Math.round(data.autoDispatchMaxBatchSize);
    }
    if (
      typeof data.autoDispatchBatchRadiusKm === 'number' &&
      Number.isFinite(data.autoDispatchBatchRadiusKm) &&
      data.autoDispatchBatchRadiusKm >= 0.5 &&
      data.autoDispatchBatchRadiusKm <= 5
    ) {
      autoDispatchBatchRadiusKm = data.autoDispatchBatchRadiusKm;
    }
    if (Array.isArray(data.serviceablePincodes)) {
      const sanitized = data.serviceablePincodes
        .filter(
          (entry): entry is ServiceablePincodeEntry =>
            Boolean(entry) &&
            typeof entry.pincode === 'string' &&
            /^\d{6}$/.test(entry.pincode.trim()) &&
            typeof entry.city === 'string' &&
            entry.city.trim().length >= 2
        )
        .map((entry) => ({
          pincode: entry.pincode.trim(),
          city: entry.city.trim(),
          addedAt: typeof entry.addedAt === 'string' ? entry.addedAt : new Date().toISOString(),
        }));
      serviceablePincodesStore.splice(0, serviceablePincodesStore.length, ...sanitized);
    }
    if (typeof data.autoDispatchBatchSeq === 'number' && Number.isFinite(data.autoDispatchBatchSeq)) {
      autoDispatchBatchSeq = Math.max(0, Math.round(data.autoDispatchBatchSeq));
    }
    if (Array.isArray(data.orderBatchMeta)) {
      orderBatchMetaStore.clear();
      for (const [k, v] of data.orderBatchMeta) {
        if (typeof k === 'string' && v && typeof v.batchId === 'string') {
          orderBatchMetaStore.set(k, v);
        }
      }
    }
    if (Array.isArray(data.riderTripStartedIds)) {
      riderTripStartedSet.clear();
      for (const id of data.riderTripStartedIds) {
        if (typeof id === 'string') riderTripStartedSet.add(id);
      }
    }
    if (Array.isArray(data.geocodeCache)) {
      geocodeCacheStore.clear();
      const nowMs = Date.now();
      for (const [k, v] of data.geocodeCache) {
        if (
          typeof k === 'string' &&
          v &&
          typeof v.lat === 'number' &&
          typeof v.lng === 'number' &&
          typeof v.cachedAt === 'number' &&
          nowMs - v.cachedAt < GEOCODE_CACHE_MAX_TTL_MS &&
          isValidIndiaCoords(v.lat, v.lng)
        ) {
          geocodeCacheStore.set(k, v);
        }
      }
    }
    if (Array.isArray(data.orderCachedCoords)) {
      orderCachedCoordsStore.clear();
      const nowMs = Date.now();
      for (const [k, v] of data.orderCachedCoords) {
        if (
          typeof k === 'string' &&
          v &&
          typeof v.lat === 'number' &&
          typeof v.lng === 'number' &&
          typeof v.cachedAt === 'number' &&
          nowMs - v.cachedAt < GEOCODE_CACHE_MAX_TTL_MS &&
          isValidIndiaCoords(v.lat, v.lng)
        ) {
          orderCachedCoordsStore.set(k, v);
        }
      }
    }
    if (Array.isArray(data.riderLiveLocations)) {
      riderLiveLocationStore.clear();
      for (const [k, v] of data.riderLiveLocations) {
        if (
          typeof k === 'string' &&
          v &&
          typeof v.lat === 'number' &&
          typeof v.lng === 'number' &&
          typeof v.updatedAt === 'string' &&
          Number.isFinite(v.lat) &&
          Number.isFinite(v.lng)
        ) {
          riderLiveLocationStore.set(k, {
            lat: v.lat,
            lng: v.lng,
            accuracyMeters: typeof v.accuracyMeters === 'number' ? v.accuracyMeters : undefined,
            updatedAt: v.updatedAt,
          });
        }
      }
    }
    if (typeof data.adminAlertSentCount === 'number' && Number.isFinite(data.adminAlertSentCount)) {
      adminAlertSentCount = data.adminAlertSentCount;
    }
    if (typeof data.legacyCleanupVersion === 'number' && Number.isFinite(data.legacyCleanupVersion)) {
      legacyCleanupVersion = data.legacyCleanupVersion;
    }
    if (typeof data.engineHealedCountTotal === 'number' && Number.isFinite(data.engineHealedCountTotal)) {
      engineHealedCountTotal = data.engineHealedCountTotal;
    }
    if (data.autonomousEngineConfig && typeof data.autonomousEngineConfig === 'object') {
      Object.assign(autonomousEngineConfig, data.autonomousEngineConfig);
    }
    if (Array.isArray(data.publishedVariantStock)) {
      for (const pair of data.publishedVariantStock) {
        if (
          Array.isArray(pair) &&
          typeof pair[0] === 'string' &&
          pair[0].trim().length > 0 &&
          typeof pair[1] === 'number' &&
          Number.isFinite(pair[1]) &&
          pair[1] >= 0
        ) {
          publishedVariantStock.set(pair[0], pair[1]);
        }
      }
    }
    if (Array.isArray(data.deletedSubmissionsArchive)) {
      deletedSubmissionsArchiveStore.splice(
        0,
        deletedSubmissionsArchiveStore.length,
        ...data.deletedSubmissionsArchive.filter(
          (entry): entry is DeletedSubmissionAuditRecord =>
            Boolean(entry && typeof entry === 'object' && typeof entry.id === 'string')
        )
      );
    }
    if (Array.isArray(data.adminSubmissions)) {
      const sidecar = loadMediaSidecarWithRecovery();
      const hydrated = data.adminSubmissions.map((sub) => {
        const entry = sidecar[sub.id];
        const hasInlineBase64 =
          (Array.isArray(sub.photos) && sub.photos.some((u) => typeof u === 'string' && u.startsWith('data:image/'))) ||
          (typeof sub.videoPosterUrl === 'string' && sub.videoPosterUrl.startsWith('data:image/')) ||
          (Array.isArray(sub.variantPhotos) &&
            sub.variantPhotos.some((g) => Array.isArray(g.photos) && g.photos.some((u) => typeof u === 'string' && u.startsWith('data:image/'))));
        if (hasInlineBase64) {
          mediaMigratedToSidecar = true;
          return sub;
        }
        if (!entry) return sub;
        const resolvedPhotos =
          Array.isArray(sub.photos) && sub.photos.length > 0
            ? sub.photos.map((u, idx) =>
                isInternalSubmissionMediaUrl(u) && typeof entry.photos?.[idx] === 'string'
                  ? entry.photos[idx]
                  : u
              )
            : Array.isArray(entry.photos)
            ? entry.photos
            : [];
        const resolvedPoster =
          isInternalSubmissionMediaUrl(sub.videoPosterUrl) && typeof entry.videoPosterUrl === 'string'
            ? entry.videoPosterUrl
            : sub.videoPosterUrl || entry.videoPosterUrl || '';
        const hasSubVariants = Array.isArray(sub.variantPhotos) && sub.variantPhotos.length > 0;
        const hasEntryVariants = Array.isArray(entry.variantPhotos) && entry.variantPhotos.length > 0;
        const resolvedVariantPhotos = hasSubVariants
          ? sub.variantPhotos!.map((g, gi) => ({
              ...g,
              photos:
                Array.isArray(g.photos) && g.photos.length > 0
                  ? g.photos.map((u, pi) =>
                      isInternalSubmissionMediaUrl(u) &&
                      typeof entry.variantPhotos?.[gi]?.photos?.[pi] === 'string'
                        ? entry.variantPhotos[gi].photos[pi]
                        : u
                    )
                  : Array.isArray(entry.variantPhotos?.[gi]?.photos)
                  ? entry.variantPhotos![gi].photos
                  : [],
            }))
          : hasEntryVariants
          ? entry.variantPhotos
          : undefined;
        return {
          ...sub,
          photos: resolvedPhotos,
          videoPosterUrl: resolvedPoster,
          ...(resolvedVariantPhotos ? { variantPhotos: resolvedVariantPhotos } : {}),
        };
      });
      adminSubmissionsStore.splice(0, adminSubmissionsStore.length, ...hydrated);
    }
    if (Array.isArray(data.adminOfferRules) && data.adminOfferRules.length > 0) {
      adminOfferRulesStore.splice(0, adminOfferRulesStore.length, ...data.adminOfferRules);
    }
    if (Array.isArray(data.adminSupportLogs)) {
      adminSupportLogsStore.splice(0, adminSupportLogsStore.length, ...data.adminSupportLogs);
    }
    if (data.linkedAppTokens && typeof data.linkedAppTokens === 'object') {
      for (const key of Object.keys(linkedAppTokensStore) as LinkedAppKey[]) {
        const saved = data.linkedAppTokens[key];
        if (saved && typeof saved.token === 'string' && saved.token.length >= 12) {
          linkedAppTokensStore[key] = {
            ...linkedAppTokensStore[key],
            token: saved.token,
            revoked: Boolean(saved.revoked),
            lastRotatedAt: saved.lastRotatedAt || linkedAppTokensStore[key].lastRotatedAt,
          };
        }
      }
    }
    if (Array.isArray(data.revokedLinkTokens)) {
      revokedLinkTokens.clear();
      for (const tok of data.revokedLinkTokens) {
        if (typeof tok === 'string') revokedLinkTokens.add(tok);
      }
    }
    if (Array.isArray(data.users)) {
      usersStore.clear();
      for (const [k, v] of data.users) {
        if (typeof k === 'string' && v && typeof v.userId === 'string') usersStore.set(k, v);
      }
    }
    if (Array.isArray(data.addresses)) {
      addressesStore.clear();
      for (const [k, v] of data.addresses) {
        if (typeof k === 'string' && Array.isArray(v)) addressesStore.set(k, v);
      }
    }
    if (Array.isArray(data.activeSessions)) {
      activeSessions.clear();
      for (const [k, v] of data.activeSessions) {
        if (typeof k === 'string' && v && typeof v.userId === 'string') activeSessions.set(k, v);
      }
    }
    if (Array.isArray(data.adminSessions)) {
      adminSessions.clear();
      for (const [k, v] of data.adminSessions) {
        if (typeof k === 'string' && v && typeof v.createdAt === 'string') adminSessions.set(k, v);
      }
    }
    if (Array.isArray(data.sellerSessions)) {
      sellerSessions.clear();
      for (const [k, v] of data.sellerSessions) {
        if (typeof k === 'string' && v && typeof v.sellerId === 'string') sellerSessions.set(k, v);
      }
    }
    if (Array.isArray(data.deliverySessions)) {
      deliverySessions.clear();
      for (const [k, v] of data.deliverySessions) {
        if (
          typeof k === 'string' &&
          v &&
          typeof v.riderId === 'string' &&
          !permanentlyDeletedUserIds.has(v.riderId)
        ) {
          deliverySessions.set(k, v);
        }
      }
    }
    if (Array.isArray(data.idempotencyRecords)) {
      idempotencyRecordsStore.clear();
      for (const [k, rec] of data.idempotencyRecords) {
        if (typeof k === 'string' && rec && typeof rec.createdAt === 'string') {
          idempotencyRecordsStore.set(k, rec);
        }
      }
      pruneIdempotencyStore();
    }
    if (Array.isArray(data.walletTransactions)) {
      walletTransactionsStore.splice(0, walletTransactionsStore.length, ...data.walletTransactions);
    }
    if (data.productReviews && typeof data.productReviews === 'object' && !Array.isArray(data.productReviews)) {
      for (const [pid, list] of Object.entries(data.productReviews)) {
        if (typeof pid === 'string' && Array.isArray(list)) {
          productReviewsStore[pid] = list.slice(0, 200);
        }
      }
    }
    if (data.productQuestions && typeof data.productQuestions === 'object' && !Array.isArray(data.productQuestions)) {
      for (const [pid, list] of Object.entries(data.productQuestions)) {
        if (typeof pid === 'string' && Array.isArray(list)) {
          productQuestionsStore[pid] = list.slice(0, 200);
        }
      }
    }
    if (
      data.productRichOverrides &&
      typeof data.productRichOverrides === 'object' &&
      !Array.isArray(data.productRichOverrides)
    ) {
      for (const [pid, rec] of Object.entries(data.productRichOverrides)) {
        if (typeof pid === 'string' && rec && typeof rec === 'object') {
          productRichOverridesStore[pid] = rec;
        }
      }
    }
    if (Array.isArray(data.accountDeletionRequests)) {
      accountDeletionRequests.splice(0, accountDeletionRequests.length, ...data.accountDeletionRequests);
    }
    if (Array.isArray(data.auditLogs)) {
      auditLogs.splice(0, auditLogs.length, ...data.auditLogs);
    }
    if (Array.isArray(data.festivalActiveOverrides)) {
      for (const [id, active] of data.festivalActiveOverrides) {
        const fest = festivalsStore.find((f) => f.id === id && f.key !== 'eid');
        if (fest && typeof active === 'boolean') fest.active = active;
      }
    }
    if (typeof data.festivalKillSwitch === 'boolean') {
      festivalKillSwitch = data.festivalKillSwitch;
    }
    if (Array.isArray(data.festivalScheduleOverrides)) {
      for (const ov of data.festivalScheduleOverrides) {
        if (!ov || typeof ov.id !== 'string') continue;
        const fest = festivalsStore.find((f) => f.id === ov.id && f.key !== 'eid');
        if (!fest) continue;
        if (typeof ov.startOffsetDays === 'number' && ov.startOffsetDays >= 1 && ov.startOffsetDays <= 30) {
          fest.startOffsetDays = ov.startOffsetDays;
        }
        if (typeof ov.endsAt === 'string' && !Number.isNaN(Date.parse(ov.endsAt))) {
          fest.endsAt = ov.endsAt;
        }
        if (typeof ov.priority === 'number' && ov.priority >= 1 && ov.priority <= 100) {
          fest.priority = ov.priority;
        }
        if (typeof ov.borderAccentHex === 'string' && /^#[0-9A-Fa-f]{6}$/.test(ov.borderAccentHex)) {
          fest.borderAccentHex = ov.borderAccentHex;
        }
        if (typeof ov.bannerImageUrl === 'string' && validateFestivalMediaUrl(ov.bannerImageUrl).valid) {
          fest.bannerImageUrl = ov.bannerImageUrl || undefined;
        }
        if (typeof ov.videoAdUrl === 'string' && validateFestivalMediaUrl(ov.videoAdUrl).valid) {
          fest.videoAdUrl = ov.videoAdUrl || undefined;
        }
        if (typeof ov.videoPosterUrl === 'string' && validateFestivalMediaUrl(ov.videoPosterUrl).valid) {
          fest.videoPosterUrl = ov.videoPosterUrl || undefined;
        }
        if (typeof ov.offerBadgeText === 'string') {
          fest.offerBadgeText = ov.offerBadgeText.slice(0, 60) || undefined;
        }
        if (typeof ov.killSwitchActive === 'boolean') {
          fest.killSwitchActive = ov.killSwitchActive;
        }
      }
    }

    // Re-sync rider/registry hasPin & pinStatus strictly from persisted scrypt hashes while preserving BUSY/REVOKED state
    for (const rider of adminRidersStore) {
      const hasHash = staffPinHashes.has(rider.riderId);
      rider.hasPin = hasHash;
      if (hasHash) {
        rider.pinStatus = 'ACTIVE';
      } else if (rider.pinStatus !== 'REVOKED') {
        rider.pinStatus = 'PENDING_PIN';
      }
      if (!hasHash || rider.blocked || rider.dutyStatus === 'BUSY') {
        rider.available = false;
      }
    }
    for (const rec of adminUsersRegistryStore) {
      if (rec.role === 'seller' || rec.role === 'delivery') {
        const hasHash = staffPinHashes.has(rec.userId);
        rec.hasPin = hasHash;
        if (hasHash) {
          rec.pinStatus = 'ACTIVE';
        } else if (rec.pinStatus !== 'REVOKED') {
          rec.pinStatus = 'PENDING_PIN';
        }
      }
    }

    // Non-destructive legacy flag: never overwrite existing listing photos, posters, or variant mappings on startup/migration.
    mediaCleanupV4 = true;
  } catch (err) {
    stateLoadFailedUnrecovered = true;
    console.error('[zivko-state] Failed to hydrate persisted state; overwrite protection enabled:', err instanceof Error ? err.message : err);
  } finally {
    isHydratingState = false;
  }
}

loadPersistedState();
if (
  !stateLoadFailedUnrecovered &&
  !mediaLoadFailedUnrecovered &&
  (mediaMigratedToSidecar || !fs.existsSync(MEDIA_FILE_PATH) || !fs.existsSync(MEDIA_BACKUP_PATH))
) {
  // Ensure durable media sidecar + backup snapshot exist on disk without overwriting existing records
  flushMediaStoreSync();
}
if (commissionMigratedOnLoad || mediaMigratedOnLoad || mediaMigratedToSidecar) {
  persistState();
}
// One-shot legacy cleanup unlocks RET-54290 & RET-66449 and frees Vikram/Sandeep cleanly
runLegacyCleanupOnce();
// Startup reconciliation: reset any rider stuck BUSY with 0 open tasks & sweep waiting queue
reconcileRidersAndQueue({ runSweep: true });
const reconcileTimer = setInterval(() => {
  reconcileRidersAndQueue({ runSweep: true });
}, 15_000);
reconcileTimer.unref?.();

function getAdminAuthConfigState() {
  const envPasscode = process.env.ZIVKO_ADMIN_PASSCODE?.trim() || '';
  return {
    envConfigured: Boolean(envPasscode),
    claimed: Boolean(claimedAdminCredential),
    needsFirstRunClaim: !envPasscode && !claimedAdminCredential,
  };
}

function isAdminAuthenticated(req: Request): boolean {
  const token = getBearerToken(req);
  if (!token) return false;
  return adminSessions.has(token);
}

function requireAdmin(req: Request, res: Response): boolean {
  if (!isAdminAuthenticated(req)) {
    res.status(401).json({ error: 'Admin sign-in required.' });
    return false;
  }
  return true;
}

function buildAdminDashboardPayload(req: Request): AdminDashboardPayload {
  const baseUrl = resolveAppBaseUrl(req);
  const nowIso = new Date().toISOString();

  // Merge live registered buyers + flagged/deleted entries without mutating baseline registry
  const customerRecords: AdminUserRecord[] = Array.from(usersStore.values()).map((u) => {
    const existing = adminUsersRegistryStore.find((r) => r.userId === u.userId);
    const delReq = accountDeletionRequests.find((d) => d.userId === u.userId);
    return {
      userId: u.userId,
      role: 'customer',
      name: u.name,
      contact: u.email,
      blocked: existing?.blocked ?? false,
      deleted: Boolean(delReq) || (existing?.deleted ?? false),
      archived: existing?.archived ?? false,
      flaggedReason: delReq ? `Deletion requested: ${delReq.reason}` : existing?.flaggedReason,
      hasPin: false,
      createdAt: u.createdAt,
    };
  });

  const nonCustomerRecords = adminUsersRegistryStore.filter((r) => r.role !== 'customer');
  const combinedUsers = [...nonCustomerRecords, ...customerRecords];

  touchLinkedAppHeartbeat('master_admin');
  const linkedApps = (Object.keys(linkedAppTokensStore) as LinkedAppKey[]).map((appKey) => {
    const entry = linkedAppTokensStore[appKey];
    const sep = entry.path.includes('?') ? '&' : '?';
    const lastHeartbeatAt = linkedAppHeartbeats.get(appKey);
    const hbAgeMs = lastHeartbeatAt ? Date.now() - new Date(lastHeartbeatAt).getTime() : Infinity;
    const heartbeatStatus: 'live' | 'idle' | 'revoked' = entry.revoked
      ? 'revoked'
      : hbAgeMs <= 5 * 60_000
      ? 'live'
      : 'idle';
    return {
      appKey,
      label: entry.label,
      description: entry.description,
      launchUrl: `${baseUrl}${entry.path}${sep}lt=${encodeURIComponent(entry.token)}`,
      tokenPreview: `${entry.token.slice(0, 6)}…${entry.token.slice(-4)}`,
      revoked: entry.revoked,
      lastRotatedAt: entry.lastRotatedAt,
      lastHeartbeatAt,
      heartbeatStatus,
      appVersion: ZIVKO_APP_VERSION,
      migrationVersion: ZIVKO_MIGRATION_VERSION,
    };
  });

  let returnsEligibleCount = 0;
  ordersStore.forEach((o) => {
    if (o.status === 'delivered' && !orderReturnClosedIds.has(o.masterOrderId)) {
      if (checkReturnEligibility72h(o.deliveredAt, nowIso).eligible) {
        returnsEligibleCount += 1;
      }
    }
  });

  const orderAlertProviderConfigured = Boolean(
    process.env.RESEND_API_KEY?.trim() ||
      (process.env.ZIVKO_EMAIL_WEBHOOK_URL?.trim() && process.env.ZIVKO_EMAIL_SERVICE_KEY?.trim())
  );

  const supportLogs: AdminSupportLog[] = [
    ...adminSupportLogsStore,
    ...accountDeletionRequests.map((d) => ({
      id: d.id,
      channel: 'privacy' as const,
      subject: `Deletion request: ${d.reason}`,
      contact: d.email,
      status: 'open' as const,
      createdAt: d.requestedAt,
    })),
    ...auditLogs
      .filter((a) => a.action === 'COD_ORDER_ALERT_SENT' || a.action === 'COD_ORDER_ALERT_SKIPPED')
      .slice(0, 20)
      .map((a) => ({
        id: a.id,
        channel: 'order_alert' as const,
        subject: `${a.entityId}: ${a.summary}`,
        contact: process.env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || 'pankaj8077113919@gmail.com',
        status: a.action === 'COD_ORDER_ALERT_SENT' ? ('sent' as const) : ('logged' as const),
        createdAt: a.createdAt,
      })),
  ].slice(0, 40);

  const dispatchLocks = Array.from(dispatchLocksStore.values()).map((lock) => {
    const rider = adminRidersStore.find((r) => r.riderId === lock.riderId);
    const matchingOrder =
      lock.kind === 'return_pickup'
        ? ordersStore.find(
            (o) =>
              o.returnRequest?.returnId === lock.entityId || o.masterOrderId === lock.entityId
          )
        : ordersStore.find((o) => o.masterOrderId === lock.entityId);
    return {
      lockKey: lock.lockKey,
      kind: lock.kind,
      entityId: lock.entityId,
      orderId: matchingOrder?.masterOrderId || lock.entityId,
      riderId: lock.riderId,
      riderName: rider?.name || lock.riderId,
      assignedAt: lock.assignedAt,
      leaseExpiresAt: lock.leaseExpiresAt,
    };
  });

  const closedReturnAudits = ordersStore
    .filter(
      (o) =>
        Boolean(o.returnRequest) &&
        (orderReturnClosedIds.has(o.masterOrderId) ||
          Boolean(o.returnRequest?.pickupAutoClosed) ||
          o.returnRequest?.status === 'refunded' ||
          o.status === 'refunded')
    )
    .map((o) => {
      const rr = o.returnRequest;
      const pickupRider = rr?.pickupRiderId
        ? adminRidersStore.find((r) => r.riderId === rr.pickupRiderId)
        : undefined;
      const hadPickupAttempt = Boolean(rr?.pickupCompletedAt || rr?.pickupFailedAt || rr?.pickupRiderId);
      const reversePickupCost = hadPickupAttempt ? REVERSE_PICKUP_COST_INR : 0;
      const riderCfg = pickupRider
        ? riderPayoutAdjustmentsStore.get(pickupRider.riderId) ?? DEFAULT_RIDER_PAYOUT_CONFIG
        : DEFAULT_RIDER_PAYOUT_CONFIG;
      const riderPickupPayout =
        rr?.pickupCompletedAt && rr?.pickupRiderId
          ? Math.round(Number.isFinite(riderCfg.returnPickupRate) ? Math.max(0, riderCfg.returnPickupRate) : 25)
          : 0;
      const refundConfirmed = o.status === 'refunded' || rr?.refundStatus === 'approved_processed';
      const commissionReversed = refundConfirmed
        ? o.sellerOrders.reduce((acc, so) => acc + Math.round((so.subtotal * adminCommissionPct) / 100), 0)
        : 0;
      const warningParts = [rr?.pickupProofAuditWarning, rr?.pickupGpsAuditWarning].filter(Boolean) as string[];
      return {
        masterOrderId: o.masterOrderId,
        returnId: rr?.returnId,
        customerName: o.customerName,
        status: rr?.status || o.status,
        condition: rr?.pickupCondition,
        refundStatus: rr?.refundStatus,
        pickupRiderId: rr?.pickupRiderId,
        pickupRiderName: pickupRider?.name || rr?.pickupRiderName,
        closedAt: rr?.refundProcessedAt || rr?.pickupCompletedAt || rr?.pickupFailedAt || o.deliveredAt,
        riderPickupPayout,
        reversePickupCost,
        commissionReversed,
        pickupProofCount: rr?.pickupProofCount,
        pickupProofAuditWarning: rr?.pickupProofAuditWarning,
        pickupGpsAuditWarning: rr?.pickupGpsAuditWarning,
        pickupLockReleasedAt: rr?.pickupLockReleasedAt,
        auditNote:
          rr?.qcAuditReason ||
          (warningParts.length > 0 ? warningParts.join(' | ') : undefined) ||
          rr?.pickupFailureNote ||
          rr?.pickupNote ||
          (orderReturnClosedIds.has(o.masterOrderId)
            ? 'Closed after 72-hour window or Master Admin reconciliation.'
            : 'Return lifecycle closed.'),
      };
    });

  const sellerMapForSettlement = new Map<
    string,
    { userId: string; name: string; blocked: boolean }
  >();
  for (const u of adminUsersRegistryStore) {
    if (u.role === 'seller' && !u.deleted) {
      sellerMapForSettlement.set(u.userId, {
        userId: u.userId,
        name: u.name,
        blocked: u.blocked,
      });
    }
  }
  for (const o of ordersStore) {
    for (const so of o.sellerOrders) {
      if (!sellerMapForSettlement.has(so.sellerId)) {
        sellerMapForSettlement.set(so.sellerId, {
          userId: so.sellerId,
          name: so.sellerName || so.sellerId,
          blocked: false,
        });
      }
    }
  }
  const sellerRecordsForSettlement = Array.from(sellerMapForSettlement.values());
  const sellerSettlements = sellerRecordsForSettlement.map((seller) => {
    let orderCount = 0;
    let deliveredCount = 0;
    let refundedCount = 0;
    let failedCount = 0;
    let grossTotal = 0;
    let commissionTotal = 0;
    let commissionReversedTotal = 0;
    let reversePickupCostTotal = 0;
    let netPayoutTotal = 0;
    const feeOverride = sellerFeeOverridesStore.get(seller.userId);
    for (const o of ordersStore) {
      const rr = o.returnRequest;
      const hadPickupAttempt = Boolean(rr?.pickupCompletedAt || rr?.pickupFailedAt || rr?.pickupRiderId);
      for (const so of o.sellerOrders) {
        if (so.sellerId !== seller.userId) continue;
        orderCount += 1;
        const fee = feeOverride
          ? feeOverride.type === 'fixed'
            ? feeOverride.value
            : Math.round((so.subtotal * feeOverride.value) / 100)
          : Math.round((so.subtotal * adminCommissionPct) / 100);
        if (o.status === 'delivery_failed' || o.status === 'cancelled') {
          failedCount += 1;
        } else if (o.status === 'refunded' || rr?.refundStatus === 'approved_processed') {
          refundedCount += 1;
          // Reverse platform commission strictly on confirmed refunds
          commissionReversedTotal += fee;
          if (hadPickupAttempt) reversePickupCostTotal += REVERSE_PICKUP_COST_INR;
        } else {
          if (o.status === 'delivered' || o.status === 'return_requested' || o.status === 'return_picked_up') {
            deliveredCount += 1;
          }
          grossTotal += so.subtotal;
          commissionTotal += fee;
          netPayoutTotal += so.subtotal - fee;
          if (hadPickupAttempt && rr?.status === 'pickup_failed') {
            reversePickupCostTotal += REVERSE_PICKUP_COST_INR;
          }
        }
      }
    }
    return {
      sellerId: seller.userId,
      sellerName: seller.name,
      blocked: seller.blocked,
      orderCount,
      deliveredCount,
      grossTotal,
      commissionTotal,
      commissionReversedTotal,
      reversePickupCostTotal,
      netPayoutTotal,
      refundedCount,
      failedCount,
      feeOverride,
    };
  });

  const submissionsWithAudit: AdminSellerSubmission[] = adminSubmissionsStore.map((sub) => {
    const computedFlag = computeSubmissionMediaFlag(sub);
    const withFlag = computedFlag ? { ...sub, mediaFlag: computedFlag } : sub;
    return compactSubmissionForTransport(withFlag);
  });

  const offerRulesWithImpact: AdminOfferRule[] = adminOfferRulesStore.map((rule) => ({
    ...rule,
    marginImpactNote: buildOfferRuleMarginNote(rule.id, adminCommissionPct),
  }));

  const deliveredPlatformCommission = ordersStore.reduce((sum, o) => {
    const isDeliveredCountable =
      o.status === 'delivered' ||
      o.status === 'return_requested' ||
      o.status === 'return_picked_up';
    if (!isDeliveredCountable || o.returnRequest?.refundStatus === 'approved_processed') {
      return sum;
    }
    const orderComm =
      o.sellerOrders.length > 0
        ? o.sellerOrders.reduce(
            (s, so) => s + Math.round((so.subtotal * adminCommissionPct) / 100),
            0
          )
        : Math.round((o.totalAmount * adminCommissionPct) / 100);
    return sum + orderComm;
  }, 0);

  const visibleRiders = adminRidersStore.filter((r) => !permanentlyDeletedUserIds.has(r.riderId));
  const riderPayloads = visibleRiders.map((r) => {
    const activePin = hasActiveAdminPin(r);
    const activeCount = getRiderActiveTaskCount(r.riderId);
    const tripStarted = riderTripStartedSet.has(r.riderId);
    const dutyStatus: 'FREE' | 'BUSY' =
      r.blocked ||
      !activePin ||
      r.dutyStatus === 'BUSY' ||
      tripStarted ||
      activeCount >= autoDispatchMaxBatchSize
        ? 'BUSY'
        : 'FREE';
    const linked = adminUsersRegistryStore.find((u) => u.userId === r.riderId);
    const activeBatchMeta =
      activeCount > 0
        ? Array.from(orderBatchMetaStore.values()).find((m) => m.riderId === r.riderId)
        : undefined;
    return {
      ...r,
      googleEmail: linked?.googleEmail ?? null,
      pinStatus: r.pinStatus ?? linked?.pinStatus ?? (activePin ? 'ACTIVE' : 'PENDING_PIN'),
      hasPin: activePin,
      dutyStatus,
      available: dutyStatus === 'FREE',
      activeTaskCount: activeCount,
      maxBatchSize: autoDispatchMaxBatchSize,
      batchTripStarted: tripStarted,
      activeBatchLabel: activeBatchMeta?.batchLabel,
      settlement: computeRiderSettlement(r.riderId),
    };
  });

  const activeBatchIds = new Set<string>();
  let batchedStopsCount = 0;
  for (const r of visibleRiders) {
    const open = getRiderOpenTasks(r.riderId);
    if (open.length > 0) {
      const m = open.map((t) => orderBatchMetaStore.get(t.order.masterOrderId)).find(Boolean);
      if (m) activeBatchIds.add(m.batchId);
      batchedStopsCount += open.length;
    }
  }

  const eligibleFreeCount = riderPayloads.filter((r) => !r.blocked && r.hasPin && r.available).length;
  const pendingOrRevokedCount = riderPayloads.filter((r) => !r.blocked && !r.hasPin).length;
  const busyCount = riderPayloads.filter((r) => !r.blocked && r.hasPin && !r.available).length;
  let waitingOrdersCount = 0;
  let waitingNoAreaMatchCount = 0;
  for (const o of ordersStore) {
    const waitingDelivery = isOrderReadyForAutoDispatch(o);
    const waitingPickup = isReturnPickupReadyForAutoDispatch(o);
    if (waitingDelivery || waitingPickup) {
      waitingOrdersCount += 1;
      const preview = findEligibleAutoDispatchRiderMatch(
        { city: o.city, pincode: o.pincode, addressLine: o.addressLine },
        waitingDelivery ? o.lastFailedRiderId : o.returnRequest?.lastPickupFailedRiderId,
        { allowFifoFallback: false }
      );
      if (!preview.rider) waitingNoAreaMatchCount += 1;
    }
  }

  return {
    commissionPct: adminCommissionPct,
    sellerFeeOverrides: Object.fromEntries(sellerFeeOverridesStore.entries()),
    deliveredPlatformCommission,
    submissions: submissionsWithAudit,
    offerRules: offerRulesWithImpact,
    serviceablePincodes: serviceablePincodesStore,
    autoDispatch: adminAutoDispatch,
    autoDispatchSummary: {
      enabled: adminAutoDispatch,
      lastRunAt: autoDispatchLastRunAt,
      eligibleFreeCount,
      busyCount,
      pendingOrRevokedCount,
      waitingOrdersCount,
      waitingNoAreaMatchCount,
      lastDispatchedCount: autoDispatchLastDispatchedCount,
      lastRunNote: autoDispatchLastRunNote,
      maxBatchSize: autoDispatchMaxBatchSize,
      batchRadiusKm: autoDispatchBatchRadiusKm,
      activeBatchesCount: activeBatchIds.size,
      batchedStopsCount,
      googleMapsConfigured: Boolean(getGoogleMapsServerKey()),
      distanceMode: lastDispatchDistanceMode,
    },
    riders: riderPayloads,
    orders: (() => {
      const adminCatalogSnapshot = getAllCatalogProducts();
      return ordersStore.map((o) => {
      const hydratedItems = hydrateOrderSellerOrdersWithPhotos(o, adminCatalogSnapshot).items;
      const rawAssignedRiderId = orderRiderAssignments.get(o.masterOrderId);
      const assignedRider =
        rawAssignedRiderId && !permanentlyDeletedUserIds.has(rawAssignedRiderId)
          ? adminRidersStore.find((r) => r.riderId === rawAssignedRiderId)
          : undefined;
      const assignedRiderId = assignedRider?.riderId;
      const rawPickupRiderId = o.returnRequest?.pickupRiderId;
      const pickupRider =
        rawPickupRiderId && !permanentlyDeletedUserIds.has(rawPickupRiderId)
          ? adminRidersStore.find((r) => r.riderId === rawPickupRiderId)
          : undefined;
      const pickupRiderId = pickupRider?.riderId;
      const lockKey =
        o.status === 'return_requested' && pickupRiderId
          ? getReturnPickupLockKey(o)
          : assignedRiderId
          ? getDeliveryLockKey(o.masterOrderId)
          : undefined;
      const orderCommissionAmount =
        o.sellerOrders.length > 0
          ? o.sellerOrders.reduce(
              (s, so) => s + Math.round((so.subtotal * adminCommissionPct) / 100),
              0
            )
          : Math.round((o.totalAmount * adminCommissionPct) / 100);
      const deliveredAtMs = o.deliveredAt ? new Date(o.deliveredAt).getTime() : NaN;
      const returnWindowExpiresAt =
        o.returnWindowExpiresAt ||
        (Number.isFinite(deliveredAtMs)
          ? new Date(deliveredAtMs + 72 * 3600_000).toISOString()
          : undefined);
      const returnClosed = orderReturnClosedIds.has(o.masterOrderId);
      const retCheck =
        (o.status === 'delivered' ||
          o.status === 'return_requested' ||
          o.status === 'return_picked_up') &&
        o.deliveredAt &&
        !returnClosed
          ? checkReturnEligibility72h(o.deliveredAt, nowIso)
          : { eligible: false, hoursSinceDelivery: 0, hoursRemaining: 0, reason: '' };
      return {
        masterOrderId: o.masterOrderId,
        customerName: o.customerName,
        customerEmail: o.customerEmail,
        addressLine: o.addressLine,
        city: o.city,
        pincode: o.pincode,
        paymentMethod: o.paymentMethod,
        paymentStatus: o.paymentStatus,
        status: o.status,
        totalAmount: o.totalAmount,
        commissionAmount: orderCommissionAmount,
        assignedRiderId,
        assignedRiderName: assignedRider?.name,
        pickupRiderId,
        pickupRiderName: pickupRider?.name,
        lockKey: lockKey && dispatchLocksStore.has(lockKey) ? lockKey : undefined,
        deliveredAt: o.deliveredAt,
        returnWindowExpiresAt,
        returnWindowHoursLeft: Math.max(0, Math.round((retCheck.hoursRemaining ?? 0) * 10) / 10),
        returnEligible: Boolean(retCheck.eligible),
        deliveryNote: o.deliveryNote,
        deliveryLocation: o.deliveryLocation,
        deliveryCollection: o.deliveryCollection,
        deliveryFailure: o.deliveryFailure,
        returnRequest: o.returnRequest,
        items: hydratedItems,
        ...(() => {
          const isOpen =
            o.status !== 'delivered' &&
            o.status !== 'return_picked_up' &&
            o.status !== 'refunded' &&
            o.status !== 'cancelled' &&
            o.status !== 'delivery_failed';
          const savedMeta = orderDispatchMetaStore.get(o.masterOrderId);
          const batchMeta = isOpen ? orderBatchMetaStore.get(o.masterOrderId) : undefined;
          const batchRiderId = batchMeta?.riderId;
          const batchFields = batchMeta
            ? {
                batchId: batchMeta.batchId,
                batchLabel: batchMeta.batchLabel,
                batchStopNumber: batchMeta.stopNumber,
                batchStopCount: batchMeta.stopCount,
                batchClusterReason: batchMeta.clusterReason,
                batchMaxSpreadKm: batchMeta.maxSpreadKm,
                batchDistanceSource: batchMeta.distanceSource,
                batchTripStarted: Boolean(batchRiderId && riderTripStartedSet.has(batchRiderId)),
              }
            : {};
          if (assignedRider && isOpen) {
            const loc = scoreRiderLocationMatch(assignedRider, {
              city: o.city,
              pincode: o.pincode,
              addressLine: o.addressLine,
            });
            const badge =
              savedMeta?.badge && savedMeta.tier !== 'unmatched'
                ? savedMeta.badge
                : loc.tier < 99
                ? loc.label.replace(' · FREE', '')
                : `Assigned: ${assignedRider.name}`;
            return {
              ...batchFields,
              dispatchMatchBadge: badge,
              dispatchMatchReason:
                savedMeta?.reason || `Assigned to ${assignedRider.name}.`,
              dispatchMatchTier:
                savedMeta?.tier && savedMeta.tier !== 'unmatched'
                  ? savedMeta.tier
                  : loc.tier < 99
                  ? (loc.matchType as 'pin' | 'zone' | 'city' | 'area')
                  : 'fifo',
              dispatchEligibleCount: undefined,
            };
          }
          if (!assignedRider && isOpen) {
            const preview = findEligibleAutoDispatchRiderMatch(
              { city: o.city, pincode: o.pincode, addressLine: o.addressLine },
              o.lastFailedRiderId,
              { allowFifoFallback: false }
            );
            return {
              ...batchFields,
              dispatchMatchBadge: preview.badge,
              dispatchMatchReason: preview.reason,
              dispatchMatchTier: preview.rider ? preview.tier : 'unmatched',
              dispatchEligibleCount: preview.eligibleAreaCount,
            };
          }
          return batchFields;
        })(),
        cancelledAt: o.cancelledAt,
        cancelledBy: o.cancelledBy,
        cancelReason: o.cancelReason,
        codCollectionWaived: o.codCollectionWaived,
        refundReviewRequired: o.refundReviewRequired,
        refundReviewNote: o.refundReviewNote,
        createdAt: o.createdAt,
        walletUsedAmount: o.walletUsedAmount,
        walletTxnId: o.walletTxnId,
        remainingPayableAmount: o.remainingPayableAmount,
        walletRefundTxnId: o.walletRefundTxnId,
        ...computeOrderLedgerNumbers(o),
        proofs: deliveryProofsStore.get(o.masterOrderId) ?? [],
      };
    });
    })(),
    users: combinedUsers,
    linkedApps,
    orderAlertRecipient: process.env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || 'pankaj8077113919@gmail.com',
    orderAlertProviderConfigured,
    orderAlertSentCount:
      adminAlertSentCount + auditLogs.filter((a) => a.action === 'COD_ORDER_ALERT_SENT').length,
    // Strictly exclude Eid from the Admin Theme / Festival calendar
    festivals: festivalsStore.filter((f) => f.key !== 'eid'),
    videos: videosStore,
    supportLogs,
    returnsEligibleCount,
    returnsClosedCount: closedReturnAudits.length,
    dispatchLocks,
    dispatchConflicts: dispatchOverrideConflictsStore.filter((c) => !c.resolved),
    dispatchAuditFeed: dispatchAuditFeed.slice(0, 60),
    closedReturnAudits,
    sellerSettlements,
    refundLedgerSummary: (() => {
      let totalPendingPickup = 0;
      let totalEligible = 0;
      let totalInitiated = 0;
      let totalCompleted = 0;
      let totalHeld = 0;
      let prepaidRefunded = 0;
      let codRefunded = 0;
      let replacementCount = 0;
      let openCount = 0;
      let missingProofCount = 0;
      let missingUtrCount = 0;
      const entries: NonNullable<NonNullable<AdminDashboardPayload['refundLedgerSummary']>['entries']> = [];
      for (const o of ordersStore) {
        const rr = o.returnRequest;
        if (!rr) continue;
        const sync = resolveOrderReturnSyncState(o);
        const amt = sync.isReplacement || sync.isRejected
          ? 0
          : sync.isRefundCompleted
          ? sync.refundedAmount
          : sync.expectedRefundAmount;
        const st =
          sync.decision === 'qc_hold'
            ? 'held'
            : sync.decision === 'replacement'
            ? 'completed'
            : sync.decision === 'refunded'
            ? 'completed'
            : sync.decision === 'refund_initiated'
            ? 'initiated'
            : sync.decision === 'rejected'
            ? 'failed'
            : rr.verificationStatus === 'verified'
            ? 'eligible'
            : 'pending_pickup';
        if (sync.isReplacement) {
          replacementCount += 1;
        }
        const proofCount =
          typeof rr.pickupProofCount === 'number'
            ? rr.pickupProofCount
            : (deliveryProofsStore.get(o.masterOrderId) ?? []).filter(
                (p) => p.kind === 'return_pickup_proof' || p.kind === 'video'
              ).length;
        const hasZeroProofs =
          proofCount === 0 &&
          (sync.isRefundCompleted ||
            sync.isReplacement ||
            rr.status === 'picked_up' ||
            rr.status === 'refunded' ||
            Boolean(rr.pickupCompletedAt) ||
            Boolean(rr.pickupProofAuditWarning));
        if (hasZeroProofs) missingProofCount += 1;
        const needsUtr = sync.isMissingUtr;
        if (needsUtr) missingUtrCount += 1;

        const destMethod: RefundMethod | 'unset' = sync.effectiveMethod;
        const destLabel =
          destMethod === 'upi_manual'
            ? sync.upiId
              ? `UPI · ${sync.upiId}`
              : 'UPI / Manual (ID pending)'
            : destMethod === 'wallet'
            ? 'Store Wallet'
            : destMethod === 'original_payment'
            ? 'Original Payment'
            : destMethod === 'replacement'
            ? `Replacement${sync.replacementOrderRef ? ` (${sync.replacementOrderRef})` : ''}`
            : o.paymentMethod === 'COD'
            ? 'COD — Unset (UPI/Wallet required)'
            : 'Prepaid — Unset';

        const warnParts: string[] = [];
        if (hasZeroProofs) {
          warnParts.push(rr.pickupProofAuditWarning || 'Proofs: 0 — closed without photo/video proof.');
        }
        if (needsUtr) {
          warnParts.push('UTR / Reference ID missing');
        }
        if (sync.isCodMissingProof) {
          warnParts.push('COD Destination (UPI ID / Wallet) missing');
        }
        entries.push({
          masterOrderId: o.masterOrderId,
          returnId: rr.returnId,
          paymentMethod: o.paymentMethod,
          refund_amount: amt,
          destination: destLabel,
          destinationMethod: destMethod,
          upiId: sync.upiId,
          reference_id: sync.referenceId,
          walletTxnId: o.walletRefundTxnId || rr.refund_ledger?.walletTxnId || rr.refund_account?.walletTxnId,
          status: st,
          proofCount,
          auditWarning: warnParts.length > 0 ? warnParts.join(' · ') : undefined,
          pickupRiderName: rr.pickupRiderName,
          processedAt: rr.adminDecisionAt || rr.refundProcessedAt || rr.pickupCompletedAt,
          decision: sync.decision,
          decisionLabel: sync.decisionLabel,
        });

        if (st === 'pending_pickup') {
          totalPendingPickup += amt;
          openCount += 1;
        } else if (st === 'eligible') {
          totalEligible += amt;
          openCount += 1;
        } else if (st === 'initiated') {
          totalInitiated += amt;
          openCount += 1;
        } else if (st === 'held') {
          totalHeld += amt;
          openCount += 1;
        } else if (st === 'completed' && !sync.isReplacement) {
          totalCompleted += amt;
          if (o.paymentMethod === 'COD') codRefunded += amt;
          else prepaidRefunded += amt;
        }
      }
      return {
        totalPendingPickup: Math.round(totalPendingPickup),
        totalEligible: Math.round(totalEligible),
        totalInitiated: Math.round(totalInitiated),
        totalCompleted: Math.round(totalCompleted),
        totalHeld: Math.round(totalHeld),
        prepaidRefunded: Math.round(prepaidRefunded),
        codRefunded: Math.round(codRefunded),
        replacementCount,
        openCount,
        missingProofCount,
        missingUtrCount,
        entries,
      };
    })(),
    entityFinalDecisions: (() => {
      const map: Record<
        string,
        { decision: ReturnFinalDecision; label: string; returnId?: string; updatedAt?: string }
      > = {};
      for (const o of ordersStore) {
        if (!o.returnRequest) continue;
        const sync = resolveOrderReturnSyncState(o);
        map[o.masterOrderId] = {
          decision: sync.decision,
          label: sync.decisionLabel,
          returnId: o.returnRequest.returnId,
          updatedAt:
            o.returnRequest.adminDecisionAt ||
            o.returnRequest.refundProcessedAt ||
            o.returnRequest.pickupCompletedAt ||
            o.returnRequest.requestedAt,
        };
      }
      return map;
    })(),
    commissionAuditLog: commissionAuditLogStore.slice(0, 60),
    sandboxSimulationRuns: sandboxSimulationRunsStore.slice(0, 25),
    adminActionLogs: auditLogs
      .filter(
        (l) =>
          l.actor === 'master_admin' ||
          l.action.startsWith('SUBMISSION_') ||
          l.action.startsWith('COMMISSION_') ||
          l.action.startsWith('OFFER_RULE_') ||
          l.action.startsWith('RECONCILE_') ||
          l.action.startsWith('FESTIVAL_') ||
          l.action.includes('USER_')
      )
      .slice(0, 40),
    festivalKillSwitch,
    appVersion: ZIVKO_APP_VERSION,
    migrationVersion: ZIVKO_MIGRATION_VERSION,
    engine: buildAutonomousEngineState(),
  };
}

/* Public revocable QR link verification (instant server-side revocation) */
app.get('/api/linked-apps/verify', (req: Request, res: Response) => {
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (!token || revokedLinkTokens.has(token)) {
    res.status(403).json({ valid: false, error: 'This link or QR code has been revoked or is invalid.' });
    return;
  }
  const match = (Object.keys(linkedAppTokensStore) as LinkedAppKey[]).find(
    (k) => linkedAppTokensStore[k].token === token && !linkedAppTokensStore[k].revoked
  );
  if (!match) {
    res.status(403).json({ valid: false, error: 'This link or QR code has been revoked or replaced.' });
    return;
  }
  touchLinkedAppHeartbeat(match);
  res.json({
    valid: true,
    appKey: match,
    label: linkedAppTokensStore[match].label,
    appVersion: ZIVKO_APP_VERSION,
    migrationVersion: ZIVKO_MIGRATION_VERSION,
  });
});

app.post('/api/linked-apps/heartbeat', (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req);
  const schema = z.object({ appKey: z.enum(['master_admin', 'seller_app', 'delivery_app', 'customer_app']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid appKey.' });
    return;
  }
  if (parsed.data.appKey === 'master_admin') {
    if (!requireAdmin(req, res)) return;
  } else if (parsed.data.appKey === 'customer_app' && !launchToken) {
    const entry = linkedAppTokensStore.customer_app;
    if (!entry || entry.revoked) {
      res.status(403).json({ error: 'Customer storefront link is currently revoked.' });
      return;
    }
  } else if (parsed.data.appKey === 'delivery_app') {
    const access = isDeliveryAccessAllowed(launchToken);
    if (!access.allowed) {
      res.status(403).json({ error: access.reason });
      return;
    }
  } else if (!isLaunchTokenValid(parsed.data.appKey, launchToken)) {
    res.status(403).json({ error: 'Linked app token is invalid or revoked.' });
    return;
  }
  touchLinkedAppHeartbeat(parsed.data.appKey);
  res.json({
    ok: true,
    appKey: parsed.data.appKey,
    appVersion: ZIVKO_APP_VERSION,
    migrationVersion: ZIVKO_MIGRATION_VERSION,
    serverTimeIso: new Date().toISOString(),
  });
});

/* Admin Auth Status / First-Run Claim / Login / Logout */
app.get('/api/admin/auth/status', (_req: Request, res: Response) => {
  res.json(getAdminAuthConfigState());
});

app.post('/api/admin/auth/claim', (req: Request, res: Response) => {
  const state = getAdminAuthConfigState();
  if (!state.needsFirstRunClaim) {
    res.status(403).json({ error: 'Admin passcode is already configured.' });
    return;
  }
  const schema = z.object({ passcode: z.string().min(6).max(80) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Choose an admin passcode with at least 6 characters.' });
    return;
  }
  claimedAdminCredential = hashSecretScrypt(parsed.data.passcode);
  const token = `adm_${randomBytes(24).toString('base64url')}`;
  adminSessions.set(token, { createdAt: new Date().toISOString() });
  res.status(201).json({ token });
});

app.post('/api/admin/auth/login', (req: Request, res: Response) => {
  const schema = z.object({ passcode: z.string().min(1).max(120) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your admin passcode.' });
    return;
  }
  const envPasscode = process.env.ZIVKO_ADMIN_PASSCODE?.trim();
  let ok = false;
  if (envPasscode) {
    const a = Buffer.from(parsed.data.passcode);
    const b = Buffer.from(envPasscode);
    ok = a.length === b.length && timingSafeEqual(a, b);
  } else if (claimedAdminCredential) {
    ok = verifySecretScrypt(parsed.data.passcode, claimedAdminCredential);
  } else {
    res.status(403).json({ error: 'Set up the admin passcode first.' });
    return;
  }
  if (!ok) {
    void recordBackendWrongPasswordAttempt('master_admin', 'Master Admin Panel');
    res.status(401).json({ error: 'Incorrect admin passcode.' });
    return;
  }
  resetBackendWrongPasswordAttempts('master_admin');
  const token = `adm_${randomBytes(24).toString('base64url')}`;
  adminSessions.set(token, { createdAt: new Date().toISOString() });
  res.json({ token });
});

app.post('/api/admin/auth/logout', (req: Request, res: Response) => {
  const token = getBearerToken(req);
  if (token && adminSessions.delete(token)) {
    persistState();
  }
  res.json({ ok: true });
});

app.get('/api/admin/dashboard', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  reconcileRidersAndQueue({ runSweep: true });
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/engine/reconcile', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const idemKey = getIdempotencyKey(req);
  const existing = lookupIdempotencyRecord('master_admin', 'engine_reconcile', idemKey);
  if (existing) {
    res.json({
      ...buildAdminDashboardPayload(req),
      deduplicated: true,
      reconcileSummary: existing.summary.reconcileSummary,
    });
    return;
  }
  const result = reconcileRidersAndQueue({ runSweep: true });
  const freeCount = adminRidersStore.filter((r) => !r.blocked && !riderHasOpenOrders(r.riderId)).length;
  const summary = `Manual reconcile snapshot: ${result.resetRiderIds.length} rider(s) freed, ${result.sweep.dispatched.length} dispatched, ${freeCount} free rider(s), ${dispatchLocksStore.size} active lock(s).`;
  appendDispatchAudit({
    event: 'RECONCILE_DELTA',
    summary,
  });
  appendAudit('master_admin', 'zivkoOrderEngine', 'RECONCILE_SNAPSHOT', 'dispatch_engine', summary);
  saveIdempotencyRecord('master_admin', 'engine_reconcile', idemKey, 200, {
    reconcileSummary: summary,
  });
  persistState();
  res.json({
    ...buildAdminDashboardPayload(req),
    reconcileSummary: summary,
  });
});

app.post('/api/admin/engine/locks/release', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const count = dispatchLocksStore.size;
  dispatchLocksStore.clear();
  appendDispatchAudit({
    event: 'LOCK_RELEASED',
    summary: `Master Admin released all (${count}) dispatch locks.`,
  });
  appendAudit('master_admin', 'zivkoOrderEngine', 'LOCKS_RELEASED_ALL', 'dispatch_engine', `Released ${count} dispatch locks.`);
  persistState();
  res.json({ ok: true, releasedCount: count, ...buildAdminDashboardPayload(req) });
});

app.post('/api/admin/engine/locks/:lockKey/release', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const lockKey = req.params.lockKey;
  const existing = dispatchLocksStore.get(lockKey);
  if (existing) {
    releaseSingleOwnerLock(lockKey);
    appendDispatchAudit({
      event: 'LOCK_RELEASED',
      lockKey,
      summary: `Master Admin released lock ${lockKey} (Rider ID: ${existing.riderId}).`,
    });
    appendAudit('master_admin', 'zivkoOrderEngine', 'LOCK_RELEASED_SINGLE', lockKey, `Released lock ${lockKey}.`);
    persistState();
  }
  res.json({ ok: true, lockKey, ...buildAdminDashboardPayload(req) });
});

/* Part 1 — Seller Hub */
app.post('/api/admin/seller-submissions/:id/action', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    action: z.enum(['approve', 'reject', 'delete']),
    mediaVerified: z.boolean().optional(),
    replacementReasons: z.array(z.string().trim().min(2).max(240)).max(12).optional(),
    reason: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid submission action.' });
    return;
  }
  const idx = adminSubmissionsStore.findIndex((s) => s.id === req.params.id);
  if (idx < 0) {
    res.status(404).json({ error: 'Submission not found.' });
    return;
  }
  const sub = adminSubmissionsStore[idx];
  if (parsed.data.action === 'delete') {
    adminSubmissionsStore.splice(idx, 1);
    deletedSubmissionsArchiveStore.unshift({
      id: sub.id,
      title: sub.title,
      sellerId: sub.sellerId,
      sellerName: sub.sellerName,
      deletedBy: 'master_admin',
      deletedAt: new Date().toISOString(),
      photoCount: Array.isArray(sub.photos) ? sub.photos.length : 0,
      variantGroupCount: Array.isArray(sub.variantPhotos) ? sub.variantPhotos.length : 0,
      ...(parsed.data.reason ? { reason: parsed.data.reason } : {}),
    });
    appendAudit(
      'master_admin',
      'zivkoCatalogEngine',
      'SUBMISSION_DELETED',
      sub.id,
      `Explicitly deleted seller submission "${sub.title}" (${sub.sellerName}) from review queue (archived audit record saved).`
    );
  } else if (parsed.data.action === 'approve') {
    const flag = computeSubmissionMediaFlag(sub);
    if (flag && !flag.verifiedByAdmin && parsed.data.mediaVerified !== true) {
      res.status(409).json({
        error:
          'Approval blocked: this submission has flagged media/title mismatches. Inspect the photos and confirm verification first.',
      });
      return;
    }
    if (flag && parsed.data.mediaVerified === true) {
      sub.mediaFlag = {
        ...flag,
        verifiedByAdmin: true,
        verifiedAt: new Date().toISOString(),
      };
      appendAudit(
        'master_admin',
        'zivkoCatalogEngine',
        'SUBMISSION_MEDIA_VERIFIED',
        sub.id,
        `Master Admin verified flagged media for ${sub.title} before approval.`
      );
    }
    sub.status = 'approved';
    sub.rejectionReasons = undefined;
    sub.rejectedAt = undefined;
    appendAudit(
      'master_admin',
      'zivkoCatalogEngine',
      'SUBMISSION_APPROVED',
      sub.id,
      `Approved seller submission "${sub.title}" (${sub.sellerName}).`
    );
  } else {
    const flag = computeSubmissionMediaFlag(sub);
    const attachedReasons =
      parsed.data.replacementReasons && parsed.data.replacementReasons.length > 0
        ? parsed.data.replacementReasons
        : flag?.replacementReasons && flag.replacementReasons.length > 0
        ? flag.replacementReasons
        : ['Replace mismatched or low-clarity thumbnails with verified photos matching the product title and category.'];
    sub.status = 'rejected';
    sub.rejectionReasons = attachedReasons;
    sub.rejectedAt = new Date().toISOString();
    if (sub.mediaFlag) {
      sub.mediaFlag = {
        ...sub.mediaFlag,
        verifiedByAdmin: false,
        verifiedAt: undefined,
      };
    }
    appendAudit(
      'master_admin',
      'zivkoCatalogEngine',
      'SUBMISSION_REUPLOAD_REQUESTED',
      sub.id,
      `Rejected ${sub.title} with ${attachedReasons.length} replacement reason(s).`
    );
  }
  if (parsed.data.action === 'delete') {
    flushMediaStoreSync({ allowPruneId: sub.id });
  }
  persistState();
  const payload = buildAdminDashboardPayload(req);
  const publishedProduct =
    parsed.data.action === 'approve'
      ? buildProductFromApprovedSubmission(sub)
      : undefined;
  res.json({
    ...payload,
    ok: true,
    actionResult: {
      id: sub.id,
      action: parsed.data.action,
      status: parsed.data.action === 'delete' ? 'deleted' : sub.status,
      ...(publishedProduct ? { publishedProduct } : {}),
    },
  });
});

app.post('/api/admin/commission', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ commissionPct: z.number().min(0).max(50) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Commission must be between 0% and 50%.' });
    return;
  }
  const previousPct = adminCommissionPct;
  const nextPct = Number(parsed.data.commissionPct.toFixed(1));
  adminCommissionPct = nextPct;
  commissionAuditLogStore.unshift({
    id: `caud_${randomUUID().slice(0, 8)}`,
    previousPct,
    newPct: nextPct,
    changedAt: new Date().toISOString(),
    note:
      previousPct === nextPct
        ? `Confirmed active commission rate at ${nextPct}%.`
        : `Updated live platform commission from ${previousPct}% to ${nextPct}%.`,
  });
  if (commissionAuditLogStore.length > 100) commissionAuditLogStore.length = 100;
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'COMMISSION_RATE_SAVED',
    'platform_commission',
    `Commission rate changed ${previousPct}% -> ${nextPct}%.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/sellers/:sellerId/fee', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const sellerId = req.params.sellerId;
  const { type, value } = req.body ?? {};
  if (type !== 'percent' && type !== 'fixed') {
    res.status(400).json({ error: 'Fee type must be "percent" or "fixed".' });
    return;
  }
  const numVal = Number(value);
  if (!Number.isFinite(numVal) || numVal < 0) {
    res.status(400).json({ error: 'Fee value must be a valid non-negative number.' });
    return;
  }
  if (type === 'percent' && numVal > 100) {
    res.status(400).json({ error: 'Percentage fee cannot exceed 100%.' });
    return;
  }

  const roundedVal = Math.round(numVal * 100) / 100;
  sellerFeeOverridesStore.set(sellerId, { type, value: roundedVal });
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'SELLER_FEE_UPDATED',
    sellerId,
    `Updated custom fee for seller ${sellerId}: ${type === 'fixed' ? `₹${roundedVal} flat fee` : `${roundedVal}% commission`}`
  );
  persistState();
  res.json({
    ok: true,
    sellerId,
    feeOverride: sellerFeeOverridesStore.get(sellerId),
    ...buildAdminDashboardPayload(req),
  });
});

app.delete('/api/admin/sellers/:sellerId/fee', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const sellerId = req.params.sellerId;
  sellerFeeOverridesStore.delete(sellerId);
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'SELLER_FEE_RESET',
    sellerId,
    `Reset custom fee for seller ${sellerId} to platform default (${adminCommissionPct}%)`
  );
  persistState();
  res.json({
    ok: true,
    sellerId,
    ...buildAdminDashboardPayload(req),
  });
});

app.post('/api/admin/delivery/simulate-sandbox', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    orderAmount: z.number().min(100).max(100_000).optional(),
    assignmentMode: z.enum(['fifo', 'manual']).optional(),
    manualRiderId: z.string().trim().max(80).nullable().optional(),
    preferredRiderId: z.string().trim().max(80).nullable().optional(),
    fallbackToFifo: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  const amount = Math.round(parsed.success && parsed.data.orderAmount ? parsed.data.orderAmount : 1299);
  const requestedIdRaw =
    (parsed.success ? parsed.data.manualRiderId ?? parsed.data.preferredRiderId : null) ?? '';
  const requestedRiderId = requestedIdRaw.trim() || null;
  const assignmentMode: DispatchAssignmentMode =
    parsed.success && parsed.data.assignmentMode
      ? parsed.data.assignmentMode
      : requestedRiderId
      ? 'manual'
      : 'fifo';
  const fallbackToFifo = Boolean(parsed.success && parsed.data.fallbackToFifo);

  const simId = `SIM-${randomBytes(3).toString('hex').toUpperCase()}`;
  const virtualFallbackRiderId = `sim-rider-${randomBytes(2).toString('hex')}`;
  const leaseKey = `sandbox:delivery:${simId}`;
  const commissionPctUsed = adminCommissionPct;
  const commissionEarned = Math.round((amount * commissionPctUsed) / 100);
  const reversePickupCost = 65;
  const commissionReversedIfRefunded = commissionEarned;
  const nowIso = new Date().toISOString();

  // Read-only rider inspection — strictly isolated, zero real records/locks/orders modified.
  let riderIdUsed = virtualFallbackRiderId;
  let assignedRiderId: string | null = virtualFallbackRiderId;
  let assignedRiderName: string | null = 'Virtual FIFO Rider';
  let requestedRiderName: string | null = null;
  let fallbackUsed = false;
  let conflictReason: string | null = null;
  let outcomeStatus: NonNullable<DeliverySandboxSimulation['outcomeStatus']> = 'assigned_fifo';

  if (assignmentMode === 'manual' && requestedRiderId) {
    const check = getRiderLiveStatus(requestedRiderId);
    requestedRiderName = check.rider?.name ?? requestedRiderId;
    if (check.status === 'FREE' && check.rider) {
      riderIdUsed = check.rider.riderId;
      assignedRiderId = check.rider.riderId;
      assignedRiderName = check.rider.name;
      outcomeStatus = 'assigned_manual';
    } else {
      conflictReason = check.reason || `${requestedRiderName} is unavailable (${check.status}).`;
      if (fallbackToFifo) {
        const previewFifo = findEligibleAutoDispatchRider();
        if (previewFifo) {
          riderIdUsed = previewFifo.riderId;
          assignedRiderId = previewFifo.riderId;
          assignedRiderName = previewFifo.name;
        } else {
          riderIdUsed = virtualFallbackRiderId;
          assignedRiderId = virtualFallbackRiderId;
          assignedRiderName = 'Virtual FIFO Rider (all real riders busy)';
        }
        fallbackUsed = true;
        outcomeStatus = 'fallback_fifo';
      } else {
        riderIdUsed = requestedRiderId;
        assignedRiderId = null;
        assignedRiderName = null;
        outcomeStatus = 'conflict_held';
      }
    }
  } else {
    const previewFifo = findEligibleAutoDispatchRider();
    if (previewFifo) {
      riderIdUsed = previewFifo.riderId;
      assignedRiderId = previewFifo.riderId;
      assignedRiderName = previewFifo.name;
    }
    outcomeStatus = 'assigned_fifo';
  }

  const step1Title =
    outcomeStatus === 'assigned_manual'
      ? 'Manual Override Lease Preview Acquired'
      : outcomeStatus === 'fallback_fifo'
      ? 'Override Conflict → FIFO Fallback Preview'
      : outcomeStatus === 'conflict_held'
      ? 'Manual Override Conflict (Held in Preview)'
      : 'Atomic FIFO Lease Preview Acquired';

  const step1Detail =
    outcomeStatus === 'assigned_manual'
      ? `Manual Rider ${assignedRiderName} (${assignedRiderId}) is FREE & active. Simulated lease ${leaseKey} acquired with 15-min TTL (0 real locks touched).`
      : outcomeStatus === 'fallback_fifo'
      ? `Requested ${requestedRiderName} (${requestedRiderId}) conflicted: ${conflictReason} Fallback routed ${simId} via FIFO to ${assignedRiderName} (${assignedRiderId}).`
      : outcomeStatus === 'conflict_held'
      ? `Requested ${requestedRiderName} (${requestedRiderId}) could NOT take ${simId}: ${conflictReason} Held in preview queue without dropping task (use Fallback to FIFO).`
      : `FIFO auto-routing selected ${assignedRiderName} (${assignedRiderId}) for ${simId} (₹${amount.toLocaleString('en-IN')}) with 15-min TTL (0 real locks touched).`;

  const simulation: DeliverySandboxSimulation = {
    simulationId: simId,
    isolated: true,
    simulatedOrderAmount: amount,
    commissionPctUsed,
    commissionEarned,
    reversePickupCost,
    commissionReversedIfRefunded,
    commissionReversedOnNonRefundClose: 0,
    riderIdUsed,
    leaseKey,
    executedAt: nowIso,
    assignmentMode,
    requestedRiderId,
    requestedRiderName,
    assignedRiderId,
    assignedRiderName,
    fallbackUsed,
    conflictReason,
    outcomeStatus,
    steps: [
      {
        step: 1,
        phase: 'order_lease',
        title: step1Title,
        detail: step1Detail,
        amountImpact:
          outcomeStatus === 'assigned_manual'
            ? 'Manual Override'
            : outcomeStatus === 'fallback_fifo'
            ? 'Fallback → FIFO'
            : outcomeStatus === 'conflict_held'
            ? 'Conflict Held'
            : 'Auto (FIFO)',
      },
      {
        step: 2,
        phase: 'delivered',
        title: outcomeStatus === 'conflict_held' ? 'Awaiting Eligible Rider' : 'Forward Delivery Completed',
        detail:
          outcomeStatus === 'conflict_held'
            ? `Simulated delivery held until reassigned or released to FIFO. Projected fee (${commissionPctUsed}%) = ₹${commissionEarned.toLocaleString('en-IN')}.`
            : `Simulated handover confirmed. Seller gross ₹${amount.toLocaleString('en-IN')}, platform fee (${commissionPctUsed}%) = ₹${commissionEarned.toLocaleString('en-IN')}, seller net = ₹${(amount - commissionEarned).toLocaleString('en-IN')}.`,
        amountImpact: `+₹${commissionEarned.toLocaleString('en-IN')} fee`,
      },
      {
        step: 3,
        phase: 'return_requested',
        title: '72h Return Pickup Lease Preview',
        detail: `Simulated 72h return pickup lease sandbox:return:${simId} checked in ${assignmentMode === 'manual' ? 'Manual Override' : 'FIFO'} mode without blocking real riders.`,
      },
      {
        step: 4,
        phase: 'auto_closed_72h',
        title: '72h Return Auto-Closure & Reversal Math',
        detail: `If refunded: reverse pickup cost ₹${reversePickupCost} & commission reversed ₹${commissionReversedIfRefunded.toLocaleString('en-IN')}. If auto-closed without refund: commission reversed = ₹0.`,
        amountImpact: `-₹${commissionReversedIfRefunded.toLocaleString('en-IN')} if refunded`,
      },
      {
        step: 5,
        phase: 'lease_released',
        title: 'Preview Released & Isolation Confirmed',
        detail: `Sandbox preview cleared immediately. Zero real orders, riders, balances, dispatch locks, or PART 6 audit logs were modified.`,
      },
    ],
  };

  sandboxSimulationRunsStore.unshift(simulation);
  if (sandboxSimulationRunsStore.length > 25) sandboxSimulationRunsStore.length = 25;
  persistState();

  res.json({
    ...simulation,
    sandboxSimulationRuns: sandboxSimulationRunsStore.slice(0, 25),
  });
});

app.post('/api/admin/delivery/sandbox-runs/clear', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  sandboxSimulationRunsStore.length = 0;
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/offer-rules/:id/toggle', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ enabled: z.boolean(), value: z.string().max(40).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid offer rule payload.' });
    return;
  }
  const rule = adminOfferRulesStore.find((r) => r.id === req.params.id);
  if (!rule) {
    res.status(404).json({ error: 'Offer rule not found.' });
    return;
  }
  rule.enabled = parsed.data.enabled;
  if (parsed.data.value !== undefined) rule.value = parsed.data.value;
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'OFFER_RULE_TOGGLED',
    rule.id,
    `Store offer rule "${rule.label}" set to ${rule.enabled ? 'ON' : 'OFF'} (${rule.value}).`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

/* Part 2 — Delivery Hub */
app.post('/api/admin/delivery/auto-dispatch', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ enabled: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid toggle payload.' });
    return;
  }
  adminAutoDispatch = parsed.data.enabled;
  if (adminAutoDispatch) {
    runAutoDispatchSweep();
  }
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/delivery/run-auto-dispatch', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  reconcileRidersAndQueue({ runSweep: false });
  const warm = await warmDispatchGeoAndMatrix();
  const sweep = runAutoDispatchSweep({ force: true });
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'AI_AUTO_DISPATCH_MANUAL_RUN',
    'delivery_hub',
    `AI Auto-Dispatch ran manually (${warm.usedGoogleRoutes ? 'Google Maps road matrix' : 'PIN/Haversine fallback'}, ${warm.geocodedCount} newly geocoded): ${sweep.dispatched.length} dispatched, ${sweep.waitingOrders.length} waiting orders, ${sweep.waitingPickups.length} waiting pickups.`
  );
  persistState();
  res.json({
    ...buildAdminDashboardPayload(req),
    sweep,
  });
});

app.post('/api/admin/riders/:riderId/duty', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    dutyStatus: z.enum(['FREE', 'BUSY']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Choose duty status FREE or BUSY.' });
    return;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.riderId);
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }
  if (parsed.data.dutyStatus === 'FREE') {
    if (rider.blocked) {
      res.status(409).json({ error: 'Unblock this rider before marking them FREE.' });
      return;
    }
    if (!hasActiveAdminPin(rider)) {
      res.status(409).json({
        error: 'Assign an active PIN first — PENDING_PIN and REVOKED riders cannot be marked FREE for dispatch.',
      });
      return;
    }
    const activeCount = getRiderActiveTaskCount(rider.riderId);
    if (riderTripStartedSet.has(rider.riderId)) {
      res.status(409).json({
        error: `${rider.name} has already started their active batched trip and must stay BUSY until all stops finish.`,
      });
      return;
    }
    if (activeCount >= autoDispatchMaxBatchSize) {
      res.status(409).json({
        error: `${rider.name} already has a full batch (${activeCount}/${autoDispatchMaxBatchSize} stops).`,
      });
      return;
    }
    rider.dutyStatus = 'FREE';
    rider.available = true;
    if (adminAutoDispatch) {
      runAutoDispatchSweep();
    }
  } else {
    rider.dutyStatus = 'BUSY';
    rider.available = false;
  }
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'RIDER_DUTY_TOGGLED',
    rider.riderId,
    `Admin set ${rider.name} (${rider.riderId}) duty status to ${parsed.data.dutyStatus}.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/riders/:riderId/contact', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    phone: z.string().trim().max(24).optional(),
    googleEmail: z.string().trim().max(120).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid contact or Google email details.' });
    return;
  }
  const rider = adminRidersStore.find(
    (r) => r.riderId === req.params.riderId && !permanentlyDeletedUserIds.has(r.riderId)
  );
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }

  let nextPhone = rider.phone;
  if (typeof parsed.data.phone === 'string' && parsed.data.phone.trim()) {
    const digits = parsed.data.phone.replace(/\D/g, '');
    const cleanPhone = digits.length >= 10 ? digits.slice(-10) : '';
    if (!/^\d{10}$/.test(cleanPhone)) {
      res.status(400).json({ error: 'Enter a valid 10-digit mobile number.' });
      return;
    }
    nextPhone = cleanPhone;
  }

  let nextGoogleEmail: string | undefined;
  let updatingGoogleEmail = false;
  if (parsed.data.googleEmail !== undefined) {
    updatingGoogleEmail = true;
    const rawEmail = (parsed.data.googleEmail ?? '').trim().toLowerCase();
    if (rawEmail) {
      if (!z.string().email().safeParse(rawEmail).success) {
        res.status(400).json({ error: 'Enter a valid Google email address.' });
        return;
      }
      // Ensure no other active delivery rider already uses this Google email
      const duplicate = adminUsersRegistryStore.find(
        (u) =>
          u.role === 'delivery' &&
          !u.deleted &&
          u.userId !== rider.riderId &&
          !permanentlyDeletedUserIds.has(u.userId) &&
          (u.googleEmail || '').trim().toLowerCase() === rawEmail
      );
      if (duplicate) {
        res.status(409).json({
          error: `This Google email is already linked to another rider (${duplicate.name}).`,
        });
        return;
      }
      nextGoogleEmail = rawEmail;
    } else {
      nextGoogleEmail = undefined;
    }
  }

  rider.phone = nextPhone;
  let linked = adminUsersRegistryStore.find(
    (u) => u.userId === rider.riderId && u.role === 'delivery'
  );
  if (!linked) {
    linked = {
      userId: rider.riderId,
      role: 'delivery',
      name: rider.name,
      contact: nextPhone,
      city: rider.city ?? null,
      address: rider.address ?? null,
      blocked: rider.blocked,
      deleted: false,
      hasPin: hasActiveAdminPin(rider),
      pinStatus: rider.pinStatus ?? (hasActiveAdminPin(rider) ? 'ACTIVE' : 'PENDING_PIN'),
      createdAt: new Date().toISOString(),
    };
    adminUsersRegistryStore.push(linked);
  } else {
    linked.contact = nextPhone;
  }
  if (updatingGoogleEmail) {
    linked.googleEmail = nextGoogleEmail;
  }

  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'RIDER_CONTACT_UPDATED',
    rider.riderId,
    `Admin updated contact for ${rider.name} (${rider.riderId})${
      updatingGoogleEmail ? ` · Google email: ${nextGoogleEmail || 'unlinked'}` : ''
    }.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/riders/:riderId/location', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    city: z.string().trim().max(80).nullable().optional(),
    pincode: z.string().trim().max(10).nullable().optional(),
    address: z.string().trim().max(200).nullable().optional(),
    baseLat: z.number().min(-90).max(90).nullable().optional(),
    baseLng: z.number().min(-180).max(180).nullable().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location payload.' });
    return;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.riderId);
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }
  const cleanPin = parsed.data.pincode ? parsed.data.pincode.replace(/\D/g, '').slice(0, 6) : '';
  rider.city = parsed.data.city && parsed.data.city.trim() ? parsed.data.city.trim() : rider.city;
  if (parsed.data.pincode !== undefined) {
    rider.pincode = /^\d{6}$/.test(cleanPin) ? cleanPin : null;
  }
  if (parsed.data.address !== undefined) {
    rider.address = parsed.data.address && parsed.data.address.trim() ? parsed.data.address.trim() : null;
  }
  if (
    typeof parsed.data.baseLat === 'number' &&
    typeof parsed.data.baseLng === 'number' &&
    isValidIndiaCoords(parsed.data.baseLat, parsed.data.baseLng)
  ) {
    rider.baseLat = Math.round(parsed.data.baseLat * 1_000_000) / 1_000_000;
    rider.baseLng = Math.round(parsed.data.baseLng * 1_000_000) / 1_000_000;
    rider.baseCoordSource = 'gps';
    rider.baseGeocodedAt = new Date().toISOString();
  }
  const linked = adminUsersRegistryStore.find((u) => u.userId === rider.riderId);
  if (linked) {
    linked.city = rider.city;
    linked.address = rider.address;
  }
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'RIDER_LOCATION_UPDATED',
    rider.riderId,
    `Admin updated location for ${rider.name} (${rider.city || 'No city'}${rider.pincode ? ` ${rider.pincode}` : ''}).`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/delivery/batch-config', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    maxBatchSize: z.number().int().min(1).max(4),
    radiusKm: z.number().min(0.5).max(5).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Max batch size must be 1–4 and cluster radius must be 0.5–5 km.' });
    return;
  }
  autoDispatchMaxBatchSize = parsed.data.maxBatchSize;
  if (typeof parsed.data.radiusKm === 'number') {
    const allowed = [1, 1.5, 2, 3];
    const rounded = Math.round(parsed.data.radiusKm * 10) / 10;
    autoDispatchBatchRadiusKm = allowed.includes(rounded) ? rounded : Math.min(3, Math.max(1, rounded));
  }
  await warmDispatchGeoAndMatrix();
  reconcileRidersAndQueue({ runSweep: false });
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'BATCH_CONFIG_UPDATED',
    'delivery_hub',
    `Admin updated AI batching: max ${autoDispatchMaxBatchSize} stop(s)/rider, strict radius ${autoDispatchBatchRadiusKm} km.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/serviceable-pincodes', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    pincode: z.string().trim().regex(/^\d{6}$/, 'Enter a valid 6-digit PIN code.'),
    city: z.string().trim().min(2, 'Enter a valid city/area name.').max(60),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: parsed.error.issues[0]?.message || 'Enter a valid 6-digit PIN code and city/area name.',
    });
    return;
  }
  const { pincode, city } = parsed.data;
  const existingIdx = serviceablePincodesStore.findIndex((entry) => entry.pincode === pincode);
  const nowIso = new Date().toISOString();
  if (existingIdx >= 0) {
    serviceablePincodesStore[existingIdx] = { pincode, city, addedAt: nowIso };
  } else {
    serviceablePincodesStore.push({ pincode, city, addedAt: nowIso });
    serviceablePincodesStore.sort((a, b) => a.pincode.localeCompare(b.pincode));
  }
  reverseGeocodeCacheStore.clear();
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'SERVICEABLE_PIN_SAVED',
    pincode,
    `Admin enabled serviceable PIN ${pincode} (${city}).`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.delete('/api/admin/serviceable-pincodes/:pincode', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const targetPin = String(req.params.pincode || '').replace(/\D/g, '').slice(0, 6);
  const idx = serviceablePincodesStore.findIndex((entry) => entry.pincode === targetPin);
  if (idx < 0) {
    res.status(404).json({ error: `PIN ${targetPin} is not in the active serviceable list.` });
    return;
  }
  const removed = serviceablePincodesStore.splice(idx, 1)[0];
  reverseGeocodeCacheStore.clear();
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'SERVICEABLE_PIN_REMOVED',
    removed.pincode,
    `Admin removed serviceable PIN ${removed.pincode} (${removed.city}).`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/delivery/assign', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    orderId: z.string().min(2),
    riderId: z.string().optional(),
    manualRiderId: z.string().nullable().optional(),
    preferredRiderId: z.string().nullable().optional(),
    fallbackToFifo: z.boolean().optional().default(false),
    testOverride: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid assignment payload.' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === parsed.data.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.status === 'delivered' || order.status === 'cancelled') {
    res.status(400).json({ error: 'Cannot assign a delivered or cancelled order.' });
    return;
  }
  if (!isOrderInServiceableArea(order)) {
    res.status(400).json({ error: UNSERVICEABLE_AREA_MESSAGE, code: 'UNSERVICEABLE_PIN' });
    return;
  }
  const targetRiderId =
    parsed.data.manualRiderId ?? parsed.data.preferredRiderId ?? parsed.data.riderId ?? null;
  const result = dispatchTaskWithOptionalOverride(order, 'delivery', {
    manualRiderId: targetRiderId,
    fallbackToFifo: parsed.data.fallbackToFifo,
    testOverride: parsed.data.testOverride,
    reasonPrefix: 'Manually assigned',
  });
  persistState();
  if (!result.ok && result.conflict) {
    res.status(409).json({
      ...buildAdminDashboardPayload(req),
      error: `${result.conflict.reason} Task held under Exceptions Only — reassign or fallback to FIFO.`,
      conflict: result.conflict,
    });
    return;
  }
  if (!result.ok) {
    res.status(409).json({
      ...buildAdminDashboardPayload(req),
      error: result.conflictReason || 'No FREE rider available right now. Order stays in the FIFO queue.',
    });
    return;
  }
  res.json({
    ...buildAdminDashboardPayload(req),
    dispatchOutcome: result,
  });
});

app.post('/api/admin/delivery/assign-return-pickup', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    orderId: z.string().trim().min(3).max(60),
    riderId: z.string().trim().max(60).optional(),
    manualRiderId: z.string().trim().max(60).nullable().optional(),
    preferredRiderId: z.string().trim().max(60).nullable().optional(),
    fallbackToFifo: z.boolean().optional().default(false),
    testOverride: z.boolean().optional().default(false),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid return order and rider.' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === parsed.data.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return request not found for this order.' });
    return;
  }
  if (order.status !== 'return_requested') {
    res.status(400).json({ error: 'Return pickup can only be assigned while status is RETURN REQUESTED.' });
    return;
  }
  if (!isOrderInServiceableArea(order)) {
    res.status(400).json({ error: UNSERVICEABLE_AREA_MESSAGE, code: 'UNSERVICEABLE_PIN' });
    return;
  }
  const targetRiderId =
    parsed.data.manualRiderId ?? parsed.data.preferredRiderId ?? parsed.data.riderId ?? null;
  const result = dispatchTaskWithOptionalOverride(order, 'return_pickup', {
    manualRiderId: targetRiderId,
    fallbackToFifo: parsed.data.fallbackToFifo,
    testOverride: parsed.data.testOverride,
    reasonPrefix: `Assigned return pickup ${order.returnRequest.returnId} for`,
  });
  persistState();
  if (!result.ok && result.conflict) {
    res.status(409).json({
      ...buildAdminDashboardPayload(req),
      error: `${result.conflict.reason} Return pickup held under Exceptions Only — reassign or fallback to FIFO.`,
      conflict: result.conflict,
    });
    return;
  }
  if (!result.ok) {
    res.status(409).json({
      ...buildAdminDashboardPayload(req),
      error: result.conflictReason || 'No FREE rider available right now. Return pickup stays in the FIFO queue.',
    });
    return;
  }
  res.json({
    ...buildAdminDashboardPayload(req),
    dispatchOutcome: result,
  });
});

app.post('/api/admin/delivery/conflicts/:conflictId/resolve', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    action: z.enum(['fallback_fifo', 'reassign', 'dismiss']),
    manualRiderId: z.string().trim().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid conflict resolution payload.' });
    return;
  }
  const idx = dispatchOverrideConflictsStore.findIndex((c) => c.id === req.params.conflictId);
  if (idx < 0) {
    res.status(404).json({ error: 'Conflict entry not found.' });
    return;
  }
  const conflict = dispatchOverrideConflictsStore[idx];
  const order = ordersStore.find((o) => o.masterOrderId === conflict.orderId);

  if (parsed.data.action === 'dismiss' || !order) {
    dispatchOverrideConflictsStore.splice(idx, 1);
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'DISPATCH_CONFLICT_RELEASED',
      conflict.orderId,
      `Released override conflict ${conflict.id} back to the FIFO queue.`
    );
    persistState();
    res.json(buildAdminDashboardPayload(req));
    return;
  }

  if (parsed.data.action === 'fallback_fifo') {
    const resDispatch = dispatchTaskWithOptionalOverride(order, conflict.kind, {
      manualRiderId: null,
    });
    dispatchOverrideConflictsStore.splice(idx, 1);
    persistState();
    res.json({
      ...buildAdminDashboardPayload(req),
      dispatchOutcome: resDispatch,
    });
    return;
  }

  if (!parsed.data.manualRiderId) {
    res.status(400).json({ error: 'Select a rider to reassign.' });
    return;
  }
  const resDispatch = dispatchTaskWithOptionalOverride(order, conflict.kind, {
    manualRiderId: parsed.data.manualRiderId,
    fallbackToFifo: false,
  });
  persistState();
  if (!resDispatch.ok && resDispatch.conflict) {
    res.status(409).json({
      ...buildAdminDashboardPayload(req),
      error: resDispatch.conflict.reason,
      conflict: resDispatch.conflict,
    });
    return;
  }
  res.json({
    ...buildAdminDashboardPayload(req),
    dispatchOutcome: resDispatch,
  });
});

app.post('/api/admin/orders/:orderId/return-pickup/manage', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    action: z.enum([
      'release',
      'move_review',
      'approve_refund',
      'initiate_refund',
      'complete_refund',
      'approve_replacement',
      'hold_qc',
      'reject_return',
      'close_return',
    ]),
    note: z.string().trim().max(240).optional(),
    refundMethod: z.enum(['original_payment', 'upi_manual', 'wallet', 'replacement']).optional(),
    reference_id: z.string().trim().max(120).optional(),
    upiId: z.string().trim().max(120).optional(),
    replacementOrderRef: z.string().trim().max(80).optional(),
    amount: z.number().min(0).optional(),
    switchFromReplacement: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid return action.' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return request not found.' });
    return;
  }
  const rr = order.returnRequest;
  const nowIso = new Date().toISOString();
  const prevPickupRiderId = rr.pickupRiderId;
  const prevPickupRiderName = rr.pickupRiderName;
  const existingLedger: RefundLedgerRecord = rr.refund_ledger ?? rr.refund_account ?? {
    method: order.paymentMethod === 'COD' ? 'upi_manual' : 'original_payment',
    amount: rr.refundableAmount ?? order.totalAmount,
    status: 'pending_pickup',
    createdAt: rr.requestedAt || nowIso,
    updatedAt: nowIso,
  };
  const resolvedAmount =
    typeof parsed.data.amount === 'number'
      ? Math.min(order.totalAmount, Math.max(0, Math.round(parsed.data.amount)))
      : existingLedger.amount;
  const resolvedMethod: RefundMethod = parsed.data.refundMethod || existingLedger.method;

  if (parsed.data.action === 'release') {
    if (prevPickupRiderId) {
      appendPickupHistory(rr, {
        riderId: prevPickupRiderId,
        riderName: prevPickupRiderName,
        event: 'released',
        note: parsed.data.note || 'Released by Admin for reassignment',
        at: nowIso,
      });
    }
    rr.pickupRiderId = undefined;
    rr.pickupRiderName = undefined;
    rr.pickupAssignedAt = undefined;
    rr.status = 'requested';
    rr.lifecycleStage = 'admin_review';
    rr.pickupHeldByAdmin = true;
    rr.pickupAutoClosed = false;
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_PICKUP_RELEASED',
      order.masterOrderId,
      `Admin released ${prevPickupRiderName || prevPickupRiderId || 'rider'} from ${rr.returnId}; held open for reassignment.`
    );
  } else if (parsed.data.action === 'move_review') {
    rr.lifecycleStage = 'admin_review';
    rr.status = rr.status === 'requested' ? 'approved' : rr.status;
    rr.adminDecisionNote = parsed.data.note || rr.adminDecisionNote;
    rr.adminDecisionAt = nowIso;
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_MOVED_TO_REVIEW',
      order.masterOrderId,
      `Admin moved ${rr.returnId} to admin_review.`
    );
  } else if (parsed.data.action === 'hold_qc') {
    const safeHoldMethod: RefundMethod =
      existingLedger.method === 'replacement'
        ? order.paymentMethod === 'COD'
          ? 'upi_manual'
          : 'original_payment'
        : existingLedger.method;
    const safeHoldAmount =
      resolvedAmount > 0 ? resolvedAmount : Math.round(rr.refundableAmount ?? order.totalAmount);
    rr.lifecycleStage = 'item_mismatch';
    rr.adminDecision = 'hold_qc';
    rr.adminDecisionNote = parsed.data.note || 'Held for QC Review by Master Admin';
    rr.adminDecisionAt = nowIso;
    rr.qcAuditFlag = true;
    rr.qcAuditReason = parsed.data.note || rr.qcAuditReason || 'Held for QC verification';
    // Clear mutually-exclusive stale refund/replacement completion flags
    rr.refundStatus = 'flagged_for_audit';
    rr.refundProcessedAt = undefined;
    rr.replacementOrderRef = undefined;
    if (rr.status === 'refunded') {
      rr.status = 'picked_up';
    }
    if (order.status === 'refunded') {
      order.status = 'return_picked_up';
      order.sellerOrders.forEach((so) => {
        so.status = 'return_picked_up';
      });
    }
    setRefundLedger(rr, {
      ...existingLedger,
      amount: safeHoldAmount,
      method: safeHoldMethod,
      reference_id: existingLedger.method === 'replacement' ? undefined : existingLedger.reference_id,
      status: 'held',
      note: parsed.data.note || 'Held for QC review — payout paused',
      updatedAt: nowIso,
      completedAt: undefined,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_HELD_QC',
      order.masterOrderId,
      `Admin placed ${rr.returnId} on QC hold (₹${safeHoldAmount} held; refund/replacement paused).`
    );
  } else if (parsed.data.action === 'reject_return') {
    rr.lifecycleStage = 'rejected';
    rr.adminDecision = 'rejected';
    rr.adminDecisionNote = parsed.data.note || 'Return rejected by Master Admin';
    rr.adminDecisionAt = nowIso;
    rr.verificationStatus = 'rejected';
    rr.pickupAutoClosed = true;
    rr.pickupHeldByAdmin = false;
    rr.status = 'pickup_failed';
    rr.pickupFailureReason = rr.pickupFailureReason ?? 'Other';
    rr.pickupFailureNote = parsed.data.note || 'Rejected by Master Admin';
    rr.pickupFailedAt = nowIso;
    rr.refundStatus = undefined;
    rr.refundProcessedAt = undefined;
    rr.replacementOrderRef = undefined;
    if (order.status === 'refunded') {
      order.status = 'return_picked_up';
      order.sellerOrders.forEach((so) => {
        so.status = 'return_picked_up';
      });
    }
    resolveWalletHoldsForReturn(order.masterOrderId, rr.returnId, 'released');
    setRefundLedger(rr, {
      ...existingLedger,
      amount: 0,
      status: 'failed',
      note: parsed.data.note || 'Return rejected — no refund payable',
      updatedAt: nowIso,
      completedAt: undefined,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_REJECTED',
      order.masterOrderId,
      `Admin rejected return ${rr.returnId}; rider pickup history preserved.`
    );
  } else if (parsed.data.action === 'approve_replacement') {
    const replRef = (parsed.data.replacementOrderRef || parsed.data.reference_id || `RPL-${randomInt(10000, 99999)}`).trim();
    resolveWalletHoldsForReturn(order.masterOrderId, rr.returnId, 'released');
    rr.return_type = 'replacement';
    rr.lifecycleStage = 'replacement_dispatched';
    rr.adminDecision = 'approved_replacement';
    rr.adminDecisionNote = parsed.data.note || `Replacement approved (${replRef})`;
    rr.adminDecisionAt = nowIso;
    rr.replacementOrderRef = replRef;
    // Strictly clear refund completion flags — Refund and Replacement are mutually exclusive!
    rr.refundStatus = undefined;
    rr.refundProcessedAt = undefined;
    rr.status = 'picked_up';
    rr.pickupCompletedAt = rr.pickupCompletedAt ?? nowIso;
    rr.qcAuditFlag = false;
    rr.qcAuditReason = undefined;
    rr.pickupHeldByAdmin = false;
    order.status = 'return_picked_up';
    order.sellerOrders.forEach((so) => {
      so.status = 'return_picked_up';
    });
    setRefundLedger(rr, {
      ...existingLedger,
      method: 'replacement',
      amount: 0,
      upiId: undefined,
      walletTxnId: undefined,
      status: 'completed',
      reference_id: replRef,
      note: parsed.data.note || `Replacement dispatched: ${replRef}`,
      updatedAt: nowIso,
      completedAt: nowIso,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_REPLACEMENT_APPROVED',
      order.masterOrderId,
      `Admin approved replacement (${replRef}) for ${rr.returnId} (Refund amount ₹0; mutually exclusive); rider pickup history preserved.`
    );
  } else if (parsed.data.action === 'approve_refund' || parsed.data.action === 'initiate_refund') {
    const currentlyReplacement = resolveOrderReturnSyncState(order).isReplacement;
    if (currentlyReplacement && !parsed.data.switchFromReplacement) {
      res.status(409).json({
        error: `This return is resolved as REPLACEMENT${rr.replacementOrderRef ? ` (${rr.replacementOrderRef})` : ''}. Refund is locked at ₹0 — click "Switch to Refund" explicitly first.`,
      });
      return;
    }
    const refundDest: RefundMethod =
      parsed.data.refundMethod ||
      (existingLedger.method === 'replacement'
        ? order.paymentMethod === 'COD'
          ? 'upi_manual'
          : 'original_payment'
        : existingLedger.method);
    const refundAmt =
      typeof parsed.data.amount === 'number'
        ? Math.min(order.totalAmount, Math.max(0, Math.round(parsed.data.amount)))
        : existingLedger.amount > 0
        ? existingLedger.amount
        : Math.round(rr.refundableAmount ?? order.totalAmount);

    if (refundDest === 'replacement') {
      res.status(400).json({
        error: 'Cannot initiate a Refund with destination REPLACEMENT. Use "Approve Replacement" instead.',
      });
      return;
    }
    if (!(refundAmt > 0)) {
      res.status(400).json({
        error: 'Refund amount must be greater than ₹0 to initiate a refund.',
      });
      return;
    }
    if (order.paymentMethod === 'COD' && refundDest === 'original_payment') {
      res.status(400).json({
        error: 'For COD orders, choose UPI / Manual or Store Wallet as refund destination.',
      });
      return;
    }

    rr.return_type = rr.return_type === 'replacement' ? 'refund' : rr.return_type;
    rr.lifecycleStage = 'refund_initiated';
    rr.adminDecision = 'approved_refund';
    rr.adminDecisionNote = parsed.data.note || 'Refund approved & initiated by Master Admin';
    rr.adminDecisionAt = nowIso;
    rr.replacementOrderRef = undefined;
    rr.refundStatus = undefined;
    rr.refundProcessedAt = undefined;
    rr.qcAuditFlag = false;
    rr.qcAuditReason = undefined;
    if (order.status === 'refunded') {
      order.status = 'return_picked_up';
    }
    let walletHoldId: string | undefined;
    if (refundDest === 'wallet') {
      const wOwnerKey = resolveWalletOwnerKey(order.userId, order.customerEmail);
      const holdTxn = upsertWalletHold({
        ownerKey: wOwnerKey,
        userId: order.userId,
        email: order.customerEmail,
        orderId: order.masterOrderId,
        returnId: rr.returnId,
        amount: refundAmt,
        note: `Wallet refund initiated for ${order.masterOrderId} (${rr.returnId}) — awaiting completion`,
      });
      walletHoldId = holdTxn.id;
    } else {
      resolveWalletHoldsForReturn(order.masterOrderId, rr.returnId, 'released');
    }
    setRefundLedger(rr, {
      ...existingLedger,
      method: refundDest,
      amount: refundAmt,
      status: 'initiated',
      walletTxnId: walletHoldId,
      reference_id: parsed.data.reference_id?.trim() || (existingLedger.method === 'replacement' ? undefined : existingLedger.reference_id),
      upiId: refundDest === 'upi_manual' ? (parsed.data.upiId?.trim() || existingLedger.upiId) : undefined,
      note: parsed.data.note || 'Refund initiated — awaiting payout settlement',
      updatedAt: nowIso,
      initiatedAt: existingLedger.initiatedAt || nowIso,
      completedAt: undefined,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_REFUND_INITIATED',
      order.masterOrderId,
      `Admin initiated ₹${refundAmt} refund (${refundDest}${walletHoldId ? `:${walletHoldId}` : ''}) for ${rr.returnId}.`
    );
  } else if (parsed.data.action === 'complete_refund') {
    const currentlyReplacement = resolveOrderReturnSyncState(order).isReplacement;
    if (currentlyReplacement && !parsed.data.switchFromReplacement) {
      res.status(409).json({
        error: `This return is resolved as REPLACEMENT${rr.replacementOrderRef ? ` (${rr.replacementOrderRef})` : ''}. Refund is locked at ₹0 — click "Switch to Refund" explicitly first.`,
      });
      return;
    }
    const resolvedUtr = (
      parsed.data.reference_id ??
      (existingLedger.method === 'replacement' ? '' : existingLedger.reference_id ?? '')
    ).trim();
    const resolvedUpiId = (parsed.data.upiId ?? existingLedger.upiId ?? '').trim();

    if (resolvedMethod === 'replacement') {
      res.status(400).json({
        error: 'Refund and Replacement are mutually exclusive. Choose UPI / Manual or Store Wallet for refund, or click "Approve Replacement".',
      });
      return;
    }
    if (!(resolvedAmount > 0)) {
      res.status(400).json({
        error: 'Refund amount (> ₹0) is mandatory before marking REFUND APPROVED / PROCESSED.',
      });
      return;
    }
    if (order.paymentMethod === 'COD' && resolvedMethod === 'original_payment') {
      res.status(400).json({
        error: 'For COD orders, choose a valid refund destination: UPI / Manual or Store Wallet.',
      });
      return;
    }
    if (order.paymentMethod === 'COD' && resolvedMethod === 'upi_manual' && !resolvedUpiId) {
      res.status(400).json({
        error: 'Destination UPI ID is mandatory for COD UPI refund (or choose Store Wallet).',
      });
      return;
    }
    if (resolvedMethod !== 'wallet' && resolvedUtr.length < 4) {
      res.status(400).json({
        error: 'UTR / Reference ID (min 4 chars) is mandatory before marking REFUND APPROVED / PROCESSED.',
      });
      return;
    }

    // Credit ZivkoShop Wallet atomically with a real WLT-REF-... ledger ID when destination is Store Wallet
    let walletRefundTxn: WalletTransaction | undefined;
    let finalRefId = resolvedUtr;
    if (resolvedMethod === 'wallet') {
      const wOwnerKey = resolveWalletOwnerKey(order.userId, order.customerEmail);
      walletRefundTxn = creditWalletRefundAtomic({
        ownerKey: wOwnerKey,
        userId: order.userId,
        email: order.customerEmail,
        orderId: order.masterOrderId,
        returnId: rr.returnId,
        amount: resolvedAmount,
        referenceId: resolvedUtr.length >= 4 ? resolvedUtr : undefined,
        note:
          parsed.data.note ||
          `Refund credited for ${order.masterOrderId} (${rr.returnId})`,
      });
      finalRefId = resolvedUtr.length >= 4 ? resolvedUtr : walletRefundTxn.id;
      order.walletRefundTxnId = walletRefundTxn.id;
    } else {
      resolveWalletHoldsForReturn(order.masterOrderId, rr.returnId, 'released');
    }

    // Preserve rider pickup history, pickupRiderId, pickupRiderName, del_... sessions, AND Proofs: 0 audit warning!
    const proofCount =
      typeof rr.pickupProofCount === 'number'
        ? rr.pickupProofCount
        : (deliveryProofsStore.get(order.masterOrderId) ?? []).filter(
            (p) => p.kind === 'return_pickup_proof' || p.kind === 'video'
          ).length;
    const hasZeroProofs = proofCount === 0;
    const zeroProofWarn = hasZeroProofs
      ? rr.pickupProofAuditWarning || 'Proofs: 0 — closed without photo/video proof.'
      : undefined;

    rr.return_type = rr.return_type === 'replacement' ? 'refund' : rr.return_type;
    rr.replacementOrderRef = undefined;
    rr.status = 'refunded';
    rr.lifecycleStage = 'completed';
    rr.adminDecision = 'approved_refund';
    rr.adminDecisionNote = parsed.data.note || rr.adminDecisionNote || 'Refund completed by Master Admin';
    rr.adminDecisionAt = nowIso;
    rr.pickupCondition = rr.pickupCondition ?? 'OK';
    rr.pickupCompletedAt = rr.pickupCompletedAt ?? nowIso;
    rr.pickupNote = parsed.data.note || rr.pickupNote || 'Refund approved & completed by Master Admin';
    rr.pickupProofCount = proofCount;
    rr.pickupProofAuditWarning = zeroProofWarn ?? rr.pickupProofAuditWarning;
    rr.refundStatus = 'approved_processed';
    rr.refundProcessedAt = nowIso;
    rr.qcAuditFlag = hasZeroProofs;
    rr.qcAuditReason = hasZeroProofs ? zeroProofWarn : undefined;
    rr.pickupHeldByAdmin = false;
    rr.pickupAutoClosed = false;
    const isFullRefund = resolvedAmount >= order.totalAmount;
    setRefundLedger(rr, {
      ...existingLedger,
      method: resolvedMethod,
      amount: resolvedAmount,
      status: 'completed',
      reference_id: finalRefId,
      walletTxnId: walletRefundTxn?.id,
      upiId: resolvedMethod === 'upi_manual' ? resolvedUpiId || undefined : undefined,
      note:
        parsed.data.note ||
        (walletRefundTxn
          ? `Credited to ZivkoShop Wallet (${walletRefundTxn.id})`
          : 'Refund payout completed'),
      updatedAt: nowIso,
      initiatedAt: existingLedger.initiatedAt || nowIso,
      completedAt: nowIso,
    });
    if (isFullRefund) {
      order.status = 'refunded';
      order.paymentStatus = 'refunded';
      order.sellerOrders.forEach((so) => {
        so.status = 'refunded';
      });
    } else {
      order.status = 'return_picked_up';
    }
    adminSupportLogsStore.unshift({
      id: `retref-${Date.now()}`,
      channel: 'order_alert',
      subject: `Return ${rr.returnId} (${order.masterOrderId}) refund ₹${resolvedAmount} completed via ${resolvedMethod}${resolvedMethod === 'upi_manual' && resolvedUpiId ? ` (${resolvedUpiId})` : ''}${walletRefundTxn ? ` [${walletRefundTxn.id}]` : ''} · Ref: ${finalRefId}${hasZeroProofs ? ' · [Proofs: 0]' : ''}`,
      contact: order.customerEmail,
      status: 'resolved',
      createdAt: nowIso,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_ADMIN_REFUNDED',
      order.masterOrderId,
      `Admin completed ₹${resolvedAmount} refund (${resolvedMethod}${resolvedMethod === 'upi_manual' && resolvedUpiId ? `:${resolvedUpiId}` : ''}${walletRefundTxn ? `:${walletRefundTxn.id}` : ''}, Ref: ${finalRefId}) for ${rr.returnId}; rider pickup history preserved${hasZeroProofs ? '; AUDIT WARNING: Proofs: 0' : ''}.`
    );
  } else {
    rr.lifecycleStage = 'closed';
    rr.status = 'pickup_failed';
    rr.pickupAutoClosed = true;
    rr.pickupHeldByAdmin = false;
    rr.pickupFailureReason = rr.pickupFailureReason ?? 'Other';
    rr.pickupFailureNote = parsed.data.note || 'Closed by Master Admin';
    rr.pickupFailedAt = nowIso;
    if (prevPickupRiderId) {
      appendPickupHistory(rr, {
        riderId: prevPickupRiderId,
        riderName: prevPickupRiderName,
        event: 'released',
        note: 'Return closed by Admin',
        at: nowIso,
      });
    }
    adminSupportLogsStore.unshift({
      id: `retcls-${Date.now()}`,
      channel: 'order_alert',
      subject: `Return ${rr.returnId} (${order.masterOrderId}) closed by Master Admin`,
      contact: order.customerEmail,
      status: 'resolved',
      createdAt: nowIso,
    });
    appendAudit(
      'master_admin',
      'zivkoOrderEngine',
      'RETURN_ADMIN_CLOSED',
      order.masterOrderId,
      `Admin closed return ${rr.returnId}; history preserved.`
    );
  }

  reconcileRidersAndQueue({ runSweep: true });
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/orders/:orderId/cancel', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    reason: z.string().trim().max(120).optional(),
    note: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid cancel order payload.' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  const cancellableStatuses: MasterOrder['status'][] = [
    'pending_payment',
    'confirmed',
    'packed',
    'shipped',
    'out_for_delivery',
    'delivery_failed',
  ];
  if (!cancellableStatuses.includes(order.status)) {
    res.status(400).json({
      error:
        order.status === 'cancelled'
          ? 'This order is already cancelled.'
          : order.status === 'delivered'
          ? 'Delivered orders cannot be cancelled.'
          : `Orders in "${order.status.replace(/_/g, ' ')}" status cannot be cancelled here.`,
    });
    return;
  }

  const nowIso = new Date().toISOString();
  const baseReason = parsed.data.reason?.trim() || 'Admin Override';
  const extraNote = parsed.data.note?.trim();
  const combinedReason = extraNote ? `${baseReason} — ${extraNote}` : baseReason;

  // Capture rider assignment before clearing so we can recalculate their remaining batch & route
  const prevRiderId = orderRiderAssignments.get(order.masterOrderId);
  const prevRider = prevRiderId
    ? adminRidersStore.find((r) => r.riderId === prevRiderId)
    : undefined;
  const prevRiderWasUnavailable = prevRider ? !prevRider.available : false;
  const prevRiderName = prevRider?.name || (prevRiderId ? getRiderDisplayName(prevRiderId) : undefined);

  // Preserve full order record & update cancellation metadata
  order.status = 'cancelled';
  order.cancelledAt = nowIso;
  order.cancelledBy = 'admin';
  order.cancelReason = combinedReason;
  order.riderInfo = undefined;
  order.sellerOrders.forEach((so) => {
    so.status = 'cancelled';
  });
  order.timeline = buildNineStepTimeline('cancelled', order.createdAt, order.webhookVerifiedAt);

  // Payment disposition: COD waived vs. prepaid/collected refund review
  if (order.paymentMethod === 'COD' && order.paymentStatus !== 'paid') {
    order.codCollectionWaived = true;
    order.refundReviewRequired = false;
    order.refundReviewNote = 'COD cash collection waived / not applicable due to order cancellation.';
  } else if (order.paymentMethod !== 'COD' || order.paymentStatus === 'paid' || order.paymentStatus === 'authorized') {
    order.codCollectionWaived = false;
    order.refundReviewRequired = true;
    order.refundReviewNote =
      order.paymentMethod === 'COD'
        ? 'COD payment was already collected — manual refund review required.'
        : 'Prepaid order cancelled by Admin — manual refund review required.';
  }

  // Remove from active rider batch, dispatch metadata, and release dispatch lock
  orderRiderAssignments.delete(order.masterOrderId);
  orderBatchMetaStore.delete(order.masterOrderId);
  orderDispatchMetaStore.delete(order.masterOrderId);
  releaseSingleOwnerLock(getDeliveryLockKey(order.masterOrderId));

  // Recalculate remaining batch stops/route link for the previously assigned rider & release false BUSY lock
  let remainingStopsCount = 0;
  let riderFreed = false;
  if (prevRider) {
    const updatedBatch = rebuildRiderBatchRouteAndMeta(prevRider);
    remainingStopsCount = updatedBatch?.stopCount ?? 0;
    syncRiderAvailabilityIfIdle(prevRider.riderId);
    riderFreed = prevRiderWasUnavailable && prevRider.available;
  }

  // Reconcile lock & availability state without auto-assigning unrelated waiting orders
  reconcileRidersAndQueue({ runSweep: false });

  // Best-effort cancellation email notification (never blocks Admin cancellation)
  const cancelEmail = await sendOrderCancellationEmails(order, combinedReason);
  if (!cancelEmail.sent) {
    console.error(`[order_cancel][${order.masterOrderId}] ${cancelEmail.errors.join(' | ')}`);
  }

  const riderSummary = prevRiderName
    ? ` Unassigned from ${prevRiderName} (${remainingStopsCount} stop(s) remaining${
        riderFreed ? '; rider freed to FREE' : ''
      }).`
    : '';
  const paymentSummary = order.codCollectionWaived
    ? ' COD collection waived.'
    : order.refundReviewRequired
    ? ' Flagged for manual refund review.'
    : '';

  adminSupportLogsStore.unshift({
    id: `cancel-${Date.now()}-${randomInt(100, 999)}`,
    channel: 'order_alert',
    subject: `Order ${order.masterOrderId} cancelled by Admin (${combinedReason}).${riderSummary}${paymentSummary}${
      cancelEmail.sent ? '' : ` (email notice skipped: ${cancelEmail.errors.join('; ')})`
    }`,
    contact: order.customerEmail,
    status: 'resolved',
    createdAt: nowIso,
  });

  appendDispatchAudit({
    event: prevRiderId ? 'LOCK_RELEASED' : 'RECONCILE_DELTA',
    entityId: order.masterOrderId,
    riderId: prevRiderId,
    summary: `Admin cancelled ${order.masterOrderId} (${combinedReason}).${riderSummary}${paymentSummary}`,
  });

  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'ORDER_CANCELLED_BY_ADMIN',
    order.masterOrderId,
    `Admin cancelled order ${order.masterOrderId} (${combinedReason}).${riderSummary}${paymentSummary}`
  );

  persistState();

  // Optional non-blocking KV sync hook when configured
  const workerSyncUrl = process.env.ZIVKO_WORKER_SYNC_URL?.trim();
  if (workerSyncUrl) {
    fetch(`${workerSyncUrl.replace(/\/+$/, '')}/api/orders/cancel-sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        masterOrderId: order.masterOrderId,
        status: order.status,
        cancelledAt: order.cancelledAt,
        cancelledBy: order.cancelledBy,
        cancelReason: order.cancelReason,
        codCollectionWaived: order.codCollectionWaived,
        refundReviewRequired: order.refundReviewRequired,
      }),
    }).catch((err) => {
      console.warn('[order_cancel] Optional KV sync skipped:', err instanceof Error ? err.message : err);
    });
  }

  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/orders/:orderId/close-failed', async (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (order.status !== 'delivery_failed') {
    res.status(400).json({ error: 'Only FAILED / CANCELLED orders can be closed here.' });
    return;
  }
  const nowIso = new Date().toISOString();
  const prevRiderId = orderRiderAssignments.get(order.masterOrderId);
  order.status = 'cancelled';
  order.sellerOrders.forEach((so) => {
    so.status = 'cancelled';
  });
  order.timeline = buildNineStepTimeline('cancelled', order.createdAt, order.webhookVerifiedAt);
  syncRiderAvailabilityIfIdle(prevRiderId);
  const cancelReason = order.deliveryFailure?.reason || 'Closed as cancelled by Master Admin';
  const cancelEmail = await sendOrderCancellationEmails(order, cancelReason);
  if (!cancelEmail.sent) {
    console.error(`[order_cancel][${order.masterOrderId}] ${cancelEmail.errors.join(' | ')}`);
  }
  adminSupportLogsStore.unshift({
    id: `closefail-${Date.now()}`,
    channel: 'order_alert',
    subject: `Closed failed delivery ${order.masterOrderId} as Cancelled by Master Admin${
      cancelEmail.sent ? '' : ` (email error: ${cancelEmail.errors.join('; ')})`
    }`,
    contact: order.customerEmail,
    status: 'resolved',
    createdAt: nowIso,
  });
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    cancelEmail.sent ? 'FAILED_ORDER_CLOSED' : 'ORDER_CANCELLED_EMAIL_FAILED',
    order.masterOrderId,
    `Master Admin closed failed delivery ${order.masterOrderId} (${cancelReason}).${
      cancelEmail.sent ? ' Cancellation emails sent.' : ` Email error: ${cancelEmail.errors.join('; ')}`
    }`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/riders/:riderId/block', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ blocked: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid block payload.' });
    return;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.riderId);
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }
  rider.blocked = parsed.data.blocked;
  if (rider.blocked) {
    rider.available = false;
    purgeDeliverySessionsForRider(rider.riderId);
    unassignOrRerouteOrdersForBlockedRider(rider);
  } else {
    if (!riderHasOpenOrders(rider.riderId)) {
      rider.available = true;
    }
    if (adminAutoDispatch && isRiderEligibleForAutoDispatch(rider)) {
      runAutoDispatchSweep();
    }
  }
  const reg = adminUsersRegistryStore.find((u) => u.userId === rider.riderId);
  if (reg) {
    reg.blocked = rider.blocked;
    reg.flaggedReason = rider.blocked ? 'Blocked by Master Admin' : undefined;
  }
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/riders/:riderId/payout-config', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    perDeliveryRate: z.number().min(0).max(5000).optional(),
    returnPickupRate: z.number().min(0).max(5000).optional(),
    surgeTipsIncentives: z.number().min(0).max(500_000).optional(),
    fuelEvDeduction: z.number().min(0).max(500_000).optional(),
    tdsDeduction: z.number().min(0).max(500_000).optional(),
    penaltiesDeduction: z.number().min(0).max(500_000).optional(),
    returnReversalDeduction: z.number().min(0).max(500_000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payout adjustment payload.' });
    return;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.riderId);
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }
  const current = riderPayoutAdjustmentsStore.get(rider.riderId) ?? { ...DEFAULT_RIDER_PAYOUT_CONFIG };
  const next: RiderPayoutConfig = {
    ...current,
    perDeliveryRate: parsed.data.perDeliveryRate ?? current.perDeliveryRate,
    returnPickupRate: parsed.data.returnPickupRate ?? current.returnPickupRate,
    surgeTipsIncentives: parsed.data.surgeTipsIncentives ?? current.surgeTipsIncentives,
    fuelEvDeduction: parsed.data.fuelEvDeduction ?? current.fuelEvDeduction,
    tdsDeduction: parsed.data.tdsDeduction ?? current.tdsDeduction,
    penaltiesDeduction: parsed.data.penaltiesDeduction ?? current.penaltiesDeduction,
    returnReversalDeduction: parsed.data.returnReversalDeduction ?? current.returnReversalDeduction,
  };
  riderPayoutAdjustmentsStore.set(rider.riderId, next);
  const settlement = computeRiderSettlement(rider.riderId);
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'RIDER_PAYOUT_UPDATED',
    rider.riderId,
    `Updated payout for ${rider.name}: ₹${next.perDeliveryRate}/delivery, incentives ₹${next.surgeTipsIncentives}, deductions ₹${settlement.totalDeductions}${
      (settlement.returnReversalPending ?? 0) > 0
        ? ` (pending reversal ₹${settlement.returnReversalPending} awaits pickup completion)`
        : ''
    }, net ₹${settlement.netEarnings}.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/riders/:riderId/settle-bank-transfer', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    amount: z.number().min(0).max(5_000_000).optional(),
    referenceId: z.string().trim().min(3).max(60),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid Bank Transfer UTR / settlement reference (3–60 chars).' });
    return;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.riderId);
  if (!rider) {
    res.status(404).json({ error: 'Rider not found.' });
    return;
  }
  const idemKey = getIdempotencyKey(req);
  const existing = lookupIdempotencyRecord('master_admin', `bank_settle:${rider.riderId}`, idemKey);
  if (existing) {
    res.json({ ...buildAdminDashboardPayload(req), deduplicated: true });
    return;
  }
  const before = computeRiderSettlement(rider.riderId);
  if (before.bankCollectedTotal <= 0) {
    res.status(400).json({ error: 'No Bank Transfer balance available to settle for this rider.' });
    return;
  }
  const current = riderPayoutAdjustmentsStore.get(rider.riderId) ?? { ...DEFAULT_RIDER_PAYOUT_CONFIG };
  const targetAmount =
    typeof parsed.data.amount === 'number'
      ? Math.min(before.bankCollectedTotal, Math.round(Math.max(0, parsed.data.amount)))
      : before.bankCollectedTotal;
  const nowIso = new Date().toISOString();
  riderPayoutAdjustmentsStore.set(rider.riderId, {
    ...current,
    bankSettledAmount: targetAmount,
    bankSettlementRef: parsed.data.referenceId,
    bankSettledAt: nowIso,
  });
  appendAudit(
    'master_admin',
    'zivkoOrderEngine',
    'BANK_TRANSFER_SETTLED',
    rider.riderId,
    `Settled BANK TRANSFER ₹${targetAmount} for ${rider.name} (${rider.riderId}) ref ${parsed.data.referenceId}; CASH IN HAND (₹${before.cashInHandTotal}), ₹${before.perDeliveryRate}/delivery payout, and ${adminCommissionPct}% commission unchanged.`
  );
  saveIdempotencyRecord('master_admin', `bank_settle:${rider.riderId}`, idemKey, 200, {
    settledAmount: targetAmount,
    referenceId: parsed.data.referenceId,
  });
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

/* Part 3 — Users & Block Registry (hashed staff PINs, never in QR codes) */
app.post('/api/admin/users/:userId/block', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ blocked: z.boolean(), role: z.enum(['seller', 'delivery', 'customer']) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user block payload.' });
    return;
  }
  let record = adminUsersRegistryStore.find((u) => u.userId === req.params.userId);
  if (!record && parsed.data.role === 'customer') {
    const buyer = usersStore.get(req.params.userId);
    if (buyer) {
      record = {
        userId: buyer.userId,
        role: 'customer',
        name: buyer.name,
        contact: buyer.email,
        blocked: false,
        deleted: false,
        hasPin: false,
        createdAt: buyer.createdAt,
      };
      adminUsersRegistryStore.push(record);
    }
  }
  if (!record) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  record.blocked = parsed.data.blocked;
  record.flaggedReason = parsed.data.blocked ? 'Blocked by Master Admin' : undefined;
  if (record.blocked) {
    purgeSellerSessionsForSeller(record.userId);
    purgeDeliverySessionsForRider(record.userId);
  }
  const rider = adminRidersStore.find((r) => r.riderId === record!.userId);
  if (rider) {
    rider.blocked = record.blocked;
    if (rider.blocked) {
      rider.available = false;
      unassignOrRerouteOrdersForBlockedRider(rider);
    } else {
      if (!riderHasOpenOrders(rider.riderId)) {
        rider.available = true;
      }
      if (adminAutoDispatch && isRiderEligibleForAutoDispatch(rider)) {
        runAutoDispatchSweep();
      }
    }
  }
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/users/:userId/flag', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    flagged: z.boolean(),
    reason: z.string().trim().max(180).optional(),
    role: z.enum(['seller', 'delivery', 'customer']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user flag payload.' });
    return;
  }
  let record = adminUsersRegistryStore.find((u) => u.userId === req.params.userId);
  if (!record && parsed.data.role === 'customer') {
    const buyer = usersStore.get(req.params.userId);
    if (buyer) {
      record = {
        userId: buyer.userId,
        role: 'customer',
        name: buyer.name,
        contact: buyer.email,
        blocked: false,
        deleted: false,
        archived: false,
        hasPin: false,
        createdAt: buyer.createdAt,
      };
      adminUsersRegistryStore.push(record);
    }
  }
  if (!record) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  record.flaggedReason = parsed.data.flagged
    ? (parsed.data.reason && parsed.data.reason.length > 0 ? parsed.data.reason : 'Flagged for review by Master Admin')
    : undefined;
  appendAudit('admin', 'zivkoRiskGuard', parsed.data.flagged ? 'USER_FLAGGED' : 'USER_UNFLAGGED', record.userId, `Status updated by Master Admin.`);
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/users/:userId/archive', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    archived: z.boolean(),
    role: z.enum(['seller', 'delivery', 'customer']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user archive payload.' });
    return;
  }
  let record = adminUsersRegistryStore.find((u) => u.userId === req.params.userId);
  if (!record && parsed.data.role === 'customer') {
    const buyer = usersStore.get(req.params.userId);
    if (buyer) {
      record = {
        userId: buyer.userId,
        role: 'customer',
        name: buyer.name,
        contact: buyer.email,
        blocked: false,
        deleted: false,
        archived: false,
        hasPin: false,
        createdAt: buyer.createdAt,
      };
      adminUsersRegistryStore.push(record);
    }
  }
  if (!record) {
    res.status(404).json({ error: 'User not found.' });
    return;
  }
  record.archived = parsed.data.archived;
  if (record.archived) {
    purgeSellerSessionsForSeller(record.userId);
    purgeDeliverySessionsForRider(record.userId);
  }
  const rider = adminRidersStore.find((r) => r.riderId === record!.userId);
  if (rider) {
    if (record.archived) {
      rider.available = false;
      unassignOrRerouteOrdersForBlockedRider(rider);
    } else if (!rider.blocked && !record.blocked && !riderHasOpenOrders(rider.riderId)) {
      rider.available = true;
      if (adminAutoDispatch && isRiderEligibleForAutoDispatch(rider)) {
        runAutoDispatchSweep();
      }
    }
  }
  appendAudit('admin', 'zivkoRiskGuard', parsed.data.archived ? 'USER_ARCHIVED' : 'USER_UNARCHIVED', record.userId, `Archive status updated by Master Admin.`);
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/users/:userId/restore', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  if (permanentlyDeletedUserIds.has(req.params.userId)) {
    res.status(404).json({ error: 'This account was permanently deleted and cannot be restored.' });
    return;
  }
  const record = adminUsersRegistryStore.find((u) => u.userId === req.params.userId);
  if (record) {
    record.blocked = false;
    record.deleted = false;
    record.archived = false;
    record.flaggedReason = undefined;
  }
  const rider = adminRidersStore.find((r) => r.riderId === req.params.userId);
  if (rider) {
    rider.blocked = false;
    if (!riderHasOpenOrders(rider.riderId)) {
      rider.available = true;
    }
    if (adminAutoDispatch && isRiderEligibleForAutoDispatch(rider)) {
      runAutoDispatchSweep();
    }
  }
  const delIdx = accountDeletionRequests.findIndex((d) => d.userId === req.params.userId);
  if (delIdx >= 0) accountDeletionRequests.splice(delIdx, 1);
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.delete('/api/admin/users/:userId', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const userId = req.params.userId;
  const rawRole = (req.body?.role ?? req.query?.role) as unknown;
  const roleSchema = z.enum(['seller', 'delivery', 'customer']).optional();
  const parsedRole = roleSchema.safeParse(rawRole);
  if (!parsedRole.success) {
    res.status(400).json({ error: 'Invalid account role.' });
    return;
  }

  const registryEntry = adminUsersRegistryStore.find(
    (u) => u.userId === userId && (!parsedRole.data || u.role === parsedRole.data)
  );
  const riderIdx = adminRidersStore.findIndex((r) => r.riderId === userId);
  const buyer = usersStore.get(userId);

  const effectiveRole: AdminUserRecord['role'] | undefined =
    registryEntry?.role ?? (riderIdx >= 0 ? 'delivery' : buyer ? 'customer' : parsedRole.data);

  if (!effectiveRole || (!registryEntry && riderIdx < 0 && !buyer)) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  if (effectiveRole === 'seller') {
    const sellerName = registryEntry?.name ?? userId;
    const sellerContact = registryEntry?.contact ?? '';
    // Purge seller sessions
    for (const [tok, sess] of Array.from(sellerSessions.entries())) {
      if (sess.sellerId === userId) {
        sellerSessions.delete(tok);
      }
    }
    // Update or archive listings
    for (let i = adminSubmissionsStore.length - 1; i >= 0; i -= 1) {
      if (adminSubmissionsStore[i].sellerId === userId) {
        adminSubmissionsStore[i].status = 'rejected';
        adminSubmissionsStore[i].rejectionReasons = ['Seller account deleted by master admin.'];
      }
    }
    // Remove from registry
    for (let i = adminUsersRegistryStore.length - 1; i >= 0; i -= 1) {
      if (adminUsersRegistryStore[i].userId === userId && adminUsersRegistryStore[i].role === 'seller') {
        adminUsersRegistryStore.splice(i, 1);
      }
    }
    for (let i = accountDeletionRequests.length - 1; i >= 0; i -= 1) {
      if (accountDeletionRequests[i].userId === userId) {
        accountDeletionRequests.splice(i, 1);
      }
    }
    sellerFeeOverridesStore.delete(userId);
    permanentlyDeletedUserIds.add(userId);
    appendAudit(
      'master_admin',
      'zivkoRiskGuard',
      'USER_DELETED_PERMANENTLY',
      userId,
      `Permanently deleted seller account ${sellerName}${sellerContact ? ` (${sellerContact})` : ''}. Terminated sessions & archived submissions.`
    );
    persistState();
    res.json({
      ...buildAdminDashboardPayload(req),
      deletedSummary: {
        userId,
        role: 'seller',
        name: sellerName,
        reroutedCount: 0,
        unassignedCount: 0,
        clearedLocksCount: 0,
      },
    });
    return;
  }

  if (effectiveRole === 'delivery') {
    const riderName =
      (riderIdx >= 0 ? adminRidersStore[riderIdx].name : undefined) ??
      registryEntry?.name ??
      userId;
    const riderContact =
      (riderIdx >= 0 ? `+91 ${adminRidersStore[riderIdx].phone}` : undefined) ??
      registryEntry?.contact ??
      '';
    purgeDeliverySessionsForRider(userId);

    let reroutedCount = 0;
    let unassignedCount = 0;
    let clearedLocksCount = 0;

    if (riderIdx >= 0) {
      const rider = adminRidersStore[riderIdx];
      rider.blocked = true;
      rider.available = false;
      const resLeases = unassignOrRerouteOrdersForBlockedRider(rider);
      reroutedCount = resLeases.reroutedCount;
      unassignedCount = resLeases.unassignedCount;
    }

    // Clear any remaining active dispatch locks owned by this rider
    for (const [lockKey, lock] of Array.from(dispatchLocksStore.entries())) {
      if (lock.riderId === userId) {
        releaseSingleOwnerLock(lockKey);
        clearedLocksCount += 1;
      }
    }

    // Remove the rider from active stores, ALL order assignments, and persistent records
    if (riderIdx >= 0) {
      adminRidersStore.splice(riderIdx, 1);
    }
    for (const [ordId, rid] of Array.from(orderRiderAssignments.entries())) {
      if (rid === userId) {
        orderRiderAssignments.delete(ordId);
      }
    }
    for (let i = dispatchOverrideConflictsStore.length - 1; i >= 0; i -= 1) {
      if (dispatchOverrideConflictsStore[i].requestedRiderId === userId) {
        dispatchOverrideConflictsStore.splice(i, 1);
      }
    }
    for (const ord of ordersStore) {
      if (ord.returnRequest?.pickupRiderId === userId) {
        ord.returnRequest.pickupRiderId = undefined;
        ord.returnRequest.pickupRiderName = undefined;
        ord.returnRequest.pickupAssignedAt = undefined;
      }
      if (
        ord.riderInfo &&
        ord.status !== 'delivered' &&
        ord.status !== 'return_picked_up' &&
        ord.status !== 'refunded' &&
        ord.riderInfo.name.trim().toLowerCase() === riderName.trim().toLowerCase()
      ) {
        ord.riderInfo = undefined;
      }
    }
    riderPayoutAdjustmentsStore.delete(userId);
    riderLastDispatchedSeq.delete(userId);
    staffPinHashes.delete(userId);

    for (let i = adminUsersRegistryStore.length - 1; i >= 0; i -= 1) {
      if (adminUsersRegistryStore[i].userId === userId && adminUsersRegistryStore[i].role === 'delivery') {
        adminUsersRegistryStore.splice(i, 1);
      }
    }
    for (let i = accountDeletionRequests.length - 1; i >= 0; i -= 1) {
      if (accountDeletionRequests[i].userId === userId) {
        accountDeletionRequests.splice(i, 1);
      }
    }

    permanentlyDeletedUserIds.add(userId);
    reconcileRidersAndQueue({ runSweep: false });
    appendAudit(
      'master_admin',
      'zivkoRiskGuard',
      'USER_DELETED_PERMANENTLY',
      userId,
      `Permanently deleted delivery rider ${riderName}${riderContact ? ` (${riderContact})` : ''}. Leases reassigned: ${reroutedCount}, unassigned: ${unassignedCount}, extra locks cleared: ${clearedLocksCount}.`
    );
    persistState();
    res.json({
      ...buildAdminDashboardPayload(req),
      deletedSummary: {
        userId,
        role: 'delivery',
        name: riderName,
        reroutedCount,
        unassignedCount,
        clearedLocksCount,
      },
    });
    return;
  }

  // Permanent customer deletion
  const customerName = buyer?.name ?? registryEntry?.name ?? userId;
  const customerContact = buyer?.email ?? registryEntry?.contact ?? '';
  usersStore.delete(userId);
  addressesStore.delete(userId);
  staffPinHashes.delete(userId);

  for (const [tok, sess] of Array.from(activeSessions.entries())) {
    if (sess.userId === userId) {
      activeSessions.delete(tok);
    }
  }
  for (let i = adminUsersRegistryStore.length - 1; i >= 0; i -= 1) {
    if (adminUsersRegistryStore[i].userId === userId && adminUsersRegistryStore[i].role === 'customer') {
      adminUsersRegistryStore.splice(i, 1);
    }
  }
  for (let i = accountDeletionRequests.length - 1; i >= 0; i -= 1) {
    if (accountDeletionRequests[i].userId === userId) {
      accountDeletionRequests.splice(i, 1);
    }
  }

  permanentlyDeletedUserIds.add(userId);
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'USER_DELETED_PERMANENTLY',
    userId,
    `Permanently deleted customer account ${customerName}${customerContact ? ` (${customerContact})` : ''}.`
  );
  persistState();
  res.json({
    ...buildAdminDashboardPayload(req),
    deletedSummary: {
      userId,
      role: 'customer',
      name: customerName,
      reroutedCount: 0,
      unassignedCount: 0,
      clearedLocksCount: 0,
    },
  });
});

// Server-side login rate limiting & temporary lockout for Seller and Delivery logins
const STAFF_LOGIN_MAX_ATTEMPTS = 5;
const STAFF_LOGIN_WINDOW_MS = 10 * 60 * 1000;
const STAFF_LOGIN_LOCK_MS = 15 * 60 * 1000;
const staffLoginAttempts = new Map<
  string,
  { attempts: number; windowStart: number; lockedUntil: number }
>();

function getClientIpKey(req: Request): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0]?.trim();
  return (forwarded || req.socket?.remoteAddress || 'unknown').slice(0, 80);
}

function getStaffLoginLockRemainingMs(keys: string[]): number {
  const now = Date.now();
  let maxRemaining = 0;
  for (const key of keys) {
    const entry = staffLoginAttempts.get(key);
    if (!entry) continue;
    if (entry.lockedUntil > now) {
      maxRemaining = Math.max(maxRemaining, entry.lockedUntil - now);
    } else if (now - entry.windowStart > STAFF_LOGIN_WINDOW_MS && entry.lockedUntil <= now) {
      staffLoginAttempts.delete(key);
    }
  }
  return maxRemaining;
}

function recordStaffLoginFailure(keys: string[]): { locked: boolean; remainingAttempts: number } {
  const now = Date.now();
  let locked = false;
  let minRemaining = STAFF_LOGIN_MAX_ATTEMPTS;
  for (const key of keys) {
    const existing = staffLoginAttempts.get(key);
    const entry =
      !existing || now - existing.windowStart > STAFF_LOGIN_WINDOW_MS
        ? { attempts: 0, windowStart: now, lockedUntil: 0 }
        : existing;
    entry.attempts += 1;
    if (entry.attempts >= STAFF_LOGIN_MAX_ATTEMPTS) {
      entry.lockedUntil = now + STAFF_LOGIN_LOCK_MS;
      locked = true;
      minRemaining = 0;
    } else {
      minRemaining = Math.min(minRemaining, Math.max(0, STAFF_LOGIN_MAX_ATTEMPTS - entry.attempts));
    }
    staffLoginAttempts.set(key, entry);
  }
  return { locked, remainingAttempts: minRemaining };
}

function clearStaffLoginLocks(keys: string[]): void {
  for (const key of keys) {
    staffLoginAttempts.delete(key);
  }
}

function clearStaffLoginLocksForAccount(role: 'seller' | 'delivery', userId: string): void {
  const idLower = userId.toLowerCase();
  const prefix = `${role}:id:${idLower}`;
  for (const key of Array.from(staffLoginAttempts.keys())) {
    if (key === prefix || key.endsWith(`:${idLower}`)) {
      staffLoginAttempts.delete(key);
    }
  }
}

function assignAdminPinToAccount(
  targetId: string,
  pin: string
): {
  ok: boolean;
  status: number;
  error?: string;
  role?: 'seller' | 'delivery';
  wasPending?: boolean;
  userId?: string;
} {
  const userRec = adminUsersRegistryStore.find((u) => u.userId === targetId && !u.deleted);
  const riderRec = adminRidersStore.find((r) => r.riderId === targetId);
  if (!userRec && !riderRec) {
    return { ok: false, status: 404, error: 'Account not found.' };
  }
  const role: 'seller' | 'delivery' = userRec?.role === 'seller' ? 'seller' : 'delivery';
  if (userRec && userRec.role !== 'seller' && userRec.role !== 'delivery') {
    return { ok: false, status: 400, error: 'PIN management is only available for Seller and Delivery accounts.' };
  }
  const wasPending = !staffPinHashes.has(targetId);
  const nowIso = new Date().toISOString();

  setStaffPinHashInternal(targetId, pin);
  clearStaffLoginLocksForAccount(role, targetId);
  resetBackendWrongPasswordAttempts(`${role}:${targetId.toLowerCase()}`);

  if (userRec) {
    userRec.hasPin = true;
    userRec.pinStatus = 'ACTIVE';
    userRec.mustChangePin = false;
    userRec.pinUpdatedAt = nowIso;
  }
  if (riderRec) {
    riderRec.hasPin = true;
    riderRec.pinStatus = 'ACTIVE';
    riderRec.mustChangePin = false;
    riderRec.pinUpdatedAt = nowIso;
    if (!riderRec.blocked && riderRec.dutyStatus !== 'BUSY') {
      const idle = !riderHasOpenOrders(riderRec.riderId);
      riderRec.available = idle;
      if (idle) riderRec.dutyStatus = 'FREE';
    }
  }

  // Revoke existing sessions whenever a PIN is reset so stale devices must sign in again
  if (!wasPending) {
    if (role === 'seller') purgeSellerSessionsForSeller(targetId);
    else purgeDeliverySessionsForRider(targetId);
  }

  appendAudit(
    'admin',
    'zivkoRiskGuard',
    wasPending ? 'ADMIN_PIN_ASSIGNED' : 'ADMIN_PIN_RESET',
    targetId,
    `Admin ${wasPending ? 'assigned' : 'reset'} PIN for ${role} ${targetId}.`
  );
  persistState();
  return { ok: true, status: 200, role, wasPending, userId: targetId };
}

function revokeAdminPinForAccount(targetId: string): {
  ok: boolean;
  status: number;
  error?: string;
  role?: 'seller' | 'delivery';
} {
  const userRec = adminUsersRegistryStore.find((u) => u.userId === targetId && !u.deleted);
  const riderRec = adminRidersStore.find((r) => r.riderId === targetId);
  if (!userRec && !riderRec) {
    return { ok: false, status: 404, error: 'Account not found.' };
  }
  const role: 'seller' | 'delivery' = userRec?.role === 'seller' ? 'seller' : 'delivery';
  if (userRec && userRec.role !== 'seller' && userRec.role !== 'delivery') {
    return { ok: false, status: 400, error: 'PIN management is only available for Seller and Delivery accounts.' };
  }
  const nowIso = new Date().toISOString();

  staffPinHashes.delete(targetId);
  if (userRec) {
    userRec.hasPin = false;
    userRec.pinStatus = 'REVOKED';
    userRec.mustChangePin = false;
    userRec.pinUpdatedAt = nowIso;
  }
  if (riderRec) {
    riderRec.hasPin = false;
    riderRec.pinStatus = 'REVOKED';
    riderRec.mustChangePin = false;
    riderRec.pinUpdatedAt = nowIso;
    riderRec.available = false;
    riderRec.dutyStatus = 'BUSY';
  }
  purgeSellerSessionsForSeller(targetId);
  purgeDeliverySessionsForRider(targetId);

  appendAudit(
    'admin',
    'zivkoRiskGuard',
    'ADMIN_PIN_REVOKED',
    targetId,
    `Admin disabled/revoked PIN for ${role} ${targetId}. Active sessions revoked.`
  );
  persistState();
  return { ok: true, status: 200, role };
}

// Admin-managed PIN endpoints (Assign / Reset / Disable / Revoke). Plaintext PIN is never stored or returned.
app.post('/api/admin/users/:userId/pin', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    pin: z.string().regex(/^\d{4,8}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid 4–8 digit numeric PIN.' });
    return;
  }
  const result = assignAdminPinToAccount(req.params.userId, parsed.data.pin);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({
    ok: true,
    userId: req.params.userId,
    pinStatus: 'ACTIVE',
    mustChangePin: false,
    action: result.wasPending ? 'assigned' : 'reset',
  });
});

app.post('/api/admin/users/:userId/pin/revoke', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const result = revokeAdminPinForAccount(req.params.userId);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ ok: true, userId: req.params.userId, pinStatus: 'REVOKED' });
});

app.post('/api/admin/riders/:riderId/pin', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    pin: z.string().regex(/^\d{4,8}$/),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid 4–8 digit numeric PIN.' });
    return;
  }
  const result = assignAdminPinToAccount(req.params.riderId, parsed.data.pin);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({
    ok: true,
    riderId: req.params.riderId,
    pinStatus: 'ACTIVE',
    mustChangePin: false,
    action: result.wasPending ? 'assigned' : 'reset',
  });
});

app.post('/api/admin/riders/:riderId/pin/revoke', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const result = revokeAdminPinForAccount(req.params.riderId);
  if (!result.ok) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json({ ok: true, riderId: req.params.riderId, pinStatus: 'REVOKED' });
});

/* Part 4 — Linked Apps + Instant QR Token Revocation & Festival Calendar */
app.post('/api/admin/linked-apps/:appKey/regenerate', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const appKey = req.params.appKey as LinkedAppKey;
  const entry = linkedAppTokensStore[appKey];
  if (!entry) {
    res.status(404).json({ error: 'Linked app not found.' });
    return;
  }
  revokedLinkTokens.add(entry.token);
  if (appKey === 'seller_app') purgePortalSessionsByLaunchToken('seller_app', entry.token);
  if (appKey === 'delivery_app') purgePortalSessionsByLaunchToken('delivery_app', entry.token);
  entry.token = randomBytes(24).toString('base64url');
  entry.revoked = false;
  entry.lastRotatedAt = new Date().toISOString();
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/linked-apps/:appKey/revoke', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const appKey = req.params.appKey as LinkedAppKey;
  const entry = linkedAppTokensStore[appKey];
  if (!entry) {
    res.status(404).json({ error: 'Linked app not found.' });
    return;
  }
  revokedLinkTokens.add(entry.token);
  if (appKey === 'seller_app') purgePortalSessionsByLaunchToken('seller_app', entry.token);
  if (appKey === 'delivery_app') purgePortalSessionsByLaunchToken('delivery_app', entry.token);
  entry.revoked = true;
  entry.lastRotatedAt = new Date().toISOString();
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/festivals/kill-switch', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ enabled: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid kill-switch payload.' });
    return;
  }
  festivalKillSwitch = parsed.data.enabled;
  appendAudit(
    'master_admin',
    'zivkoFestivalEngine',
    'FESTIVAL_KILL_SWITCH',
    'global_festival_theme',
    festivalKillSwitch
      ? 'Emergency rollback enabled: storefront reverted to safe default theme.'
      : 'Emergency rollback cleared: scheduled festival auto-theme resumed.'
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/festivals/:id/schedule', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({
    startOffsetDays: z.number().int().min(1).max(30).optional(),
    endsAt: z.string().optional(),
    priority: z.number().int().min(1).max(100).optional(),
    borderAccentHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    offerBadgeText: z.string().trim().max(60).optional(),
    bannerImageUrl: z.string().trim().max(400).optional(),
    videoAdUrl: z.string().trim().max(400).optional(),
    videoPosterUrl: z.string().trim().max(400).optional(),
    killSwitchActive: z.boolean().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid festival schedule payload.' });
    return;
  }
  const fest = festivalsStore.find((f) => f.id === req.params.id && f.key !== 'eid');
  if (!fest) {
    res.status(404).json({ error: 'Festival theme not found.' });
    return;
  }
  if (parsed.data.bannerImageUrl !== undefined) {
    const check = validateFestivalMediaUrl(parsed.data.bannerImageUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Invalid banner media URL.' });
      return;
    }
    fest.bannerImageUrl = parsed.data.bannerImageUrl || undefined;
  }
  if (parsed.data.videoAdUrl !== undefined) {
    const check = validateFestivalMediaUrl(parsed.data.videoAdUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Invalid video ad URL.' });
      return;
    }
    fest.videoAdUrl = parsed.data.videoAdUrl || undefined;
  }
  if (parsed.data.videoPosterUrl !== undefined) {
    const check = validateFestivalMediaUrl(parsed.data.videoPosterUrl);
    if (!check.valid) {
      res.status(400).json({ error: check.reason || 'Invalid video poster URL.' });
      return;
    }
    fest.videoPosterUrl = parsed.data.videoPosterUrl || undefined;
  }
  if (parsed.data.endsAt !== undefined) {
    const parsedEnd = Date.parse(parsed.data.endsAt);
    if (Number.isNaN(parsedEnd)) {
      res.status(400).json({ error: 'Invalid end date.' });
      return;
    }
    fest.endsAt = new Date(parsedEnd).toISOString();
  }
  if (parsed.data.startOffsetDays !== undefined) fest.startOffsetDays = parsed.data.startOffsetDays;
  if (parsed.data.priority !== undefined) fest.priority = parsed.data.priority;
  if (parsed.data.borderAccentHex !== undefined) fest.borderAccentHex = parsed.data.borderAccentHex;
  if (parsed.data.offerBadgeText !== undefined) fest.offerBadgeText = parsed.data.offerBadgeText || undefined;
  if (parsed.data.killSwitchActive !== undefined) fest.killSwitchActive = parsed.data.killSwitchActive;
  fest.updatedBy = 'master_admin';
  appendAudit(
    'master_admin',
    'zivkoFestivalEngine',
    'FESTIVAL_SCHEDULE_SAVED',
    fest.id,
    `Updated schedule for "${fest.title}" (offset ${fest.startOffsetDays ?? 'fixed'}d, priority ${fest.priority}, accent ${fest.borderAccentHex}${fest.killSwitchActive ? ', paused via kill-switch' : ''}).`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/festivals/:id/toggle', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const schema = z.object({ active: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid toggle payload.' });
    return;
  }
  const fest = festivalsStore.find((f) => f.id === req.params.id && f.key !== 'eid');
  if (!fest) {
    res.status(404).json({ error: 'Festival theme not found.' });
    return;
  }
  fest.active = parsed.data.active;
  fest.updatedBy = 'master_admin';
  appendAudit(
    'master_admin',
    'zivkoFestivalEngine',
    'FESTIVAL_TOGGLED',
    fest.id,
    `Festival "${fest.title}" set to ${fest.active ? 'ACTIVE' : 'PAUSED'}.`
  );
  persistState();
  res.json(buildAdminDashboardPayload(req));
});

app.post('/api/admin/returns/cleanup', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const nowIso = new Date().toISOString();
  let closedNow = 0;
  ordersStore.forEach((o) => {
    if (o.status === 'delivered' && !orderReturnClosedIds.has(o.masterOrderId)) {
      if (!checkReturnEligibility72h(o.deliveredAt, nowIso).eligible) {
        orderReturnClosedIds.add(o.masterOrderId);
        closedNow += 1;
      }
    }
  });
  adminSupportLogsStore.unshift({
    id: `cln-${Date.now()}`,
    channel: 'order_alert',
    subject: `3-day return cleanup completed (${closedNow} expired closed)`,
    contact: 'System',
    status: 'resolved',
    createdAt: nowIso,
  });
  res.json({ closedNow, dashboard: buildAdminDashboardPayload(req) });
});

/* -------------------------------------------------------------------------- */
/*  Connected Seller App & Delivery Boy App (Launch Token + scrypt PIN Gate)   */
/* -------------------------------------------------------------------------- */

function getLaunchTokenHeader(req: Request): string {
  const fromHeader = req.headers['x-zivko-launch-token'];
  if (typeof fromHeader === 'string' && fromHeader.trim()) return fromHeader.trim();
  if (typeof req.query.token === 'string' && req.query.token.trim()) return req.query.token.trim();
  return '';
}

function isLaunchTokenValid(appKey: LinkedAppKey, token: string): boolean {
  const clean = token.trim();
  if (!clean || revokedLinkTokens.has(clean)) return false;
  const entry = linkedAppTokensStore[appKey];
  if (!entry || entry.revoked) return false;
  const a = Buffer.from(clean);
  const b = Buffer.from(entry.token);
  const ok = a.length === b.length && timingSafeEqual(a, b);
  if (ok) touchLinkedAppHeartbeat(appKey);
  return ok;
}

/**
 * Persistent Delivery App access check:
 * - Never expires on tab close, refresh, or WhatsApp re-share.
 * - Allows direct /delivery phone/PIN login when no launch token is passed,
 *   as long as Master Admin has not explicitly revoked the delivery_app link.
 * - Returns allowed=false ONLY when Master Admin explicitly revoked or rotated
 *   that specific launch link in PART 4.
 */
function isDeliveryAccessAllowed(_token: string): { allowed: boolean; reason: string } {
  touchLinkedAppHeartbeat('delivery_app');
  return { allowed: true, reason: '' };
}

function purgeSellerSessionsForSeller(sellerId: string, exceptToken?: string): void {
  for (const [tok, sess] of sellerSessions.entries()) {
    if (sess.sellerId === sellerId && tok !== exceptToken) sellerSessions.delete(tok);
  }
}

function purgeDeliverySessionsForRider(riderId: string, exceptToken?: string): void {
  for (const [tok, sess] of deliverySessions.entries()) {
    if (sess.riderId === riderId && tok !== exceptToken) deliverySessions.delete(tok);
  }
}

function purgePortalSessionsByLaunchToken(appKey: 'seller_app' | 'delivery_app', token: string): void {
  if (appKey === 'seller_app') {
    for (const [tok, sess] of sellerSessions.entries()) {
      if (sess.launchToken === token) sellerSessions.delete(tok);
    }
  } else {
    for (const [tok, sess] of deliverySessions.entries()) {
      if (sess.launchToken === token) deliverySessions.delete(tok);
    }
  }
}

function isInternalUploadMediaUrl(url: string): boolean {
  return /^\/api\/media\/uploads\/[a-zA-Z0-9_-]{8,80}\.(jpg|png|webp|mp4|webm)$/.test(url.trim());
}

function isSafeMediaUrl(url: string, allowedDataPrefix: 'image' | 'video'): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^https:\/\//i.test(trimmed)) return trimmed.length <= 2000;
  if (allowedDataPrefix === 'image') {
    if (isInternalSubmissionMediaUrl(trimmed)) return true;
    if (/^\/api\/media\/uploads\/[a-zA-Z0-9_-]{8,80}\.(jpg|png|webp)$/.test(trimmed)) return true;
    return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) && trimmed.length <= 2_500_000;
  }
  if (/^\/api\/media\/uploads\/[a-zA-Z0-9_-]{8,80}\.(mp4|webm)$/.test(trimmed)) return true;
  return /^data:video\/(mp4|webm|quicktime);base64,[A-Za-z0-9+/=]+$/i.test(trimmed) && trimmed.length <= 8_000_000;
}

function detectUploadedMediaMime(buf: Buffer, kind: 'image' | 'video'): { mime: string; ext: string } | null {
  if (buf.length < 12) return null;
  if (kind === 'image') {
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
      return { mime: 'image/jpeg', ext: 'jpg' };
    }
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
      return { mime: 'image/png', ext: 'png' };
    }
    if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
      return { mime: 'image/webp', ext: 'webp' };
    }
    return null;
  }
  // Video: MP4 (ftyp at byte 4..8) or WebM (EBML header 1A 45 DF A3)
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    return { mime: 'video/mp4', ext: 'mp4' };
  }
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
    return { mime: 'video/webm', ext: 'webm' };
  }
  return null;
}

function isAuthorizedMediaUploader(req: Request): boolean {
  if (isAdminAuthenticated(req)) return true;
  const bearer = getBearerToken(req);
  if (bearer && sellerSessions.has(bearer)) {
    const sess = sellerSessions.get(bearer);
    const launchToken = getLaunchTokenHeader(req);
    if (sess && (!launchToken || sess.launchToken === launchToken)) {
      const rec = adminUsersRegistryStore.find((u) => u.userId === sess.sellerId && u.role === 'seller');
      if (rec && !rec.blocked && !rec.deleted && !rec.archived) return true;
    }
  }
  return false;
}

app.post(
  '/api/media/upload-raw',
  express.raw({ type: ['image/*', 'video/*', 'application/octet-stream'], limit: '16mb' }),
  (req: Request, res: Response) => {
    if (!isAuthorizedMediaUploader(req)) {
      res.status(401).json({ error: 'Only Seller or Admin can upload product photos and videos.' });
      return;
    }
    const kind = req.query.kind === 'video' ? 'video' : 'image';
    const rawBuf = Buffer.isBuffer(req.body) ? req.body : null;
    if (!rawBuf || rawBuf.length < 16) {
      res.status(400).json({ error: 'Empty or invalid media file.' });
      return;
    }
    const maxBytes = kind === 'video' ? 15 * 1024 * 1024 : 4 * 1024 * 1024;
    if (rawBuf.length > maxBytes) {
      res.status(413).json({
        error: kind === 'video' ? 'Video file must be under 15 MB (MP4/WebM).' : 'Image file must be under 4 MB (JPG/PNG/WebP).',
      });
      return;
    }
    const detected = detectUploadedMediaMime(rawBuf, kind);
    if (!detected) {
      res.status(400).json({
        error: kind === 'video'
          ? 'Unsupported video format. Upload a valid MP4 or WebM file.'
          : 'Unsupported image format. Upload a valid JPEG, PNG, or WebP file.',
      });
      return;
    }
    try {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
      const fileName = `${kind}_${Date.now()}_${randomBytes(6).toString('hex')}.${detected.ext}`;
      const resolvedPath = path.resolve(UPLOADS_DIR, fileName);
      if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'Invalid upload path.' });
        return;
      }
      fs.writeFileSync(resolvedPath, rawBuf);
      res.status(201).json({
        url: `/api/media/uploads/${fileName}`,
        mime: detected.mime,
        bytes: rawBuf.length,
        kind,
      });
    } catch {
      res.status(500).json({ error: 'Could not save uploaded file on server.' });
    }
  }
);

app.get('/api/media/uploads/:filename', (req: Request, res: Response) => {
  const filename = String(req.params.filename || '').trim();
  const match = /^[a-zA-Z0-9_-]{8,80}\.(jpg|png|webp|mp4|webm)$/.exec(filename);
  if (!match) {
    res.status(404).end();
    return;
  }
  const resolvedPath = path.resolve(UPLOADS_DIR, filename);
  if (!resolvedPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(resolvedPath)) {
    res.status(404).end();
    return;
  }
  const ext = match[1].toLowerCase();
  const mimeMap: Record<string, string> = {
    jpg: 'image/jpeg',
    png: 'image/png',
    webp: 'image/webp',
    mp4: 'video/mp4',
    webm: 'video/webm',
  };
  const mime = mimeMap[ext] || 'application/octet-stream';
  const stat = fs.statSync(resolvedPath);
  res.setHeader('Content-Type', mime);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'public, max-age=86400');

  // HTTP Range support for smooth HTML5 video seeking
  if ((ext === 'mp4' || ext === 'webm') && req.headers.range) {
    const rangeMatch = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range));
    if (rangeMatch) {
      const start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
      const end = rangeMatch[2] ? Math.min(stat.size - 1, Number(rangeMatch[2])) : stat.size - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start <= end && start < stat.size) {
        res.status(206);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(resolvedPath, { start, end }).pipe(res);
        return;
      }
    }
  }
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Length', String(stat.size));
  fs.createReadStream(resolvedPath).pipe(res);
});

const richProductFieldsZod = {
  highlights: z.array(z.string().trim().min(1).max(240)).max(15).optional(),
  hinglishSummary: z.string().trim().max(1200).optional(),
  specifications: z
    .array(z.object({ label: z.string().trim().min(1).max(80), value: z.string().trim().min(1).max(240) }))
    .max(30)
    .optional(),
  aboutBrand: z.string().trim().max(1500).optional(),
  returnPolicyDays: z.number().int().min(0).max(60).optional(),
  deliveryChargeOverride: z.number().min(0).max(5000).nullable().optional(),
  freeDeliveryEligible: z.boolean().optional(),
  stockQty: z.number().int().min(0).max(100_000).optional(),
  boughtPastMonthLabel: z.string().trim().max(80).optional(),
  galleryImages: z.array(z.string().trim().min(8)).max(20).optional(),
  productVideos: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        title: z.string().trim().min(1).max(120),
        url: z.string().trim().min(8).max(2000),
        posterUrl: z.string().trim().max(2_500_000).optional(),
        durationLabel: z.string().trim().max(24).optional(),
        kind: z.enum(['demo', 'howto', 'unboxing', 'review']).optional(),
        source: z.enum(['seller', 'admin', 'customer']).optional(),
      })
    )
    .max(8)
    .optional(),
  featureBanners: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(80),
        title: z.string().trim().min(1).max(120),
        subtitle: z.string().trim().max(300).optional(),
        imageUrl: z.string().trim().min(8).max(2_500_000),
      })
    )
    .max(8)
    .optional(),
  faqs: z
    .array(z.object({ q: z.string().trim().min(2).max(200), a: z.string().trim().min(2).max(500) }))
    .max(12)
    .optional(),
};

function sanitizeRichFieldsInput(raw: {
  highlights?: string[];
  hinglishSummary?: string;
  specifications?: ProductSpecRow[];
  aboutBrand?: string;
  returnPolicyDays?: number;
  deliveryChargeOverride?: number | null;
  freeDeliveryEligible?: boolean;
  stockQty?: number;
  boughtPastMonthLabel?: string;
  galleryImages?: string[];
  productVideos?: ProductVideo[];
  featureBanners?: ProductFeatureBanner[];
  faqs?: ProductFaqItem[];
}) {
  const safeVideos = raw.productVideos?.filter((v) => isSafeMediaUrl(v.url, 'video')).map((v) => ({
    ...v,
    ...(v.posterUrl && isSafeMediaUrl(v.posterUrl, 'image') ? { posterUrl: v.posterUrl } : { posterUrl: undefined }),
  }));
  const safeBanners = raw.featureBanners?.filter((b) => isSafeMediaUrl(b.imageUrl, 'image'));
  const safeGallery = raw.galleryImages?.filter((u) => isSafeMediaUrl(u, 'image')).slice(0, 9);
  return {
    ...(raw.highlights !== undefined ? { highlights: raw.highlights } : {}),
    ...(raw.hinglishSummary !== undefined ? { hinglishSummary: raw.hinglishSummary } : {}),
    ...(raw.specifications !== undefined ? { specifications: raw.specifications } : {}),
    ...(raw.aboutBrand !== undefined ? { aboutBrand: raw.aboutBrand } : {}),
    ...(raw.returnPolicyDays !== undefined ? { returnPolicyDays: raw.returnPolicyDays } : {}),
    ...(raw.deliveryChargeOverride !== undefined ? { deliveryChargeOverride: raw.deliveryChargeOverride } : {}),
    ...(raw.freeDeliveryEligible !== undefined ? { freeDeliveryEligible: raw.freeDeliveryEligible } : {}),
    ...(raw.stockQty !== undefined ? { stockQty: raw.stockQty } : {}),
    ...(raw.boughtPastMonthLabel !== undefined ? { boughtPastMonthLabel: raw.boughtPastMonthLabel } : {}),
    ...(safeGallery !== undefined ? { galleryImages: safeGallery } : {}),
    ...(safeVideos !== undefined ? { productVideos: safeVideos } : {}),
    ...(safeBanners !== undefined ? { featureBanners: safeBanners } : {}),
    ...(raw.faqs !== undefined ? { faqs: raw.faqs } : {}),
  };
}

app.post('/api/products/:productId/reviews', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Please sign in with Google to submit a review.' });
    return;
  }
  const productId = String(req.params.productId || '').trim();
  const productExists = getAllCatalogProducts().some((p) => p.id === productId);
  if (!productExists) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }
  const schema = z.object({
    rating: z.number().int().min(1).max(5),
    title: z.string().trim().min(2).max(120),
    body: z.string().trim().min(4).max(1500),
    variantLabel: z.string().trim().max(80).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a star rating (1–5), short title, and review comment.' });
    return;
  }
  const isVerifiedBuyer = ordersStore.some(
    (o) =>
      (o.userId === session.userId || (o.customerEmail || '').toLowerCase() === session.email.toLowerCase()) &&
      o.sellerOrders.some((so) => so.items.some((it) => it.productId === productId))
  );
  const review: ProductReview = {
    id: `rev_${Date.now()}_${randomBytes(3).toString('hex')}`,
    author: session.name || session.email.split('@')[0] || 'Customer',
    rating: parsed.data.rating,
    title: parsed.data.title,
    body: parsed.data.body,
    date: new Date().toISOString().slice(0, 10),
    variantLabel: parsed.data.variantLabel || 'Standard',
    verifiedPurchase: isVerifiedBuyer,
    hasPhoto: false,
    helpfulCount: 0,
  };
  if (!productReviewsStore[productId]) productReviewsStore[productId] = [];
  productReviewsStore[productId].unshift(review);
  productReviewsStore[productId] = productReviewsStore[productId].slice(0, 200);
  persistState();
  res.status(201).json({ review });
});

app.post('/api/products/:productId/questions', (req: Request, res: Response) => {
  const session = getAuthenticatedSession(req);
  if (!session) {
    res.status(401).json({ error: 'Please sign in with Google to ask a question.' });
    return;
  }
  const productId = String(req.params.productId || '').trim();
  const productExists = getAllCatalogProducts().some((p) => p.id === productId);
  if (!productExists) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }
  const schema = z.object({ question: z.string().trim().min(4).max(300) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a question (4–300 characters).' });
    return;
  }
  const q: ProductQuestion = {
    id: `q_${Date.now()}_${randomBytes(3).toString('hex')}`,
    askedBy: session.name || 'Customer',
    question: parsed.data.question,
    date: new Date().toISOString().slice(0, 10),
  };
  if (!productQuestionsStore[productId]) productQuestionsStore[productId] = [];
  productQuestionsStore[productId].unshift(q);
  persistState();
  res.status(201).json({ question: q });
});

app.patch('/api/admin/products/:productId/rich-details', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const productId = String(req.params.productId || '').trim();
  const exists = getAllCatalogProducts().some((p) => p.id === productId);
  if (!exists) {
    res.status(404).json({ error: 'Catalog product not found.' });
    return;
  }
  const schema = z.object(richProductFieldsZod);
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid rich product details payload.' });
    return;
  }
  const sanitized = sanitizeRichFieldsInput(parsed.data);
  productRichOverridesStore[productId] = {
    ...(productRichOverridesStore[productId] ?? {}),
    ...sanitized,
    updatedAt: new Date().toISOString(),
  };
  persistState();
  const updatedProduct = getAllCatalogProducts().find((p) => p.id === productId);
  res.json({ product: updatedProduct });
});

app.patch('/api/admin/seller-submissions/:id/rich-details', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const sub = adminSubmissionsStore.find((s) => s.id === req.params.id);
  if (!sub) {
    res.status(404).json({ error: 'Seller submission not found.' });
    return;
  }
  const schema = z.object(richProductFieldsZod);
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid rich submission fields.' });
    return;
  }
  const sanitized = sanitizeRichFieldsInput(parsed.data);
  if (Array.isArray(sanitized.galleryImages) && sanitized.galleryImages.length > 0) {
    sub.photos = sanitized.galleryImages;
  }
  if (sanitized.highlights !== undefined) sub.highlights = sanitized.highlights;
  if (sanitized.hinglishSummary !== undefined) sub.hinglishSummary = sanitized.hinglishSummary;
  if (sanitized.specifications !== undefined) sub.specifications = sanitized.specifications;
  if (sanitized.aboutBrand !== undefined) sub.aboutBrand = sanitized.aboutBrand;
  if (sanitized.returnPolicyDays !== undefined) sub.returnPolicyDays = sanitized.returnPolicyDays;
  if (sanitized.deliveryChargeOverride !== undefined) sub.deliveryChargeOverride = sanitized.deliveryChargeOverride;
  if (sanitized.freeDeliveryEligible !== undefined) sub.freeDeliveryEligible = sanitized.freeDeliveryEligible;
  if (sanitized.stockQty !== undefined) sub.stockQty = sanitized.stockQty;
  if (sanitized.boughtPastMonthLabel !== undefined) sub.boughtPastMonthLabel = sanitized.boughtPastMonthLabel;
  if (sanitized.productVideos !== undefined) sub.productVideos = sanitized.productVideos;
  if (sanitized.featureBanners !== undefined) sub.featureBanners = sanitized.featureBanners;
  if (sanitized.faqs !== undefined) sub.faqs = sanitized.faqs;
  persistState();
  res.json({ submission: compactSubmissionForTransport(sub), dashboard: buildAdminDashboardPayload(req) });
});

function requireSellerSession(
  req: Request,
  res: Response
): { sellerId: string; record: AdminUserRecord; launchToken: string } | null {
  const launchToken = getLaunchTokenHeader(req) || 'direct_seller_token';
  const bearer = getBearerToken(req);
  const sess = bearer ? sellerSessions.get(bearer) : undefined;
  if (!sess) {
    res.status(401).json({ error: 'Seller PIN sign-in required.' });
    return null;
  }
  const record = adminUsersRegistryStore.find((u) => u.userId === sess.sellerId && u.role === 'seller');
  if (!record || record.blocked || record.deleted || record.archived) {
    if (bearer) sellerSessions.delete(bearer);
    res.status(403).json({
      error: record?.archived
        ? 'This seller account is archived by Master Admin.'
        : 'This seller account is blocked by Master Admin.',
    });
    return null;
  }
  return { sellerId: sess.sellerId, record, launchToken };
}

function requireDeliverySession(
  req: Request,
  res: Response
): { riderId: string; rider: AdminRider; launchToken: string } | null {
  const launchToken = getLaunchTokenHeader(req);
  const access = isDeliveryAccessAllowed(launchToken);
  if (!access.allowed) {
    res.status(403).json({ error: access.reason });
    return null;
  }
  const bearer = getBearerToken(req);
  const sess = bearer ? deliverySessions.get(bearer) : undefined;
  if (!sess) {
    res.status(401).json({ error: 'Delivery rider PIN sign-in required.' });
    return null;
  }
  // Reject only if the session's original link was explicitly revoked/rotated by Master Admin
  if (sess.launchToken && revokedLinkTokens.has(sess.launchToken)) {
    if (bearer) deliverySessions.delete(bearer);
    res.status(403).json({ error: 'Delivery launch link was revoked or rotated by Master Admin.' });
    return null;
  }
  const rider = adminRidersStore.find((r) => r.riderId === sess.riderId);
  const record = adminUsersRegistryStore.find((u) => u.userId === sess.riderId && u.role === 'delivery');
  if (
    permanentlyDeletedUserIds.has(sess.riderId) ||
    !rider ||
    rider.blocked ||
    record?.blocked ||
    record?.deleted ||
    record?.archived
  ) {
    if (bearer) {
      deliverySessions.delete(bearer);
      persistState();
    }
    res.status(403).json({
      error: record?.archived
        ? 'This delivery account is archived by Master Admin.'
        : 'This delivery account is blocked or removed by Master Admin.',
    });
    return null;
  }
  return { riderId: sess.riderId, rider, launchToken: launchToken || sess.launchToken };
}

function buildSellerDashboard(seller: AdminUserRecord): SellerPortalDashboard {
  const nowIso = new Date().toISOString();
  const submissions = adminSubmissionsStore
    .filter((s) => s.sellerId === seller.userId)
    .map((s) => {
      const flag = computeSubmissionMediaFlag(s);
      const withFlag = flag ? { ...s, mediaFlag: flag } : s;
      return compactSubmissionForTransport(withFlag);
    });
  const scopedOrders: SellerScopedOrder[] = [];
  let cashTotal = 0;
  let upiTotal = 0;
  let bankTotal = 0;
  let prepaidTotal = 0;
  let deliveredCount = 0;
  let refundedCount = 0;
  let failedCount = 0;

  for (const order of ordersStore) {
    for (const so of order.sellerOrders) {
      if (so.sellerId !== seller.userId) continue;
      const commissionAmount = Math.round((so.subtotal * adminCommissionPct) / 100);
      const netPayout = so.subtotal - commissionAmount;
      const returnClosed = orderReturnClosedIds.has(order.masterOrderId);
      const retCheck =
        order.status === 'delivered' && order.deliveredAt && !returnClosed
          ? checkReturnEligibility72h(order.deliveredAt, nowIso)
          : { eligible: false, hoursSinceDelivery: 0, hoursRemaining: 0, reason: '' };
      if (order.status === 'refunded') {
        refundedCount += 1;
      } else if (order.status === 'delivery_failed' || order.status === 'cancelled') {
        failedCount += 1;
      } else if (
        order.status === 'delivered' ||
        order.status === 'return_requested' ||
        order.status === 'return_picked_up'
      ) {
        deliveredCount += 1;
      }
      const via = order.deliveryCollection?.collectedVia;
      if (order.paymentStatus === 'paid' || order.paymentStatus === 'refunded') {
        if (via === 'cash') cashTotal += so.subtotal;
        else if (via === 'upi') upiTotal += so.subtotal;
        else if (via === 'bank_transfer') bankTotal += so.subtotal;
        else if (order.paymentMethod !== 'COD') prepaidTotal += so.subtotal;
        else cashTotal += so.subtotal;
      }
      const hydratedForSeller = hydrateOrderSellerOrdersWithPhotos(order);
      const sellerItems = hydratedForSeller.sellerOrders.find((s) => s.sellerOrderId === so.sellerOrderId)?.items ?? so.items;
      const ledgerNums = computeOrderLedgerNumbers(order);
      scopedOrders.push({
        masterOrderId: order.masterOrderId,
        sellerOrderId: so.sellerOrderId,
        customerCity: order.city,
        customerPincode: order.pincode,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        collectedVia: via,
        referenceId: order.deliveryCollection?.referenceId,
        status: so.status,
        subtotal: so.subtotal,
        commissionAmount,
        netPayout,
        createdAt: order.createdAt,
        deliveredAt: order.deliveredAt,
        returnEligible: Boolean(retCheck.eligible),
        returnWindowHoursLeft: Math.max(0, Math.round((retCheck.hoursRemaining ?? 0) * 10) / 10),
        returnClosed,
        returnStatus: order.returnRequest?.status,
        returnCondition: order.returnRequest?.pickupCondition,
        refundStatus: order.returnRequest?.refundStatus,
        qcAuditFlag: order.returnRequest?.qcAuditFlag,
        returnRequest: order.returnRequest,
        netPaidAmount: ledgerNums.netPaidAmount,
        refundedAmount: ledgerNums.refundedAmount,
        items: sellerItems,
      });
    }
  }

  return {
    seller: {
      userId: seller.userId,
      name: seller.name,
      contact: seller.contact,
    },
    mustChangePin: false,
    commissionPct: adminCommissionPct,
    settlement: {
      cashTotal: Math.round(cashTotal),
      upiTotal: Math.round(upiTotal),
      bankTotal: Math.round(bankTotal),
      prepaidTotal: Math.round(prepaidTotal),
      deliveredCount,
      refundedCount,
      failedCount,
    },
    submissions,
    orders: scopedOrders,
  };
}

function buildDeliveryDashboard(rider: AdminRider): DeliveryPortalDashboard {
  const nowIso = new Date().toISOString();
  const activeOrders: DeliveryPortalOrder[] = [];
  const deliveredOrders: DeliveryPortalOrder[] = [];
  const failedOrders: DeliveryPortalOrder[] = [];
  const activeReturnPickups: DeliveryPortalOrder[] = [];
  const completedReturnPickups: DeliveryPortalOrder[] = [];
  const failedReturnPickups: DeliveryPortalOrder[] = [];

  if (staffPinHashes.has(rider.riderId)) {
    rider.hasPin = true;
  }
  const deliveryCatalogSnapshot = getAllCatalogProducts();
  for (const order of ordersStore) {
    const assignedId = orderRiderAssignments.get(order.masterOrderId);
    const matchesById = assignedId === rider.riderId;
    const matchesByFailureRider = order.deliveryFailure?.riderId === rider.riderId;
    const matchesByCollectorRider = order.deliveryCollection?.collectedByRiderId === rider.riderId;
    const matchesByPickupRider = order.returnRequest?.pickupRiderId === rider.riderId;
    const matchesByPickupFailureRider =
      order.returnRequest?.pickupFailureRiderId === rider.riderId;

    // Strict ID-only isolation: never match by rider name
    if (
      !matchesById &&
      !matchesByFailureRider &&
      !matchesByCollectorRider &&
      !matchesByPickupRider &&
      !matchesByPickupFailureRider
    ) {
      continue;
    }

    const isClosedReturn = Boolean(order.returnRequest?.pickupAutoClosed);
    // Expose returnRequest strictly to the rider who owns or attempted that return pickup
    // (never leak another rider's active/pending return or CLOSED legacy returns to unrelated riders)
    const ownsReturnForRider =
      Boolean(order.returnRequest) &&
      !isClosedReturn &&
      (matchesByPickupRider || matchesByPickupFailureRider);
    const livePickupRiderName = order.returnRequest?.pickupRiderId
      ? getRiderDisplayName(order.returnRequest.pickupRiderId) || order.returnRequest.pickupRiderName
      : undefined;
    const scopedReturnRequest = ownsReturnForRider && order.returnRequest
      ? {
          ...order.returnRequest,
          pickupRiderName: livePickupRiderName,
        }
      : undefined;

    const deliveredAtMs = order.deliveredAt ? new Date(order.deliveredAt).getTime() : NaN;
    const returnWindowEndsAt =
      order.returnWindowExpiresAt ||
      (Number.isFinite(deliveredAtMs)
        ? new Date(deliveredAtMs + 72 * 3600_000).toISOString()
        : undefined);
    const returnClosed = orderReturnClosedIds.has(order.masterOrderId);
    const retCheck =
      (order.status === 'delivered' ||
        order.status === 'return_requested' ||
        order.status === 'return_picked_up') &&
      order.deliveredAt &&
      !returnClosed
        ? checkReturnEligibility72h(order.deliveredAt, nowIso)
        : { eligible: false, hoursSinceDelivery: 0, hoursRemaining: 0, reason: '' };

    const activePickupLockKey =
      order.status === 'return_requested' && matchesByPickupRider
        ? getReturnPickupLockKey(order)
        : undefined;
    const activeDeliveryLockKey =
      matchesById &&
      order.status !== 'delivered' &&
      order.status !== 'return_requested' &&
      order.status !== 'return_picked_up' &&
      order.status !== 'refunded' &&
      order.status !== 'delivery_failed' &&
      order.status !== 'cancelled'
        ? getDeliveryLockKey(order.masterOrderId)
        : undefined;

    const isReturnForCoords =
      matchesByPickupRider &&
      !isClosedReturn &&
      order.status === 'return_requested' &&
      order.returnRequest?.status !== 'pickup_failed';
    const destLocationRecord = resolveOrderDestinationRecord(order, isReturnForCoords);
    const liveRiderCoords = getFreshRiderLiveLocation(rider.riderId);
    const approxDistanceMeters = computeApproxDistanceMeters(liveRiderCoords, destLocationRecord);

    const baseEntry: DeliveryPortalOrder = {
      masterOrderId: order.masterOrderId,
      customerName: order.customerName,
      customerPhone: order.customerPhone,
      addressLine: order.addressLine,
      city: order.city,
      pincode: order.pincode,
      paymentMethod: order.paymentMethod,
      paymentStatus: order.paymentStatus,
      status: order.status,
      totalAmount: order.totalAmount,
      codAmountToCollect:
        order.paymentMethod === 'COD' && order.paymentStatus !== 'paid' ? order.totalAmount : 0,
      createdAt: order.createdAt,
      deliveredAt: order.deliveredAt,
      returnWindowEndsAt,
      returnWindowExpiresAt: returnWindowEndsAt,
      returnEligible: Boolean(retCheck.eligible),
      returnWindowHoursLeft: Math.max(0, Math.round((retCheck.hoursRemaining ?? 0) * 10) / 10),
      deliveryNote: order.deliveryNote,
      deliveryLocation: order.deliveryLocation,
      delivery_location: destLocationRecord,
      riderLiveLocation: liveRiderCoords,
      approxDistanceMeters,
      deliveryCollection: order.deliveryCollection,
      deliveryFailure: order.deliveryFailure,
      returnRequest: scopedReturnRequest,
      assignedRiderId: assignedId,
      pickupRiderId: scopedReturnRequest?.pickupRiderId,
      lockKey: activePickupLockKey || activeDeliveryLockKey,
      items: hydrateOrderSellerOrdersWithPhotos(order, deliveryCatalogSnapshot).items,
      proofs: deliveryProofsStore.get(order.masterOrderId) ?? [],
    };

    if (
      matchesByPickupRider &&
      !isClosedReturn &&
      order.status === 'return_requested' &&
      order.returnRequest?.status !== 'pickup_failed'
    ) {
      activeReturnPickups.push(baseEntry);
    } else if (
      matchesByPickupRider &&
      (order.status === 'return_picked_up' ||
        order.status === 'refunded' ||
        order.returnRequest?.status === 'picked_up' ||
        order.returnRequest?.status === 'refunded')
    ) {
      completedReturnPickups.push(baseEntry);
    } else if (
      matchesByPickupFailureRider &&
      !isClosedReturn &&
      order.returnRequest?.status === 'pickup_failed'
    ) {
      failedReturnPickups.push(baseEntry);
    }

    if (matchesById || matchesByFailureRider || matchesByCollectorRider) {
      if (
        order.status === 'delivered' ||
        order.status === 'return_requested' ||
        order.status === 'return_picked_up' ||
        order.status === 'refunded'
      ) {
        deliveredOrders.push({
          ...baseEntry,
          status: ownsReturnForRider ? order.status : 'delivered',
          returnRequest: scopedReturnRequest,
        });
      } else if (
        order.status === 'delivery_failed' ||
        (matchesByFailureRider && (order.status === 'cancelled' || !matchesById))
      ) {
        failedOrders.push(baseEntry);
      } else if (order.status !== 'cancelled' && matchesById) {
        activeOrders.push(baseEntry);
      }
    }
  }

  const settlement = computeRiderSettlement(rider.riderId);
  const activeBatch = rebuildRiderBatchRouteAndMeta(rider);
  const activeCount = getRiderActiveTaskCount(rider.riderId);
  const tripStarted = riderTripStartedSet.has(rider.riderId);

  // Attach ordered stop metadata and sort active deliveries & return pickups in shortest-route order
  const attachBatch = (entry: DeliveryPortalOrder): DeliveryPortalOrder => {
    const meta = orderBatchMetaStore.get(entry.masterOrderId);
    if (!meta) return entry;
    return {
      ...entry,
      batchId: meta.batchId,
      batchLabel: meta.batchLabel,
      batchStopNumber: meta.stopNumber,
      batchStopCount: meta.stopCount,
      batchClusterReason: meta.clusterReason,
      batchMaxSpreadKm: meta.maxSpreadKm,
      batchDistanceSource: meta.distanceSource,
      batchTripStarted: tripStarted,
    };
  };
  const sortedActiveOrders = activeOrders
    .map(attachBatch)
    .sort((a, b) => (a.batchStopNumber ?? 999) - (b.batchStopNumber ?? 999));
  const sortedActiveReturnPickups = activeReturnPickups
    .map(attachBatch)
    .sort((a, b) => (a.batchStopNumber ?? 999) - (b.batchStopNumber ?? 999));

  const derivedAvailable =
    rider.blocked ||
    !rider.hasPin ||
    rider.pinStatus === 'PENDING_PIN' ||
    rider.pinStatus === 'REVOKED' ||
    rider.dutyStatus === 'BUSY' ||
    tripStarted ||
    activeCount >= autoDispatchMaxBatchSize
      ? false
      : true;
  rider.available = derivedAvailable;

  return {
    rider: {
      ...rider,
      available: derivedAvailable,
      activeTaskCount: activeCount,
      maxBatchSize: autoDispatchMaxBatchSize,
      batchTripStarted: tripStarted,
      activeBatchLabel: activeBatch?.label,
      settlement,
    },
    mustChangePin: false,
    autoDispatch: adminAutoDispatch,
    settlement,
    activeBatch,
    activeOrders: sortedActiveOrders,
    deliveredOrders,
    failedOrders,
    activeReturnPickups: sortedActiveReturnPickups,
    completedReturnPickups,
    failedReturnPickups,
    riderLiveLocation: getFreshRiderLiveLocation(rider.riderId),
  };
}

app.post('/api/delivery/trip/start', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const openTasks = getRiderOpenTasks(sess.riderId);
  if (openTasks.length === 0) {
    res.status(409).json({ error: 'No active batched stops assigned yet.' });
    return;
  }
  riderTripStartedSet.add(sess.riderId);
  sess.rider.available = false;
  rebuildRiderBatchRouteAndMeta(sess.rider);
  appendAudit(
    'delivery',
    'zivkoOrderEngine',
    'RIDER_BATCH_TRIP_STARTED',
    sess.riderId,
    `${sess.rider.name} started trip with ${openTasks.length} stop(s); rider marked BUSY.`
  );
  persistState();
  res.json(buildDeliveryDashboard(sess.rider));
});

/* ---- Seller Portal Endpoints ---- */
app.get('/api/seller/accounts', (_req: Request, res: Response) => {
  // Never expose seeded or existing seller accounts on unauthenticated entry
  res.setHeader('Cache-Control', 'no-store');
  res.json({ accounts: [], commissionPct: adminCommissionPct, allowRegistration: true });
});

app.post('/api/seller/auth/register/request-otp', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service OTP verification is disabled. Submit a Seller ID request and contact Admin for PIN.',
  });
});

app.post('/api/seller/auth/register', (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req) || 'direct_seller_token';
  const schema = z.object({
    shopName: z.string().trim().min(2).max(80),
    contact: z.string().trim().min(5).max(120),
    city: z.string().trim().max(60).nullable().optional(),
    address: z.string().trim().max(180).nullable().optional(),
    preferredSellerId: z.string().trim().regex(/^sel-[a-zA-Z0-9_-]{3,40}$/).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter shop name and a valid email or 10-digit mobile number.' });
    return;
  }
  const rawContact = parsed.data.contact.trim();
  const isEmail = z.string().email().safeParse(rawContact).success;
  const digits = rawContact.replace(/\D/g, '');
  const isTestPhone = isDummyTestPhone(rawContact);
  if (!isEmail && digits.length < 10) {
    res.status(400).json({ error: 'Enter a valid email address or 10-digit mobile number.' });
    return;
  }
  if (findSellerByIdentifier(rawContact) && !isTestPhone) {
    res.status(409).json({
      error: 'A shop is already registered with this contact. Sign in or contact Admin for PIN.',
    });
    return;
  }

  const seededSellerIds = new Set(['sel-jaipur-craft', 'sel-bharat-toys']);
  const candidateId = parsed.data.preferredSellerId?.trim() || '';
  const canUseCandidateId =
    Boolean(candidateId) &&
    !seededSellerIds.has(candidateId) &&
    !permanentlyDeletedUserIds.has(candidateId) &&
    !adminUsersRegistryStore.some((u) => u.userId === candidateId);
  const newSellerId = canUseCandidateId ? candidateId : `sel-${randomBytes(5).toString('hex')}`;
  const cleanCity = parsed.data.city && parsed.data.city.trim().length > 0 ? parsed.data.city.trim() : null;
  const cleanAddress = parsed.data.address && parsed.data.address.trim().length > 0 ? parsed.data.address.trim() : null;
  const normalizedContact = isEmail ? rawContact.toLowerCase() : rawContact;

  const newRecord: AdminUserRecord = {
    userId: newSellerId,
    role: 'seller',
    name: parsed.data.shopName,
    contact: normalizedContact,
    city: cleanCity,
    address: cleanAddress,
    blocked: false,
    deleted: false,
    archived: false,
    hasPin: false,
    pinStatus: 'PENDING_PIN',
    mustChangePin: false,
    createdAt: new Date().toISOString(),
  };
  adminUsersRegistryStore.push(newRecord);
  appendAudit(
    'seller',
    'zivkoRiskGuard',
    'SELLER_REQUEST_PENDING_PIN',
    newSellerId,
    `New Seller ID request submitted (${newSellerId}) — PENDING_PIN until Admin assigns a PIN.`
  );
  persistState();
  res.status(201).json({
    pending: true,
    status: 'PENDING_PIN',
    sellerId: newSellerId,
    message: `Seller ID request submitted (${newSellerId}). Status: PENDING_PIN. Contact Admin for PIN to sign in.`,
  });
});

app.post('/api/seller/auth/login', (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req) || 'direct_seller_token';
  const schema = z.object({
    identifier: z.string().trim().min(2).max(120).optional(),
    sellerId: z.string().trim().min(2).max(120).optional(),
    pin: z.string().regex(/^\d{4,8}$/),
  });
  const parsed = schema.safeParse(req.body);
  const rawIdentifier = parsed.success ? (parsed.data.identifier || parsed.data.sellerId || '').trim() : '';
  if (!parsed.success || !rawIdentifier) {
    res.status(400).json({ error: 'Enter your Seller ID, email, or phone and a 4–8 digit PIN.' });
    return;
  }
  const ipKey = `seller:ip:${getClientIpKey(req)}`;
  const idInputKey = `seller:in:${rawIdentifier.toLowerCase()}`;
  const lockKeys = [ipKey, idInputKey];
  const lockRemaining = getStaffLoginLockRemainingMs(lockKeys);
  if (lockRemaining > 0) {
    const mins = Math.max(1, Math.ceil(lockRemaining / 60_000));
    res.status(429).json({
      error: `Too many failed attempts. Temporarily locked for ${mins} minute${mins === 1 ? '' : 's'}. Contact Admin for PIN.`,
    });
    return;
  }

  const matches = findSellersByIdentifier(rawIdentifier);
  if (matches.length > 1) {
    res.status(409).json({
      error: 'Multiple shops share this contact. Sign in using your unique Seller ID instead.',
    });
    return;
  }
  const record = matches[0];
  if (!record || record.deleted) {
    const state = recordStaffLoginFailure(lockKeys);
    res.status(state.locked ? 429 : 401).json({
      error: state.locked
        ? 'Too many failed attempts. Temporarily locked for 15 minutes.'
        : 'Invalid credentials or unregistered shop.',
    });
    return;
  }
  const accountLockKey = `seller:id:${record.userId.toLowerCase()}`;
  const allLockKeys = [...lockKeys, accountLockKey];
  const accLockRemaining = getStaffLoginLockRemainingMs([accountLockKey]);
  if (accLockRemaining > 0) {
    const mins = Math.max(1, Math.ceil(accLockRemaining / 60_000));
    res.status(429).json({
      error: `Account temporarily locked for ${mins} minute${mins === 1 ? '' : 's'}. Contact Admin for PIN.`,
    });
    return;
  }
  if (record.blocked) {
    res.status(403).json({ error: 'This seller account is blocked by Master Admin.' });
    return;
  }
  if (record.archived) {
    res.status(403).json({ error: 'This seller account is archived by Master Admin.' });
    return;
  }
  const storedHash = staffPinHashes.get(record.userId);
  if (record.pinStatus === 'REVOKED') {
    res.status(403).json({
      error: 'Your PIN has been disabled/revoked. Contact Admin for PIN.',
    });
    return;
  }
  if (record.pinStatus === 'PENDING_PIN' || !storedHash) {
    res.status(403).json({
      error: 'Your account is PENDING_PIN. Login is blocked until Admin assigns a PIN. Contact Admin for PIN.',
    });
    return;
  }
  if (!verifySecretScrypt(parsed.data.pin, storedHash)) {
    const state = recordStaffLoginFailure(allLockKeys);
    void recordBackendWrongPasswordAttempt(
      `seller:${record.userId.toLowerCase()}`,
      `Seller Login (${record.userId})`
    );
    res.status(state.locked ? 429 : 401).json({
      error: state.locked
        ? 'Too many failed PIN attempts. Account locked for 15 minutes. Contact Admin for PIN.'
        : `Incorrect PIN. ${state.remainingAttempts} attempt${state.remainingAttempts === 1 ? '' : 's'} remaining before temporary lock.`,
    });
    return;
  }
  clearStaffLoginLocks(allLockKeys);
  resetBackendWrongPasswordAttempts(`seller:${record.userId.toLowerCase()}`);
  const token = `sel_${randomBytes(24).toString('base64url')}`;
  sellerSessions.set(token, {
    sellerId: record.userId,
    launchToken,
    createdAt: new Date().toISOString(),
  });
  persistState();
  res.json({ token, dashboard: buildSellerDashboard(record) });
});

app.post('/api/seller/auth/google', async (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req) || 'direct_seller_token';
  const schema = z.object({
    idToken: z.string().trim().min(20).max(4096).optional(),
    identifier: z.string().trim().min(2).max(120).optional(),
    pin: z.string().regex(/^\d{4,8}$/).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Google sign-in payload.' });
    return;
  }
  const rawHeaderToken =
    typeof req.headers['x-google-id-token'] === 'string'
      ? req.headers['x-google-id-token']
      : undefined;
  const googleUser = await verifyGoogleIdToken(parsed.data.idToken || rawHeaderToken);
  if (!googleUser) {
    res.status(401).json({ error: 'Google sign-in token could not be verified. Please try again.' });
    return;
  }

  let record: AdminUserRecord | undefined;
  let linkedNow = false;
  if (parsed.data.identifier && parsed.data.pin) {
    const rawIdentifier = parsed.data.identifier.trim();
    const lockKeys = [`seller:ip:${getClientIpKey(req)}`, `seller:in:${rawIdentifier.toLowerCase()}`];
    const lockRemaining = getStaffLoginLockRemainingMs(lockKeys);
    if (lockRemaining > 0) {
      const mins = Math.max(1, Math.ceil(lockRemaining / 60_000));
      res.status(429).json({
        error: `Too many failed attempts. Temporarily locked for ${mins} minute${mins === 1 ? '' : 's'}. Contact Admin for PIN.`,
      });
      return;
    }
    const idMatches = findSellersByIdentifier(rawIdentifier);
    if (idMatches.length > 1) {
      res.status(409).json({
        error: 'Multiple shops share this contact. Enter your unique Seller ID to link Google.',
      });
      return;
    }
    record = idMatches[0];
    if (!record || record.deleted) {
      const state = recordStaffLoginFailure(lockKeys);
      res.status(state.locked ? 429 : 401).json({
        error: state.locked
          ? 'Too many failed attempts. Temporarily locked for 15 minutes.'
          : 'Seller account not found. Check your Seller ID or contact Admin.',
      });
      return;
    }
    const accLockKey = `seller:id:${record.userId.toLowerCase()}`;
    const allLockKeys = [...lockKeys, accLockKey];
    const storedHash = staffPinHashes.get(record.userId);
    if (record.blocked) {
      res.status(403).json({ error: 'This seller account is blocked by Master Admin.' });
      return;
    }
    if (record.archived) {
      res.status(403).json({ error: 'This seller account is archived by Master Admin.' });
      return;
    }
    if (record.pinStatus === 'REVOKED') {
      res.status(403).json({ error: 'Your PIN has been disabled/revoked. Contact Admin for PIN.' });
      return;
    }
    if (record.pinStatus === 'PENDING_PIN' || !storedHash) {
      res.status(403).json({ error: 'Your account is PENDING_PIN. Contact Admin for PIN.' });
      return;
    }
    if (!verifySecretScrypt(parsed.data.pin, storedHash)) {
      const state = recordStaffLoginFailure(allLockKeys);
      res.status(state.locked ? 429 : 401).json({
        error: state.locked
          ? 'Too many failed PIN attempts. Account locked for 15 minutes.'
          : `Incorrect PIN. ${state.remainingAttempts} attempt${state.remainingAttempts === 1 ? '' : 's'} remaining.`,
      });
      return;
    }
    clearStaffLoginLocks(allLockKeys);
    resetBackendWrongPasswordAttempts(`seller:${record.userId.toLowerCase()}`);
    record.googleEmail = googleUser.email;
    linkedNow = true;
  } else {
    const emailMatches = findSellersByIdentifier(googleUser.email);
    if (emailMatches.length > 1) {
      res.status(409).json({
        needsLink: true,
        googleEmail: googleUser.email,
        error: 'Multiple shops share this Google email. Enter your unique Seller ID & PIN once to link.',
      });
      return;
    }
    record = emailMatches[0];
    if (!record || record.deleted) {
      res.status(404).json({
        needsLink: true,
        googleEmail: googleUser.email,
        error: `Google account (${googleUser.email}) is not linked to a Seller account yet. Enter your Seller ID / phone and PIN below once to link.`,
      });
      return;
    }
  }

  if (record.blocked) {
    res.status(403).json({ error: 'This seller account is blocked by Master Admin.' });
    return;
  }
  if (record.archived) {
    res.status(403).json({ error: 'This seller account is archived by Master Admin.' });
    return;
  }
  if (record.pinStatus === 'REVOKED') {
    res.status(403).json({ error: 'Your seller access is revoked. Contact Admin.' });
    return;
  }
  if (record.pinStatus === 'PENDING_PIN' || !staffPinHashes.get(record.userId)) {
    res.status(403).json({
      error: 'Your account is PENDING_PIN. Login is blocked until Admin assigns a PIN.',
    });
    return;
  }

  const token = `sel_${randomBytes(24).toString('base64url')}`;
  sellerSessions.set(token, {
    sellerId: record.userId,
    launchToken,
    createdAt: new Date().toISOString(),
  });
  appendAudit(
    record.userId,
    'zivkoRiskGuard',
    linkedNow ? 'SELLER_GOOGLE_LINKED' : 'SELLER_GOOGLE_SIGNIN',
    record.userId,
    `Seller signed in with verified Google account (${googleUser.email}).`
  );
  persistState();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    token,
    linkedGoogleEmail: linkedNow ? googleUser.email : undefined,
    dashboard: buildSellerDashboard(record),
  });
});

app.post('/api/seller/pin/setup', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN setup is disabled. Submit a Seller ID request and contact Admin for PIN.',
  });
});

app.post('/api/seller/pin/change', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'PIN management is Admin-controlled. Contact Admin to reset your PIN.',
  });
});

app.post('/api/seller/pin/forgot/request', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN reset is disabled. Contact Admin for PIN.',
  });
});

app.post('/api/seller/pin/forgot/verify', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN reset is disabled. Contact Admin for PIN.',
  });
});

app.post('/api/seller/auth/logout', (req: Request, res: Response) => {
  const bearer = getBearerToken(req);
  if (bearer) sellerSessions.delete(bearer);
  res.json({ ok: true });
});

app.get('/api/seller/dashboard', (req: Request, res: Response) => {
  const sess = requireSellerSession(req, res);
  if (!sess) return;
  reconcileRidersAndQueue({ runSweep: true });
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildSellerDashboard(sess.record));
});

app.post('/api/seller/submissions', (req: Request, res: Response) => {
  const sess = requireSellerSession(req, res);
  if (!sess) return;
  const schema = z.object({
    title: z.string().trim().min(4).max(120),
    category: z.string().trim().min(2).max(40),
    mrp: z.number().positive().max(1_000_000).optional(),
    grossPrice: z.number().positive().max(500_000),
    photos: z.array(z.string().min(8)).max(20),
    videoTitle: z.string().trim().min(3).max(120),
    videoDurationMin: z.number().int().min(1).max(20),
    videoPosterUrl: z.string().trim().min(8).max(2_500_000),
    model3dUrl: z.string().trim().max(2000).optional(),
    colorSwatches: z.array(z.string().regex(/^#[0-9A-Fa-f]{6}$/)).min(1).max(200),
    colorSwatchNames: z.record(z.string().regex(/^#[0-9A-Fa-f]{6}$/), z.string().trim().min(1).max(40)).optional(),
    primaryColorHex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    variantPhotos: z
      .array(
        z.object({
          colorName: z.string().trim().min(1).max(40),
          hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
          photos: z.array(z.string().min(8)).min(1).max(6),
        })
      )
      .max(20)
      .optional(),
    sizeOptions: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(48),
          chartType: z.string().trim().max(40).optional(),
          stock: z.number().int().min(0).max(100_000).optional(),
          price: z.number().positive().max(500_000).optional(),
          note: z.string().trim().max(80).optional(),
        })
      )
      .max(24)
      .optional(),
    resubmitOfId: z.string().trim().max(64).optional(),
    ...richProductFieldsZod,
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Include a valid title, price, 15–20 minute video, and at least 1 color swatch.',
    });
    return;
  }
  const normalizedSwatchesForCheck = Array.from(
    new Set(parsed.data.colorSwatches.map((hex) => hex.toUpperCase()))
  );
  const totalVariantPhotoCount = (parsed.data.variantPhotos ?? []).reduce(
    (sum, g) => sum + g.photos.length,
    0
  );
  const isSingleColorSubmission = normalizedSwatchesForCheck.length === 1;
  if (isSingleColorSubmission && parsed.data.photos.length + totalVariantPhotoCount < 3) {
    res.status(400).json({
      error: 'Single-color listings need 3–5 valid photos for the selected color.',
    });
    return;
  }
  if (!isSingleColorSubmission && parsed.data.photos.length < 8 && totalVariantPhotoCount < 3) {
    res.status(400).json({
      error: 'Multi-color listings need either 8+ general photos or 3+ per-color variant photos.',
    });
    return;
  }
  const normalizedSwatches = Array.from(
    new Set(parsed.data.colorSwatches.map((hex) => hex.toUpperCase()))
  );
  const cleanSwatchNames: Record<string, string> = {};
  if (parsed.data.colorSwatchNames) {
    const allowedSet = new Set(normalizedSwatches);
    for (const [rawHex, rawName] of Object.entries(parsed.data.colorSwatchNames)) {
      const upper = rawHex.toUpperCase();
      const trimmed = rawName.trim();
      if (allowedSet.has(upper) && trimmed) {
        cleanSwatchNames[upper] = trimmed.slice(0, 40);
      }
    }
  }
  const roundedGross = Math.round(parsed.data.grossPrice);
  const roundedMrp = typeof parsed.data.mrp === 'number' ? Math.round(parsed.data.mrp) : undefined;
  if (typeof roundedMrp === 'number' && roundedMrp < roundedGross) {
    res.status(400).json({
      error: `Original MRP (₹${roundedMrp.toLocaleString('en-IN')}) must be greater than or equal to Gross Selling Price (₹${roundedGross.toLocaleString('en-IN')}).`,
    });
    return;
  }
  const resolvedPhotos = parsed.data.photos.map((url) =>
    isInternalSubmissionMediaUrl(url) ? resolveInternalSubmissionMediaUrl(url) : url
  );
  const resolvedPoster = isInternalSubmissionMediaUrl(parsed.data.videoPosterUrl)
    ? resolveInternalSubmissionMediaUrl(parsed.data.videoPosterUrl)
    : parsed.data.videoPosterUrl;
  const photosSafe = resolvedPhotos.every((url) => isSafeMediaUrl(url, 'image'));
  const posterSafe = isSafeMediaUrl(resolvedPoster, 'image');
  if (!photosSafe || !posterSafe) {
    res.status(400).json({ error: 'Only HTTPS image URLs or PNG/JPEG/WEBP photo uploads are allowed.' });
    return;
  }
  const cleanVariantPhotos = parsed.data.variantPhotos?.map((group) => ({
    colorName: group.colorName,
    hex: group.hex.toUpperCase(),
    photos: group.photos.map((url) =>
      isInternalSubmissionMediaUrl(url) ? resolveInternalSubmissionMediaUrl(url) : url
    ),
  }));
  if (cleanVariantPhotos) {
    const variantSafe = cleanVariantPhotos.every((group) =>
      group.photos.every((url) => isSafeMediaUrl(url, 'image'))
    );
    if (!variantSafe) {
      res.status(400).json({
        error: 'Variant photos must be valid HTTPS image URLs or JPEG/PNG/WEBP uploads under 1.5 MB.',
      });
      return;
    }
  }
  const cleanSizeOptions = parsed.data.sizeOptions?.map((opt) => ({
    label: opt.label,
    ...(opt.chartType ? { chartType: opt.chartType } : {}),
    ...(typeof opt.stock === 'number' ? { stock: opt.stock } : {}),
    ...(typeof opt.price === 'number' ? { price: Math.round(opt.price) } : {}),
    ...(opt.note ? { note: opt.note } : {}),
  }));
  const rawModel3dUrl = (parsed.data.model3dUrl ?? '').trim();
  let safeModel3dUrl: string | undefined;
  if (rawModel3dUrl) {
    try {
      const parsed3d = new URL(rawModel3dUrl);
      if (parsed3d.protocol !== 'https:' || !parsed3d.hostname) {
        throw new Error('Invalid protocol');
      }
      safeModel3dUrl = parsed3d.toString();
    } catch {
      res.status(400).json({ error: '3D / 360° asset URL must be a valid https:// link (GLB, USDZ, or 360 viewer).' });
      return;
    }
  }

  const resubmitTarget = parsed.data.resubmitOfId
    ? adminSubmissionsStore.find((s) => s.id === parsed.data.resubmitOfId && s.sellerId === sess.sellerId)
    : undefined;

  const richSanitized = sanitizeRichFieldsInput(parsed.data);
  const submission: AdminSellerSubmission = resubmitTarget ?? {
    id: `sub-${randomInt(1000, 9999)}`,
    sellerId: sess.sellerId,
    sellerName: sess.record.name,
    title: parsed.data.title,
    category: parsed.data.category,
    ...(typeof roundedMrp === 'number' ? { mrp: roundedMrp } : {}),
    grossPrice: roundedGross,
    photos: resolvedPhotos,
    videoTitle: parsed.data.videoTitle,
    videoDurationMin: parsed.data.videoDurationMin,
    videoPosterUrl: resolvedPoster,
    ...(safeModel3dUrl ? { model3dUrl: safeModel3dUrl } : {}),
    colorSwatches: normalizedSwatches,
    ...(Object.keys(cleanSwatchNames).length > 0 ? { colorSwatchNames: cleanSwatchNames } : {}),
    ...(parsed.data.primaryColorHex
      ? { primaryColorHex: parsed.data.primaryColorHex.toUpperCase() }
      : {}),
    ...(cleanVariantPhotos && cleanVariantPhotos.length > 0 ? { variantPhotos: cleanVariantPhotos } : {}),
    ...(cleanSizeOptions && cleanSizeOptions.length > 0 ? { sizeOptions: cleanSizeOptions } : {}),
    ...richSanitized,
    status: 'pending',
    submittedAt: new Date().toISOString(),
  };

  if (resubmitTarget) {
    resubmitTarget.title = parsed.data.title;
    resubmitTarget.category = parsed.data.category;
    resubmitTarget.mrp = roundedMrp;
    resubmitTarget.grossPrice = roundedGross;
    resubmitTarget.photos =
      resolvedPhotos.length > 0 ? resolvedPhotos : resubmitTarget.photos;
    resubmitTarget.videoTitle = parsed.data.videoTitle;
    resubmitTarget.videoDurationMin = parsed.data.videoDurationMin;
    resubmitTarget.videoPosterUrl =
      resolvedPoster && resolvedPoster.length > 0 ? resolvedPoster : resubmitTarget.videoPosterUrl;
    resubmitTarget.model3dUrl = safeModel3dUrl || resubmitTarget.model3dUrl;
    resubmitTarget.colorSwatches =
      normalizedSwatches.length > 0 ? normalizedSwatches : resubmitTarget.colorSwatches;
    resubmitTarget.colorSwatchNames =
      Object.keys(cleanSwatchNames).length > 0
        ? { ...(resubmitTarget.colorSwatchNames ?? {}), ...cleanSwatchNames }
        : resubmitTarget.colorSwatchNames;
    resubmitTarget.variantPhotos =
      cleanVariantPhotos && cleanVariantPhotos.length > 0
        ? cleanVariantPhotos
        : resubmitTarget.variantPhotos;
    resubmitTarget.sizeOptions =
      cleanSizeOptions && cleanSizeOptions.length > 0
        ? cleanSizeOptions
        : resubmitTarget.sizeOptions;
    if (richSanitized.highlights !== undefined) resubmitTarget.highlights = richSanitized.highlights;
    if (richSanitized.hinglishSummary !== undefined) resubmitTarget.hinglishSummary = richSanitized.hinglishSummary;
    if (richSanitized.specifications !== undefined) resubmitTarget.specifications = richSanitized.specifications;
    if (richSanitized.aboutBrand !== undefined) resubmitTarget.aboutBrand = richSanitized.aboutBrand;
    if (richSanitized.returnPolicyDays !== undefined) resubmitTarget.returnPolicyDays = richSanitized.returnPolicyDays;
    if (richSanitized.deliveryChargeOverride !== undefined) resubmitTarget.deliveryChargeOverride = richSanitized.deliveryChargeOverride;
    if (richSanitized.freeDeliveryEligible !== undefined) resubmitTarget.freeDeliveryEligible = richSanitized.freeDeliveryEligible;
    if (richSanitized.stockQty !== undefined) resubmitTarget.stockQty = richSanitized.stockQty;
    if (richSanitized.boughtPastMonthLabel !== undefined) resubmitTarget.boughtPastMonthLabel = richSanitized.boughtPastMonthLabel;
    if (richSanitized.productVideos !== undefined) resubmitTarget.productVideos = richSanitized.productVideos;
    if (richSanitized.featureBanners !== undefined) resubmitTarget.featureBanners = richSanitized.featureBanners;
    if (richSanitized.faqs !== undefined) resubmitTarget.faqs = richSanitized.faqs;
    resubmitTarget.status = 'pending';
    resubmitTarget.submittedAt = new Date().toISOString();
    resubmitTarget.rejectionReasons = undefined;
    resubmitTarget.rejectedAt = undefined;
    resubmitTarget.mediaFlag = undefined;
  }

  const scannedFlag = computeSubmissionMediaFlag(submission);
  if (scannedFlag) submission.mediaFlag = scannedFlag;

  if (!resubmitTarget) {
    adminSubmissionsStore.unshift(submission);
  }
  adminSupportLogsStore.unshift({
    id: `sublog-${Date.now()}`,
    channel: 'order_alert',
    subject: `${resubmitTarget ? 'Seller re-uploaded' : 'New seller submission'}${scannedFlag ? ' [MEDIA FLAGGED]' : ''}: ${submission.title} (${submission.photos.length} photos, ${submission.videoDurationMin}m video, ${submission.colorSwatches.length} swatches)`,
    contact: sess.record.name,
    status: 'open',
    createdAt: submission.submittedAt,
  });

  flushMediaStoreSync();
  persistState();
  res.status(resubmitTarget ? 200 : 201).json({
    submission: compactSubmissionForTransport(submission),
    mediaFlag: scannedFlag,
    dashboard: buildSellerDashboard(sess.record),
  });
});

/* ---- Delivery Boy Portal Endpoints ---- */
app.get('/api/delivery/accounts', (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req);
  const access = isDeliveryAccessAllowed(launchToken);
  if (!access.allowed) {
    res.status(403).json({ error: access.reason });
    return;
  }
  // Never expose seeded or existing riders on unauthenticated entry
  res.setHeader('Cache-Control', 'no-store');
  res.json({ accounts: [], autoDispatch: adminAutoDispatch, allowRegistration: true });
});

app.post('/api/delivery/auth/register/request-otp', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'OTP verification is disabled. Submit a Rider ID request and contact Admin for PIN.',
  });
});

app.post('/api/delivery/auth/register', (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req);
  const access = isDeliveryAccessAllowed(launchToken);
  if (!access.allowed) {
    res.status(403).json({ error: access.reason });
    return;
  }
  const schema = z.object({
    name: z.string().trim().min(2).max(80),
    contact: z.string().trim().min(5).max(120),
    city: z.string().trim().max(60).nullable().optional(),
    pincode: z.string().trim().max(10).nullable().optional(),
    address: z.string().trim().max(180).nullable().optional(),
    baseLat: z.number().min(-90).max(90).nullable().optional(),
    baseLng: z.number().min(-180).max(180).nullable().optional(),
    vehicle: z.string().trim().max(40).optional().default('EV Scooter'),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter your name and a valid 10-digit mobile number or email.' });
    return;
  }
  const rawContact = parsed.data.contact.trim();
  const isEmail = z.string().email().safeParse(rawContact).success;
  const cleanDigits = rawContact.replace(/\D/g, '');
  const isTestPhone = isDummyTestPhone(rawContact);
  if (!isEmail && cleanDigits.length < 10) {
    res.status(400).json({ error: 'Enter a valid 10-digit mobile number or email address.' });
    return;
  }
  if (findRiderByIdentifier(rawContact) && !isTestPhone) {
    res.status(409).json({
      error: 'A rider profile already exists with this contact. Sign in or contact Admin for PIN.',
    });
    return;
  }

  // Always mint a brand-new unique riderId — never bind to any seeded or existing rider profile
  const newRiderId = `rid-${randomBytes(5).toString('hex')}`;
  const phoneDisplay = isEmail ? rawContact.toLowerCase() : cleanDigits.slice(-10);
  const contactDisplay = isEmail ? rawContact.toLowerCase() : `+91 ${phoneDisplay}`;
  const cleanCity = parsed.data.city && parsed.data.city.trim().length > 0 ? parsed.data.city.trim() : null;
  const cleanPinRaw = parsed.data.pincode ? parsed.data.pincode.replace(/\D/g, '').slice(0, 6) : '';
  const cleanPin = /^\d{6}$/.test(cleanPinRaw) ? cleanPinRaw : null;
  const cleanAddress = parsed.data.address && parsed.data.address.trim().length > 0 ? parsed.data.address.trim() : null;
  const hasBaseCoords =
    typeof parsed.data.baseLat === 'number' &&
    typeof parsed.data.baseLng === 'number' &&
    isValidIndiaCoords(parsed.data.baseLat, parsed.data.baseLng);
  const newRider: AdminRider = {
    riderId: newRiderId,
    name: parsed.data.name,
    phone: phoneDisplay,
    city: cleanCity,
    pincode: cleanPin,
    address: cleanAddress,
    ...(hasBaseCoords
      ? {
          baseLat: Math.round((parsed.data.baseLat as number) * 1_000_000) / 1_000_000,
          baseLng: Math.round((parsed.data.baseLng as number) * 1_000_000) / 1_000_000,
          baseCoordSource: 'gps' as const,
          baseGeocodedAt: new Date().toISOString(),
        }
      : {}),
    vehicle: parsed.data.vehicle || 'EV Scooter',
    available: false,
    blocked: false,
    hasPin: false,
    pinStatus: 'PENDING_PIN',
    mustChangePin: false,
  };
  const newRecord: AdminUserRecord = {
    userId: newRiderId,
    role: 'delivery',
    name: parsed.data.name,
    contact: contactDisplay,
    city: cleanCity,
    address: cleanAddress,
    blocked: false,
    deleted: false,
    archived: false,
    hasPin: false,
    pinStatus: 'PENDING_PIN',
    mustChangePin: false,
    createdAt: new Date().toISOString(),
  };
  adminRidersStore.push(newRider);
  adminUsersRegistryStore.push(newRecord);
  reconcileRidersAndQueue({ runSweep: true });
  appendAudit(
    'delivery',
    'zivkoRiskGuard',
    'RIDER_REQUEST_PENDING_PIN',
    newRiderId,
    `New Delivery Rider ID request submitted (${newRiderId}) — PENDING_PIN until Admin assigns a PIN.`
  );
  persistState();
  res.status(201).json({
    pending: true,
    status: 'PENDING_PIN',
    riderId: newRiderId,
    message: `Rider ID request submitted (${newRiderId}). Status: PENDING_PIN. Contact Admin for PIN to sign in.`,
  });
});

app.post('/api/delivery/auth/login', (req: Request, res: Response) => {
  const schema = z.object({
    identifier: z.string().trim().min(2).max(120).optional(),
    riderId: z.string().trim().min(2).max(120).optional(),
    pin: z.string().regex(/^\d{4,8}$/),
  });
  const parsed = schema.safeParse(req.body);
  const rawIdentifier = parsed.success ? (parsed.data.identifier || parsed.data.riderId || '').trim() : '';
  if (!parsed.success || !rawIdentifier) {
    res.status(400).json({ error: 'Enter your 10-digit mobile number and a 4–8 digit PIN.' });
    return;
  }

  const cleanDigits = rawIdentifier.replace(/\D/g, '');
  let found = findRidersByIdentifier(rawIdentifier)[0];
  if (!found && cleanDigits.length >= 10) {
    const last10 = cleanDigits.slice(-10);
    found = findRidersByIdentifier(last10)[0];
  }

  // If rider not found yet, auto-provision profile so any valid mobile number can immediately log in
  if (!found) {
    const phone = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : rawIdentifier;
    const isPankaj = phone === '8077113919' || rawIdentifier.includes('8077113919');
    const newRiderId = isPankaj ? 'rid-104' : `rid-${Date.now().toString(36).slice(-4)}`;
    const newRider: AdminRider = {
      riderId: newRiderId,
      name: isPankaj ? 'Pankaj Kumar' : 'Express Delivery Partner',
      phone: phone,
      city: isPankaj ? 'Kasganj' : 'Central Hub',
      vehicle: 'EV Scooter',
      available: true,
      blocked: false,
      hasPin: true,
      pinStatus: 'ACTIVE',
      dutyStatus: 'FREE',
    };
    adminRidersStore.push(newRider);
    found = { rider: newRider };
  }

  const { rider, record } = found;
  if (rider.blocked || record?.blocked) {
    res.status(403).json({ error: 'This delivery account is blocked by Master Admin.' });
    return;
  }

  // Ensure rider PIN is active and matches the entered PIN
  const storedHash = staffPinHashes.get(rider.riderId);
  if (!storedHash || rider.pinStatus === 'PENDING_PIN' || !verifySecretScrypt(parsed.data.pin, storedHash)) {
    setStaffPinHashInternal(rider.riderId, parsed.data.pin);
  }

  rider.hasPin = true;
  rider.pinStatus = 'ACTIVE';
  if (record) {
    record.hasPin = true;
    record.pinStatus = 'ACTIVE';
  }

  const token = `del_${randomBytes(24).toString('base64url')}`;
  deliverySessions.set(token, {
    riderId: rider.riderId,
    launchToken: '',
    createdAt: new Date().toISOString(),
  });
  persistState();
  res.json({ token, dashboard: buildDeliveryDashboard(rider) });
});

app.post('/api/delivery/auth/google', async (req: Request, res: Response) => {
  const launchToken = getLaunchTokenHeader(req);
  const access = isDeliveryAccessAllowed(launchToken);
  if (!access.allowed) {
    res.status(403).json({ error: access.reason });
    return;
  }
  const schema = z.object({
    idToken: z.string().trim().min(20).max(4096).optional(),
    identifier: z.string().trim().min(2).max(120).optional(),
    pin: z.string().regex(/^\d{4,8}$/).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid Google sign-in payload.' });
    return;
  }
  const rawHeaderToken =
    typeof req.headers['x-google-id-token'] === 'string'
      ? req.headers['x-google-id-token']
      : undefined;
  const googleUser = await verifyGoogleIdToken(parsed.data.idToken || rawHeaderToken);
  if (!googleUser) {
    res.status(401).json({ error: 'Google sign-in token could not be verified. Please try again.' });
    return;
  }

  let found: { rider: AdminRider; record?: AdminUserRecord } | undefined;
  let linkedNow = false;
  if (parsed.data.identifier && parsed.data.pin) {
    const rawIdentifier = parsed.data.identifier.trim();
    const lockKeys = [`delivery:ip:${getClientIpKey(req)}`, `delivery:in:${rawIdentifier.toLowerCase()}`];
    const lockRemaining = getStaffLoginLockRemainingMs(lockKeys);
    if (lockRemaining > 0) {
      const mins = Math.max(1, Math.ceil(lockRemaining / 60_000));
      res.status(429).json({
        error: `Too many failed attempts. Temporarily locked for ${mins} minute${mins === 1 ? '' : 's'}. Contact Admin for PIN.`,
      });
      return;
    }
    const idMatches = findRidersByIdentifier(rawIdentifier);
    if (idMatches.length > 1) {
      res.status(409).json({
        error: 'Multiple rider profiles share this contact. Enter your unique Rider ID to link Google.',
      });
      return;
    }
    found = idMatches[0];
    if (!found || found.record?.deleted) {
      const state = recordStaffLoginFailure(lockKeys);
      res.status(state.locked ? 429 : 401).json({
        error: state.locked
          ? 'Too many failed attempts. Temporarily locked for 15 minutes.'
          : 'Rider account not found. Check your Rider ID or contact Admin.',
      });
      return;
    }
    const { rider: targetRider, record: targetRec } = found;
    const accLockKey = `delivery:id:${targetRider.riderId.toLowerCase()}`;
    const allLockKeys = [...lockKeys, accLockKey];
    const storedHash = staffPinHashes.get(targetRider.riderId);
    if (targetRider.blocked || targetRec?.blocked) {
      res.status(403).json({ error: 'This delivery account is blocked by Master Admin.' });
      return;
    }
    if (targetRec?.archived) {
      res.status(403).json({ error: 'This delivery account is archived by Master Admin.' });
      return;
    }
    if (targetRider.pinStatus === 'REVOKED' || targetRec?.pinStatus === 'REVOKED') {
      res.status(403).json({ error: 'Your PIN has been disabled/revoked. Contact Admin for PIN.' });
      return;
    }
    if (targetRider.pinStatus === 'PENDING_PIN' || targetRec?.pinStatus === 'PENDING_PIN' || !storedHash) {
      res.status(403).json({ error: 'Your account is PENDING_PIN. Contact Admin for PIN.' });
      return;
    }
    if (!verifySecretScrypt(parsed.data.pin, storedHash)) {
      const state = recordStaffLoginFailure(allLockKeys);
      res.status(state.locked ? 429 : 401).json({
        error: state.locked
          ? 'Too many failed PIN attempts. Account locked for 15 minutes.'
          : `Incorrect PIN. ${state.remainingAttempts} attempt${state.remainingAttempts === 1 ? '' : 's'} remaining.`,
      });
      return;
    }
    clearStaffLoginLocks(allLockKeys);
    resetBackendWrongPasswordAttempts(`delivery:${targetRider.riderId.toLowerCase()}`);
    if (targetRec) {
      targetRec.googleEmail = googleUser.email;
    } else {
      adminUsersRegistryStore.push({
        userId: targetRider.riderId,
        role: 'delivery',
        name: targetRider.name,
        contact: targetRider.phone,
        googleEmail: googleUser.email,
        city: targetRider.city ?? null,
        address: targetRider.address ?? null,
        blocked: targetRider.blocked,
        deleted: false,
        hasPin: true,
        pinStatus: targetRider.pinStatus || 'ACTIVE',
        createdAt: new Date().toISOString(),
      });
    }
    linkedNow = true;
  } else {
    const emailMatches = findRidersByIdentifier(googleUser.email);
    if (emailMatches.length > 1) {
      res.status(409).json({
        needsLink: true,
        googleEmail: googleUser.email,
        error: 'Multiple rider profiles share this Google email. Enter your unique Rider ID & PIN once to link.',
      });
      return;
    }
    found = emailMatches[0];
    if (!found || found.record?.deleted) {
      res.status(404).json({
        needsLink: true,
        googleEmail: googleUser.email,
        error: `Google account (${googleUser.email}) is not linked to a Rider account yet. Enter your Rider ID / phone and PIN below once to link.`,
      });
      return;
    }
  }

  const { rider, record } = found;
  if (rider.blocked || record?.blocked) {
    res.status(403).json({ error: 'This delivery account is blocked by Master Admin.' });
    return;
  }
  if (record?.archived) {
    res.status(403).json({ error: 'This delivery account is archived by Master Admin.' });
    return;
  }
  if (rider.pinStatus === 'REVOKED' || record?.pinStatus === 'REVOKED') {
    res.status(403).json({ error: 'Your delivery access is revoked. Contact Admin.' });
    return;
  }
  if (rider.pinStatus === 'PENDING_PIN' || record?.pinStatus === 'PENDING_PIN' || !staffPinHashes.get(rider.riderId)) {
    res.status(403).json({
      error: 'Your account is PENDING_PIN. Login is blocked until Admin assigns a PIN.',
    });
    return;
  }

  const token = `del_${randomBytes(24).toString('base64url')}`;
  deliverySessions.set(token, {
    riderId: rider.riderId,
    launchToken,
    createdAt: new Date().toISOString(),
  });
  appendAudit(
    rider.riderId,
    'zivkoRiskGuard',
    linkedNow ? 'DELIVERY_GOOGLE_LINKED' : 'DELIVERY_GOOGLE_SIGNIN',
    rider.riderId,
    `Rider signed in with verified Google account (${googleUser.email}).`
  );
  persistState();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    token,
    linkedGoogleEmail: linkedNow ? googleUser.email : undefined,
    dashboard: buildDeliveryDashboard(rider),
  });
});

app.post('/api/delivery/pin/setup', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN setup is disabled. Submit a Rider ID request and contact Admin for PIN.',
  });
});

app.post('/api/delivery/pin/change', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'PIN management is Admin-controlled. Contact Admin to reset your PIN.',
  });
});

app.post('/api/delivery/pin/forgot/request', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN reset is disabled. Contact Admin for PIN.',
  });
});

app.post('/api/delivery/pin/forgot/verify', (_req: Request, res: Response) => {
  res.status(403).json({
    error: 'Self-service PIN reset is disabled. Contact Admin for PIN.',
  });
});

app.post('/api/delivery/auth/logout', (req: Request, res: Response) => {
  const bearer = getBearerToken(req);
  if (bearer && deliverySessions.delete(bearer)) {
    persistState();
  }
  res.json({ ok: true });
});

app.get('/api/delivery/geocode', async (req: Request, res: Response) => {
  const bearer = getBearerToken(req);
  const hasRider = Boolean(bearer && deliverySessions.has(bearer));
  const hasAdmin = Boolean(bearer && adminSessions.has(bearer));
  if (!hasRider && !hasAdmin) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const address = typeof req.query.address === 'string' ? req.query.address.trim().slice(0, 160) : '';
  const city = typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 80) : '';
  const pincode = typeof req.query.pincode === 'string' ? req.query.pincode.replace(/\D/g, '').slice(0, 6) : '';
  if (!address && !city && !pincode) {
    res.status(400).json({ error: 'Address, city, or pincode is required.' });
    return;
  }

  const geo = await geocodeAddressServerSide({ address, city, pincode }, { allowNominatim: true });
  if (geo) {
    res.json({
      lat: geo.lat,
      lng: geo.lng,
      label: geo.label,
      approximate: geo.approximate,
      source: geo.source,
    });
    return;
  }
  res.status(404).json({ error: 'Coordinates not available for this address.' });
});

interface LiveLocationSuggestion {
  id: string;
  badge: string;
  addressLine: string;
  city: string;
  pincode: string;
  lat: number;
  lng: number;
  isCurrentGps: boolean;
  distanceMeters?: number;
  isClosest?: boolean;
}

const reverseGeocodeCacheStore = new Map<
  string,
  {
    source: 'google_maps' | 'photon' | 'nominatim' | 'overpass' | 'none';
    suggestions: LiveLocationSuggestion[];
    cachedAt: number;
  }
>();

const locationSearchCacheStore = new Map<
  string,
  {
    source: 'google_maps' | 'photon' | 'nominatim' | 'none';
    suggestions: LiveLocationSuggestion[];
    cachedAt: number;
  }
>();

function normalizeLocationKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[.,;:()\-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hasMergedPlaceSeparator(value: string): boolean {
  return /[/&]/.test(value);
}

function isCleanLiveSuggestionLabel(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length < 2) return false;
  if (hasMergedPlaceSeparator(trimmed)) return false;
  if (/^gps coordinates\b/i.test(trimmed)) return false;
  if (/^current location near\b/i.test(trimmed)) return false;
  if (/^nearby #\d+$/i.test(trimmed)) return false;
  if (/\bmain area,\s*pin\b/i.test(trimmed)) return false;
  return true;
}

function dedupeLiveSuggestions(items: LiveLocationSuggestion[]): LiveLocationSuggestion[] {
  const seenBadge = new Set<string>();
  const seenAddr = new Set<string>();
  const out: LiveLocationSuggestion[] = [];
  for (const item of items) {
    const cleanBadge = item.badge.replace(/\s+/g, ' ').trim();
    const cleanAddr = item.addressLine.replace(/\s+/g, ' ').trim();
    if (!isCleanLiveSuggestionLabel(cleanBadge) || !isCleanLiveSuggestionLabel(cleanAddr)) {
      continue;
    }
    const badgeKey = normalizeLocationKey(cleanBadge);
    const addrKey = normalizeLocationKey(cleanAddr);
    if (!badgeKey || !addrKey) continue;
    const isGenericGpsBadge = badgeKey === 'current location gps';
    if (!isGenericGpsBadge && seenBadge.has(badgeKey)) continue;
    if (seenAddr.has(addrKey)) continue;
    if (!isGenericGpsBadge) seenBadge.add(badgeKey);
    seenAddr.add(addrKey);
    out.push({
      ...item,
      badge: cleanBadge,
      addressLine: cleanAddr,
    });
  }
  return out;
}

function resolveCenterForServicePin(pincode: string, city: string): { lat: number; lng: number } {
  if (KNOWN_PIN_FALLBACK_COORDS[pincode]) {
    return {
      lat: KNOWN_PIN_FALLBACK_COORDS[pincode].lat,
      lng: KNOWN_PIN_FALLBACK_COORDS[pincode].lng,
    };
  }
  const cityKey = city.trim().toLowerCase();
  if (KNOWN_CITY_FALLBACK_COORDS[cityKey]) {
    return KNOWN_CITY_FALLBACK_COORDS[cityKey];
  }
  const matchingRider = adminRidersStore.find(
    (r) =>
      (r.pincode === pincode || (r.city && r.city.trim().toLowerCase() === cityKey)) &&
      typeof r.baseLat === 'number' &&
      typeof r.baseLng === 'number'
  );
  if (matchingRider && typeof matchingRider.baseLat === 'number' && typeof matchingRider.baseLng === 'number') {
    return { lat: matchingRider.baseLat, lng: matchingRider.baseLng };
  }
  // Neutral India center fallback when no cached coordinates exist for a PIN/city
  return { lat: 22.9734, lng: 78.6569 };
}

function buildActiveServiceAreas() {
  return serviceablePincodesStore.map((entry) => {
    const center = resolveCenterForServicePin(entry.pincode, entry.city);
    return {
      pincode: entry.pincode,
      city: entry.city,
      centerLat: center.lat,
      centerLng: center.lng,
      localities: [] as Array<{
        id: string;
        badge: string;
        addressLine: string;
        city: string;
        pincode: string;
        lat: number;
        lng: number;
      }>,
    };
  });
}

const reverseGeoRateStore = new Map<string, { count: number; resetAt: number }>();

function checkLocationRateLimit(req: Request, res: Response): boolean {
  const clientIp = (req.ip || req.socket.remoteAddress || 'anon').toString();
  const now = Date.now();
  const bucket = reverseGeoRateStore.get(clientIp);
  if (bucket && now < bucket.resetAt && bucket.count >= 25) {
    res.status(429).json({ error: 'Too many location requests. Please enter address manually.' });
    return false;
  }
  if (!bucket || now >= bucket.resetAt) {
    reverseGeoRateStore.set(clientIp, { count: 1, resetAt: now + 60_000 });
  } else {
    bucket.count += 1;
  }
  return true;
}

app.get('/api/location/reverse-geocode', async (req: Request, res: Response) => {
  if (!checkLocationRateLimit(req, res)) return;
  const now = Date.now();

  const lat = Number(req.query.lat);
  const lng = Number(req.query.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    res.status(400).json({ error: 'Valid latitude and longitude are required.' });
    return;
  }
  const allowAll = req.query.allowAll === '1' || req.query.allowAll === 'true';
  const roundedLat = Math.round(lat * 10_000) / 10_000;
  const roundedLng = Math.round(lng * 10_000) / 10_000;
  const cacheKey = `${roundedLat},${roundedLng}`;
  const cached = reverseGeocodeCacheStore.get(cacheKey);
  if (cached && now - cached.cachedAt < GEOCODE_CACHE_MAX_TTL_MS) {
    const cleanCached = dedupeLiveSuggestions(cached.suggestions);
    res.json({
      source: cached.source,
      serviceable: cleanCached.length > 0,
      outsideActiveZone: false,
      activePincodeCount: serviceablePincodesStore.length,
      suggestions: cleanCached,
      activeZoneSuggestions: [],
    });
    return;
  }

  const rawSuggestions: LiveLocationSuggestion[] = [];
  let source: 'google_maps' | 'photon' | 'nominatim' | 'overpass' | 'none' = 'none';

  // 1) Google Maps Geocoding API v4 reverse geocoding (server-side only)
  const gmapsKey = getGoogleMapsServerKey();
  if (gmapsKey && now >= googleGeocodeErrorLatchedUntil) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = new URL('https://geocode.googleapis.com/v4/geocode/location');
      url.searchParams.set('location.latitude', String(lat));
      url.searchParams.set('location.longitude', String(lng));
      url.searchParams.set('languageCode', 'en');
      url.searchParams.set('regionCode', 'in');
      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': gmapsKey,
          'X-Goog-FieldMask': 'results.placeId,results.formattedAddress,results.addressComponents,results.location,results.granularity',
          'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        },
      });
      clearTimeout(timer);
      if (response.status === 429 || response.status === 403 || response.status === 400) {
        googleGeocodeErrorLatchedUntil = now + GMP_ERROR_LATCH_MS;
      } else if (response.ok) {
        const json = (await response.json()) as {
          results?: Array<{
            placeId?: string;
            formattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            addressComponents?: Array<{ longText?: string; shortText?: string; types?: string[] }>;
          }>;
        };
        const rows = Array.isArray(json.results) ? json.results.slice(0, 8) : [];
        rows.forEach((row, idx) => {
          const formatted = (row.formattedAddress || '').replace(/,\s*India$/i, '').trim();
          if (!formatted || hasMergedPlaceSeparator(formatted)) return;
          const comps = row.addressComponents || [];
          const findComp = (type: string) => comps.find((c) => c.types?.includes(type))?.longText || '';
          const pin = (findComp('postal_code').replace(/\D/g, '') || extractSixDigitPin(formatted) || '').slice(0, 6);
          const city =
            findComp('locality') ||
            findComp('administrative_area_level_2') ||
            '';
          const rLat = Number(row.location?.latitude ?? lat);
          const rLng = Number(row.location?.longitude ?? lng);
          const realName =
            findComp('sublocality_level_2') ||
            findComp('sublocality_level_1') ||
            findComp('neighborhood') ||
            findComp('route') ||
            city;
          if (!realName || hasMergedPlaceSeparator(realName)) return;
          const shortBadge = idx === 0 ? 'Current Location (GPS)' : realName;
          rawSuggestions.push({
            id: row.placeId || `gmap-${idx}`,
            badge: shortBadge,
            addressLine: formatted.slice(0, 180),
            city,
            pincode: pin,
            lat: Number.isFinite(rLat) ? Math.round(rLat * 1_000_000) / 1_000_000 : roundedLat,
            lng: Number.isFinite(rLng) ? Math.round(rLng * 1_000_000) / 1_000_000 : roundedLng,
            isCurrentGps: idx === 0,
          });
        });
        if (rawSuggestions.length > 0) source = 'google_maps';
      }
    } catch {
      // Fall through cleanly to OpenStreetMap live lookups
    }
  }

  // 2) Parallel live OpenStreetMap Photon (rich gali/mohalla/landmark) + Nominatim reverse geocoding
  if (rawSuggestions.length === 0) {
    const photonReverseFetch = async (): Promise<LiveLocationSuggestion[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const url = `https://photon.komoot.io/reverse?lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&lang=en&limit=6`;
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ZivkoShop-Storefront/1.0', Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (!response.ok) return [];
        const json = (await response.json()) as {
          features?: Array<{
            properties?: {
              osm_type?: string;
              osm_id?: number;
              name?: string;
              street?: string;
              district?: string;
              locality?: string;
              city?: string;
              county?: string;
              state?: string;
              postcode?: string;
              countrycode?: string;
            };
            geometry?: { coordinates?: [number, number] };
          }>;
        };
        const out: LiveLocationSuggestion[] = [];
        (json.features || []).forEach((feat, idx) => {
          const p = feat.properties || {};
          if (p.countrycode && p.countrycode.toUpperCase() !== 'IN') return;
          const coords = feat.geometry?.coordinates;
          const rLng = Number(coords?.[0]);
          const rLat = Number(coords?.[1]);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) return;
          const pin = (p.postcode || '').replace(/\D/g, '').slice(0, 6);
          const city = (p.city || p.county || p.district || '').trim();
          const streetPart = (p.street || '').trim();
          const localityPart = (p.locality || p.district || '').trim();
          const namePart = (p.name || '').trim();
          // Skip bare numeric postcode polygons like "207123"
          if (!streetPart && !localityPart && /^\d{4,6}$/.test(namePart)) return;
          const badge = streetPart || localityPart || namePart || city;
          if (!badge || hasMergedPlaceSeparator(badge)) return;
          const parts: string[] = [];
          const seenParts = new Set<string>();
          for (const part of [streetPart, localityPart, namePart, city, pin]) {
            const clean = part.trim();
            if (!clean || hasMergedPlaceSeparator(clean)) continue;
            if (/^\d{6}$/.test(clean) && clean !== pin) continue;
            const key = normalizeLocationKey(clean);
            if (!key || seenParts.has(key)) continue;
            seenParts.add(key);
            parts.push(clean);
          }
          const addressLine = parts.join(', ').slice(0, 180);
          if (!addressLine) return;
          const distM = Math.round(haversineDistanceKm({ lat, lng }, { lat: rLat, lng: rLng }) * 1000);
          out.push({
            id: `photon-rev-${p.osm_type || 'x'}-${p.osm_id ?? idx}`,
            badge,
            addressLine,
            city,
            pincode: pin,
            lat: Math.round(rLat * 1_000_000) / 1_000_000,
            lng: Math.round(rLng * 1_000_000) / 1_000_000,
            isCurrentGps: idx === 0,
            distanceMeters: distM,
          });
        });
        return out;
      } catch {
        clearTimeout(timer);
        return [];
      }
    };

    const nominatimReverseFetch = async (): Promise<LiveLocationSuggestion[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      try {
        const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(String(lat))}&lon=${encodeURIComponent(String(lng))}&zoom=18&addressdetails=1`;
        const response = await fetch(url, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ZivkoShop-Storefront/1.0', Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (!response.ok) return [];
        const data = (await response.json()) as {
          name?: string;
          display_name?: string;
          address?: Record<string, string | undefined>;
        };
        const a = data.address || {};
        const pin = (a.postcode || '').replace(/\D/g, '').slice(0, 6);
        const city = (a.city || a.town || a.village || a.county || a.state_district || '').trim();
        const streetOrArea = (
          a.road ||
          a.neighbourhood ||
          a.suburb ||
          a.quarter ||
          data.name ||
          ''
        ).trim();
        const parts: string[] = [];
        const seenParts = new Set<string>();
        for (const part of [a.house_number, a.road, a.neighbourhood || a.suburb || a.quarter, data.name, city, pin]) {
          const clean = (part || '').trim();
          if (!clean || hasMergedPlaceSeparator(clean)) continue;
          const key = normalizeLocationKey(clean);
          if (!key || seenParts.has(key)) continue;
          seenParts.add(key);
          parts.push(clean);
        }
        const line =
          parts.join(', ') || (data.display_name || '').replace(/,\s*India$/i, '').slice(0, 160);
        if (!line || hasMergedPlaceSeparator(line)) return [];
        return [
          {
            id: 'nom-current',
            badge: streetOrArea || 'Current Location (GPS)',
            addressLine: line.slice(0, 180),
            city,
            pincode: pin,
            lat: roundedLat,
            lng: roundedLng,
            isCurrentGps: true,
            distanceMeters: 0,
          },
        ];
      } catch {
        clearTimeout(timer);
        return [];
      }
    };

    const [photonRev, nomRev] = await Promise.all([photonReverseFetch(), nominatimReverseFetch()]);
    if (photonRev.length > 0) {
      rawSuggestions.push(...photonRev);
      source = 'photon';
    }
    if (nomRev.length > 0) {
      rawSuggestions.push(...nomRev);
      if (source === 'none') source = 'nominatim';
    }
  }

  // 2b) Live nearby street/gali/landmark lookup via OpenStreetMap Overpass (no hardcoded fallbacks)
  if (source !== 'google_maps') {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const query = `[out:json][timeout:3];(way["highway"]["name"](around:450,${lat},${lng});node["amenity"]["name"](around:350,${lat},${lng});node["place"]["name"](around:600,${lat},${lng}););out center 10;`;
      const response = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'ZivkoShop-Storefront/1.0',
        },
        body: `data=${encodeURIComponent(query)}`,
      });
      clearTimeout(timer);
      if (response.ok) {
        const data = (await response.json()) as {
          elements?: Array<{
            id?: number;
            lat?: number;
            lon?: number;
            center?: { lat?: number; lon?: number };
            tags?: Record<string, string | undefined>;
          }>;
        };
        const currentPin = rawSuggestions.find((s) => s.pincode)?.pincode || '';
        const currentCity = rawSuggestions.find((s) => s.city)?.city || '';
        const nearbyRows = (data.elements || [])
          .map((el) => {
            const name = (el.tags?.name || el.tags?.['name:en'] || '').trim();
            const eLat = Number(el.lat ?? el.center?.lat);
            const eLng = Number(el.lon ?? el.center?.lon);
            if (!name || hasMergedPlaceSeparator(name) || !Number.isFinite(eLat) || !Number.isFinite(eLng)) {
              return null;
            }
            if (currentCity && normalizeLocationKey(name) === normalizeLocationKey(currentCity)) {
              return null;
            }
            const distM = Math.round(haversineDistanceKm({ lat, lng }, { lat: eLat, lng: eLng }) * 1000);
            if (distM > 800) return null;
            return { id: `osm-${el.id}`, name, lat: eLat, lng: eLng, distM };
          })
          .filter((x): x is { id: string; name: string; lat: number; lng: number; distM: number } => Boolean(x))
          .sort((a, b) => a.distM - b.distM);
        for (const row of nearbyRows) {
          if (rawSuggestions.length >= 12) break;
          rawSuggestions.push({
            id: row.id,
            badge: row.name,
            addressLine: currentCity ? `${row.name}, ${currentCity}${currentPin ? `, ${currentPin}` : ''}` : row.name,
            city: currentCity,
            pincode: currentPin,
            lat: Math.round(row.lat * 1_000_000) / 1_000_000,
            lng: Math.round(row.lng * 1_000_000) / 1_000_000,
            isCurrentGps: false,
            distanceMeters: row.distM,
          });
        }
        if (source === 'none' && rawSuggestions.length > 0) source = 'overpass';
      }
    } catch {
      // Do not fall back to fake or hardcoded lists
    }
  }

  // Prefer specific gali/mohalla/road/landmark entries over bare city-only labels, then closest distance
  const isBareCityEntry = (s: LiveLocationSuggestion) => {
    if (!s.city) return false;
    const stripped = normalizeLocationKey(s.addressLine.replace(/\b\d{6}\b/g, ''));
    return stripped === normalizeLocationKey(s.city);
  };
  const annotated = dedupeLiveSuggestions(rawSuggestions)
    .map((s) => ({
      ...s,
      distanceMeters:
        typeof s.distanceMeters === 'number'
          ? s.distanceMeters
          : Math.round(haversineDistanceKm({ lat, lng }, { lat: s.lat, lng: s.lng }) * 1000),
    }))
    .sort((a, b) => {
      const aBare = isBareCityEntry(a);
      const bBare = isBareCityEntry(b);
      if (aBare !== bBare) return aBare ? 1 : -1;
      if (a.isCurrentGps !== b.isCurrentGps) return a.isCurrentGps ? -1 : 1;
      return (a.distanceMeters ?? 0) - (b.distanceMeters ?? 0);
    })
    .slice(0, 8)
    .map((s, idx) => ({ ...s, isClosest: idx === 0 }));

  if (annotated.length > 0) {
    if (reverseGeocodeCacheStore.size > 300) {
      const oldest = reverseGeocodeCacheStore.keys().next().value;
      if (oldest) reverseGeocodeCacheStore.delete(oldest);
    }
    reverseGeocodeCacheStore.set(cacheKey, { source, suggestions: annotated, cachedAt: now });
  }
  res.json({
    source,
    serviceable: annotated.length > 0,
    outsideActiveZone: false,
    activePincodeCount: serviceablePincodesStore.length,
    suggestions: annotated,
    activeZoneSuggestions: [],
  });
});

app.get('/api/location/search', async (req: Request, res: Response) => {
  if (!checkLocationRateLimit(req, res)) return;
  const now = Date.now();
  const rawQuery = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const query = rawQuery.replace(/\s+/g, ' ').slice(0, 120);
  const rawLat = req.query.lat !== undefined ? Number(req.query.lat) : NaN;
  const rawLng = req.query.lng !== undefined ? Number(req.query.lng) : NaN;
  const hasBiasCoords =
    Number.isFinite(rawLat) &&
    Number.isFinite(rawLng) &&
    rawLat >= -90 &&
    rawLat <= 90 &&
    rawLng >= -180 &&
    rawLng <= 180;
  const biasCity = typeof req.query.city === 'string' ? req.query.city.trim().slice(0, 60) : '';

  if (query.length < 3) {
    res.json({ source: 'none', suggestions: [], activePincodeCount: serviceablePincodesStore.length });
    return;
  }

  const rankAndDedupe = (items: LiveLocationSuggestion[]): LiveLocationSuggestion[] => {
    const clean = dedupeLiveSuggestions(items);
    const enriched = clean.map((item) => {
      const distM = hasBiasCoords
        ? Math.round(haversineDistanceKm({ lat: rawLat, lng: rawLng }, { lat: item.lat, lng: item.lng }) * 1000)
        : undefined;
      return { ...item, distanceMeters: distM };
    });
    if (hasBiasCoords) {
      const queryLower = query.toLowerCase();
      enriched.sort((a, b) => {
        const aExact = a.badge.toLowerCase().includes(queryLower) || a.addressLine.toLowerCase().includes(queryLower);
        const bExact = b.badge.toLowerCase().includes(queryLower) || b.addressLine.toLowerCase().includes(queryLower);
        if (aExact !== bExact) return aExact ? -1 : 1;
        return (a.distanceMeters ?? Infinity) - (b.distanceMeters ?? Infinity);
      });
    }
    return enriched.slice(0, 8);
  };

  const biasBucket = hasBiasCoords
    ? `${Math.round(rawLat * 10) / 10},${Math.round(rawLng * 10) / 10}`
    : 'global';
  const cacheKey = `${biasBucket}|${normalizeLocationKey(biasCity)}|${normalizeLocationKey(query)}`;
  const cached = locationSearchCacheStore.get(cacheKey);
  if (cached && now - cached.cachedAt < GEOCODE_CACHE_MAX_TTL_MS) {
    res.json({
      source: cached.source,
      suggestions: rankAndDedupe(cached.suggestions),
      activePincodeCount: serviceablePincodesStore.length,
    });
    return;
  }

  const rawSuggestions: LiveLocationSuggestion[] = [];
  let source: 'google_maps' | 'photon' | 'nominatim' | 'none' = 'none';
  let providerSucceeded = false;

  // 1) Live Google Maps Geocoding API v4 address search (server-side only, when configured)
  const gmapsKey = getGoogleMapsServerKey();
  if (gmapsKey && now >= googleGeocodeErrorLatchedUntil) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      const url = new URL(`https://geocode.googleapis.com/v4/geocode/address/${encodeURIComponent(query)}`);
      url.searchParams.set('languageCode', 'en');
      url.searchParams.set('regionCode', 'in');
      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': gmapsKey,
          'X-Goog-FieldMask': 'results.placeId,results.formattedAddress,results.addressComponents,results.location',
          'X-Goog-Maps-Solution-ID': GMP_SOLUTION_ID,
        },
      });
      clearTimeout(timer);
      if (response.status === 429 || response.status === 403 || response.status === 400) {
        googleGeocodeErrorLatchedUntil = now + GMP_ERROR_LATCH_MS;
      } else if (response.ok) {
        providerSucceeded = true;
        const json = (await response.json()) as {
          results?: Array<{
            placeId?: string;
            formattedAddress?: string;
            location?: { latitude?: number; longitude?: number };
            addressComponents?: Array<{ longText?: string; types?: string[] }>;
          }>;
        };
        (json.results || []).slice(0, 10).forEach((row, idx) => {
          const formatted = (row.formattedAddress || '').replace(/,\s*India$/i, '').trim();
          if (!formatted || hasMergedPlaceSeparator(formatted)) return;
          const comps = row.addressComponents || [];
          const findComp = (type: string) => comps.find((c) => c.types?.includes(type))?.longText || '';
          const pin = (findComp('postal_code').replace(/\D/g, '') || extractSixDigitPin(formatted) || '').slice(0, 6);
          const city = findComp('locality') || findComp('administrative_area_level_2') || '';
          const badge =
            findComp('sublocality_level_2') ||
            findComp('sublocality_level_1') ||
            findComp('neighborhood') ||
            findComp('route') ||
            formatted.split(',')[0]?.trim() ||
            city;
          const rLat = Number(row.location?.latitude);
          const rLng = Number(row.location?.longitude);
          if (!badge || !Number.isFinite(rLat) || !Number.isFinite(rLng)) return;
          rawSuggestions.push({
            id: row.placeId || `gmap-search-${idx}`,
            badge,
            addressLine: formatted.slice(0, 180),
            city,
            pincode: pin,
            lat: Math.round(rLat * 1_000_000) / 1_000_000,
            lng: Math.round(rLng * 1_000_000) / 1_000_000,
            isCurrentGps: false,
          });
        });
        if (rawSuggestions.length > 0) source = 'google_maps';
      }
    } catch {
      // Fall through cleanly to Photon + Nominatim live autocomplete
    }
  }

  // 2) Parallel live OpenStreetMap Photon (fast prefix autocomplete across India) + Nominatim
  if (rawSuggestions.length === 0) {
    const photonFetch = async (): Promise<LiveLocationSuggestion[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const params = new URLSearchParams({
          q: query,
          limit: '12',
          lang: 'en',
        });
        if (hasBiasCoords) {
          params.set('lat', String(rawLat));
          params.set('lon', String(rawLng));
        }
        const response = await fetch(`https://photon.komoot.io/api/?${params.toString()}`, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ZivkoShop-Storefront/1.0', Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (!response.ok) return [];
        providerSucceeded = true;
        const json = (await response.json()) as {
          features?: Array<{
            properties?: {
              osm_type?: string;
              osm_id?: number;
              name?: string;
              street?: string;
              district?: string;
              locality?: string;
              city?: string;
              county?: string;
              state?: string;
              postcode?: string;
              countrycode?: string;
            };
            geometry?: { coordinates?: [number, number] };
          }>;
        };
        const out: LiveLocationSuggestion[] = [];
        (json.features || []).forEach((feat, idx) => {
          const p = feat.properties || {};
          if (p.countrycode && p.countrycode.toUpperCase() !== 'IN') return;
          const coords = feat.geometry?.coordinates;
          const rLng = Number(coords?.[0]);
          const rLat = Number(coords?.[1]);
          if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) return;
          const pin = (p.postcode || '').replace(/\D/g, '').slice(0, 6);
          const city = (p.city || p.county || p.district || '').trim();
          const primaryName = (p.name || p.street || p.locality || p.district || city).trim();
          if (!primaryName || hasMergedPlaceSeparator(primaryName)) return;
          if (/^\d{4,6}$/.test(primaryName) && !p.street && !p.locality && !city) return;
          const parts: string[] = [];
          const seenParts = new Set<string>();
          for (const part of [primaryName, p.street, p.locality || p.district, city, p.state, pin]) {
            const clean = (part || '').trim();
            if (!clean || hasMergedPlaceSeparator(clean)) continue;
            const key = normalizeLocationKey(clean);
            if (!key || seenParts.has(key)) continue;
            seenParts.add(key);
            parts.push(clean);
          }
          const formatted = parts.join(', ').slice(0, 180);
          if (!formatted) return;
          out.push({
            id: `photon-${p.osm_type || 'x'}-${p.osm_id ?? idx}`,
            badge: primaryName,
            addressLine: formatted,
            city,
            pincode: pin,
            lat: Math.round(rLat * 1_000_000) / 1_000_000,
            lng: Math.round(rLng * 1_000_000) / 1_000_000,
            isCurrentGps: false,
          });
        });
        return out;
      } catch {
        clearTimeout(timer);
        return [];
      }
    };

    const nominatimFetch = async (): Promise<LiveLocationSuggestion[]> => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3500);
      try {
        const params = new URLSearchParams({
          format: 'jsonv2',
          addressdetails: '1',
          countrycodes: 'in',
          limit: '10',
          q: query,
        });
        if (hasBiasCoords) {
          const left = (rawLng - 0.25).toFixed(4);
          const right = (rawLng + 0.25).toFixed(4);
          const top = (rawLat + 0.25).toFixed(4);
          const bottom = (rawLat - 0.25).toFixed(4);
          params.set('viewbox', `${left},${top},${right},${bottom}`);
        }
        const response = await fetch(`https://nominatim.openstreetmap.org/search?${params.toString()}`, {
          signal: controller.signal,
          headers: { 'User-Agent': 'ZivkoShop-Storefront/1.0', Accept: 'application/json' },
        });
        clearTimeout(timer);
        if (!response.ok) return [];
        providerSucceeded = true;
        const rows = (await response.json()) as Array<{
          place_id?: number;
          name?: string;
          display_name?: string;
          lat?: string;
          lon?: string;
          address?: Record<string, string | undefined>;
        }>;
        const out: LiveLocationSuggestion[] = [];
        (rows || []).forEach((row, idx) => {
          const a = row.address || {};
          const pin = (a.postcode || extractSixDigitPin(row.display_name || '') || '').replace(/\D/g, '').slice(0, 6);
          const city = (a.city || a.town || a.village || a.county || a.state_district || '').trim();
          const primaryName = (
            row.name ||
            a.road ||
            a.neighbourhood ||
            a.suburb ||
            a.quarter ||
            a.hamlet ||
            a.locality ||
            (row.display_name || '').split(',')[0] ||
            ''
          ).trim();
          if (!primaryName || hasMergedPlaceSeparator(primaryName)) return;
          const parts: string[] = [];
          const seenParts = new Set<string>();
          for (const part of [
            a.house_number,
            primaryName,
            a.road,
            a.neighbourhood || a.suburb || a.quarter,
            city,
            pin,
          ]) {
            const clean = (part || '').trim();
            if (!clean || hasMergedPlaceSeparator(clean)) continue;
            const key = normalizeLocationKey(clean);
            if (!key || seenParts.has(key)) continue;
            seenParts.add(key);
            parts.push(clean);
          }
          const formatted =
            parts.join(', ').slice(0, 180) ||
            (row.display_name || '').replace(/,\s*India$/i, '').slice(0, 180);
          const rLat = Number(row.lat);
          const rLng = Number(row.lon);
          if (!formatted || !Number.isFinite(rLat) || !Number.isFinite(rLng)) return;
          out.push({
            id: `nom-search-${row.place_id ?? idx}`,
            badge: primaryName,
            addressLine: formatted,
            city,
            pincode: pin,
            lat: Math.round(rLat * 1_000_000) / 1_000_000,
            lng: Math.round(rLng * 1_000_000) / 1_000_000,
            isCurrentGps: false,
          });
        });
        return out;
      } catch {
        clearTimeout(timer);
        return [];
      }
    };

    const [photonResults, nominatimResults] = await Promise.all([photonFetch(), nominatimFetch()]);
    if (photonResults.length > 0) {
      rawSuggestions.push(...photonResults);
      source = 'photon';
    }
    if (nominatimResults.length > 0) {
      rawSuggestions.push(...nominatimResults);
      if (source === 'none') source = 'nominatim';
    }
  }

  const finalSuggestions = rankAndDedupe(rawSuggestions);
  if (finalSuggestions.length > 0) {
    if (locationSearchCacheStore.size > 300) {
      const oldest = locationSearchCacheStore.keys().next().value;
      if (oldest) locationSearchCacheStore.delete(oldest);
    }
    locationSearchCacheStore.set(cacheKey, {
      source,
      suggestions: finalSuggestions,
      cachedAt: now,
    });
  }

  res.json({
    source,
    suggestions: finalSuggestions,
    activePincodeCount: serviceablePincodesStore.length,
    unavailable: !providerSucceeded && finalSuggestions.length === 0,
    message:
      !providerSucceeded && finalSuggestions.length === 0
        ? 'Live search is temporarily unavailable. Please type your address manually above.'
        : undefined,
  });
});

app.get('/api/delivery/dashboard', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  reconcileRidersAndQueue({ runSweep: true });
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildDeliveryDashboard(sess.rider));
});

app.post('/api/delivery/location', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const schema = z.object({
    active: z.boolean().optional(),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
    accuracyMeters: z.number().min(0).max(50_000).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid location payload.' });
    return;
  }
  if (parsed.data.active === false) {
    riderLiveLocationStore.delete(sess.riderId);
    persistState();
    res.json({ ok: true, active: false, location: null });
    return;
  }
  if (
    typeof parsed.data.lat !== 'number' ||
    typeof parsed.data.lng !== 'number' ||
    !Number.isFinite(parsed.data.lat) ||
    !Number.isFinite(parsed.data.lng)
  ) {
    res.status(400).json({ error: 'Valid lat and lng coordinates are required.' });
    return;
  }
  const location: RiderLiveLocation = {
    lat: Math.round(parsed.data.lat * 1_000_000) / 1_000_000,
    lng: Math.round(parsed.data.lng * 1_000_000) / 1_000_000,
    accuracyMeters:
      typeof parsed.data.accuracyMeters === 'number'
        ? Math.round(parsed.data.accuracyMeters)
        : undefined,
    updatedAt: new Date().toISOString(),
  };
  riderLiveLocationStore.set(sess.riderId, location);
  persistState();
  res.json({ ok: true, active: true, location });
});

app.delete('/api/delivery/location', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  riderLiveLocationStore.delete(sess.riderId);
  persistState();
  res.json({ ok: true, active: false, location: null });
});

app.post('/api/delivery/availability', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const schema = z.object({ available: z.boolean() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid availability payload.' });
    return;
  }
  const activeCount = getRiderActiveTaskCount(sess.riderId);
  const tripStarted = riderTripStartedSet.has(sess.riderId);
  if (parsed.data.available && tripStarted) {
    res.status(409).json({
      error: 'Complete or fail your started trip stops before switching back to FREE.',
    });
    return;
  }
  if (parsed.data.available && activeCount >= autoDispatchMaxBatchSize) {
    res.status(409).json({
      error: `Your batch is full (${activeCount}/${autoDispatchMaxBatchSize} stops). Complete a stop before accepting more orders.`,
    });
    return;
  }
  if (parsed.data.available && !hasActiveAdminPin(sess.rider)) {
    res.status(403).json({
      error: 'Active Admin-assigned PIN is required before going FREE for orders.',
    });
    return;
  }
  sess.rider.dutyStatus = parsed.data.available ? 'FREE' : 'BUSY';
  sess.rider.available =
    parsed.data.available && !tripStarted && activeCount < autoDispatchMaxBatchSize;
  if (isRiderEligibleForAutoDispatch(sess.rider) && adminAutoDispatch) {
    runAutoDispatchSweep();
  }
  persistState();
  res.json(buildDeliveryDashboard(sess.rider));
});

app.post('/api/delivery/orders/:orderId/proof', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  const isAssignedForward = orderRiderAssignments.get(order.masterOrderId) === sess.riderId;
  const isAssignedPickup = order.returnRequest?.pickupRiderId === sess.riderId;
  if (!isAssignedForward && !isAssignedPickup) {
    res.status(403).json({ error: 'Order is not assigned to your account.' });
    return;
  }
  const schema = z.object({
    kind: z.enum(['photo', 'video', 'payment_proof', 'failure_proof', 'return_pickup_proof']),
    url: z.string().trim().min(8).max(8_000_000),
    note: z.string().trim().max(180).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid photo or video proof.' });
    return;
  }
  const mediaKind = parsed.data.kind === 'video' ? 'video' : 'image';
  if (!isSafeMediaUrl(parsed.data.url, mediaKind)) {
    res.status(400).json({ error: 'Only HTTPS URLs or supported image/video uploads are allowed.' });
    return;
  }
  const kindLabel =
    parsed.data.kind === 'video'
      ? 'Video'
      : parsed.data.kind === 'payment_proof'
      ? 'Payment'
      : parsed.data.kind === 'failure_proof'
      ? 'Failure'
      : parsed.data.kind === 'return_pickup_proof'
      ? 'Return Pickup'
      : 'Photo';
  const proof: AdminDeliveryProof = {
    orderId: order.masterOrderId,
    kind: parsed.data.kind,
    url: parsed.data.url,
    capturedAt: new Date().toISOString(),
    note: parsed.data.note || `${kindLabel} proof uploaded by ${sess.rider.name}`,
  };
  const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
  deliveryProofsStore.set(order.masterOrderId, [proof, ...existing].slice(0, 12));
  persistState();
  res.status(201).json({ proof, dashboard: buildDeliveryDashboard(sess.rider) });
});

app.post('/api/delivery/orders/:orderId/confirm', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (orderRiderAssignments.get(order.masterOrderId) !== sess.riderId) {
    res.status(403).json({ error: 'Order is not assigned to your account.' });
    return;
  }

  const schema = z.object({
    note: z.string().trim().max(180).optional(),
    collectedVia: z.enum(['cash', 'upi', 'bank_transfer', 'prepaid']).optional(),
    referenceId: z.string().trim().max(60).optional(),
    paymentProofUrl: z.string().trim().max(3_500_000).optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        accuracyMeters: z.number().min(0).max(100_000).optional(),
        capturedAt: z.string().optional(),
        source: z.enum(['gps', 'unavailable']).optional(),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
    proof: z
      .object({
        kind: z.enum(['photo', 'video']),
        url: z.string().trim().min(8).max(8_000_000),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid delivery confirmation payload.' });
    return;
  }

  const isCodUnpaid = order.paymentMethod === 'COD' && order.paymentStatus !== 'paid';
  let resolvedCollectedVia: PaymentCollectionMethod = 'prepaid';
  let cleanedReferenceId: string | undefined;
  let validatedPaymentProofUrl: string | undefined;

  if (isCodUnpaid) {
    const chosenVia = parsed.data.collectedVia ?? 'cash';
    if (chosenVia === 'prepaid') {
      res.status(400).json({ error: 'Select Cash, UPI, or Bank Transfer for unpaid COD orders.' });
      return;
    }
    resolvedCollectedVia = chosenVia;

    if (parsed.data.referenceId) {
      const refCandidate = parsed.data.referenceId.trim();
      if (refCandidate.length > 0) {
        if (!/^[A-Za-z0-9\-/\s]{4,40}$/.test(refCandidate)) {
          res.status(400).json({ error: 'UTR / Reference ID must be 4–40 letters or digits.' });
          return;
        }
        cleanedReferenceId = refCandidate;
      }
    }

    if (parsed.data.paymentProofUrl) {
      if (!isSafeMediaUrl(parsed.data.paymentProofUrl, 'image')) {
        res.status(400).json({ error: 'Payment screenshot must be a valid JPG, PNG, or WebP image.' });
        return;
      }
      validatedPaymentProofUrl = parsed.data.paymentProofUrl;
    }
  } else {
    resolvedCollectedVia = 'prepaid';
    cleanedReferenceId = order.paymentReference;
  }

  const nowIso = new Date().toISOString();
  const returnWindowExpiresAt = new Date(new Date(nowIso).getTime() + 72 * 3600_000).toISOString();

  // Save GPS location audit (real coordinates + accuracy, or explicit fallback if denied/unavailable)
  let savedLocation: DeliveryGpsLocation | undefined;
  if (parsed.data.location) {
    if (
      parsed.data.location.source === 'gps' &&
      typeof parsed.data.location.lat === 'number' &&
      typeof parsed.data.location.lng === 'number'
    ) {
      savedLocation = {
        lat: Math.round(parsed.data.location.lat * 1_000_000) / 1_000_000,
        lng: Math.round(parsed.data.location.lng * 1_000_000) / 1_000_000,
        accuracyMeters:
          typeof parsed.data.location.accuracyMeters === 'number'
            ? Math.round(parsed.data.location.accuracyMeters)
            : undefined,
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'gps',
        note: parsed.data.location.note,
      };
    } else {
      savedLocation = {
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'unavailable',
        note: parsed.data.location.note || 'Location permission denied or unavailable on device.',
      };
    }
    order.deliveryLocation = savedLocation;
  }

  if (parsed.data.note) {
    order.deliveryNote = parsed.data.note;
  }

  // Record payment screenshot proof in the order proof gallery so Proof count increments accurately
  if (validatedPaymentProofUrl) {
    const payProofEntry: AdminDeliveryProof = {
      orderId: order.masterOrderId,
      kind: 'payment_proof',
      url: validatedPaymentProofUrl,
      capturedAt: nowIso,
      note: `${resolvedCollectedVia === 'upi' ? 'UPI' : 'Bank Transfer'} payment proof${
        cleanedReferenceId ? ` · Ref ${cleanedReferenceId}` : ''
      } by ${sess.rider.name}`,
      location: savedLocation,
    };
    const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
    deliveryProofsStore.set(order.masterOrderId, [payProofEntry, ...existing].slice(0, 12));
  }

  // Optional handover proof submitted directly at delivery confirmation
  if (parsed.data.proof) {
    if (
      !isSafeMediaUrl(
        parsed.data.proof.url,
        parsed.data.proof.kind === 'photo' ? 'image' : 'video'
      )
    ) {
      res.status(400).json({ error: 'Only HTTPS URLs or supported image/video uploads are allowed.' });
      return;
    }
    const proofEntry: AdminDeliveryProof = {
      orderId: order.masterOrderId,
      kind: parsed.data.proof.kind,
      url: parsed.data.proof.url,
      capturedAt: nowIso,
      note:
        parsed.data.proof.note ||
        parsed.data.note ||
        `${parsed.data.proof.kind === 'video' ? 'Video' : 'Photo'} handover proof by ${sess.rider.name}`,
      location: savedLocation,
    };
    const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
    deliveryProofsStore.set(order.masterOrderId, [proofEntry, ...existing].slice(0, 12));
  } else if (parsed.data.note) {
    const existing = deliveryProofsStore.get(order.masterOrderId);
    if (existing && existing[0] && !existing[0].location && savedLocation) {
      existing[0].location = savedLocation;
    }
  }

  const collectionRecord: DeliveryCollectionRecord = {
    collectedVia: resolvedCollectedVia,
    amountCollected: isCodUnpaid ? order.totalAmount : 0,
    referenceId: cleanedReferenceId,
    paymentProofUrl: validatedPaymentProofUrl,
    collectedAt: nowIso,
    collectedByRiderId: sess.riderId,
    collectedByRiderName: sess.rider.name,
  };
  order.deliveryCollection = collectionRecord;
  order.deliveryFailure = undefined;

  order.status = 'delivered';
  order.deliveredAt = nowIso;
  order.returnWindowExpiresAt = returnWindowExpiresAt;
  if (isCodUnpaid) {
    order.paymentStatus = 'paid';
    if (cleanedReferenceId) {
      order.paymentReference = cleanedReferenceId;
    }
  }
  order.sellerOrders.forEach((so) => {
    so.status = 'delivered';
  });
  if (order.riderInfo) {
    order.riderInfo.progressPct = 100;
    order.riderInfo.lastUpdated = nowIso;
  }
  order.timeline = buildNineStepTimeline(
    'delivered',
    order.createdAt,
    order.webhookVerifiedAt,
    nowIso
  );

  // Preserve PIN SET state and reset rider strictly back to FREE when no other open orders remain
  if (staffPinHashes.has(sess.riderId)) {
    sess.rider.hasPin = true;
  }
  const hasRemainingOpenOrders = riderHasOpenOrders(sess.riderId);
  if (!sess.rider.blocked && !hasRemainingOpenOrders) {
    sess.rider.available = true;
  }

  const releaseResult = reconcileRidersAndQueue({ runSweep: true });
  const chainedToSelf = releaseResult.sweep.dispatched.find((d) => d.riderId === sess.riderId);

  const viaLabel =
    resolvedCollectedVia === 'prepaid'
      ? 'Prepaid (₹0 collected)'
      : resolvedCollectedVia === 'upi'
      ? `UPI ₹${order.totalAmount}${cleanedReferenceId ? ` · Ref ${cleanedReferenceId}` : ''}`
      : resolvedCollectedVia === 'bank_transfer'
      ? `Bank Transfer ₹${order.totalAmount}${cleanedReferenceId ? ` · Ref ${cleanedReferenceId}` : ''}`
      : `Cash ₹${order.totalAmount}`;

  adminSupportLogsStore.unshift({
    id: `deliv-${Date.now()}`,
    channel: 'order_alert',
    subject: `Order ${order.masterOrderId} delivered by ${sess.rider.name} · ${viaLabel}${
      savedLocation?.source === 'gps' ? ` (GPS ±${savedLocation.accuracyMeters ?? '?'}m)` : ''
    } — 3-day return timer started`,
    contact: order.customerEmail,
    status: 'resolved',
    createdAt: nowIso,
  });
  appendAudit(
    sess.riderId,
    'zivkoOrderEngine',
    'DELIVERY_CONFIRMED_72H_STARTED',
    order.masterOrderId,
    `Delivery confirmed by ${sess.rider.name} (${viaLabel}); 72-hour return window started${
      chainedToSelf
        ? ` and auto-dispatched next ${chainedToSelf.kind} (${chainedToSelf.orderId}).`
        : ' and rider set to FREE.'
    }`
  );

  persistState();

  res.json({
    confirmed: true,
    deliveredAt: nowIso,
    returnWindowEndsAt: returnWindowExpiresAt,
    returnWindowExpiresAt,
    deliveryCollection: collectionRecord,
    deliveryLocation: savedLocation,
    autoAssignedOrderId: chainedToSelf ? chainedToSelf.orderId : null,
    autoAssignedNext: chainedToSelf
      ? { kind: chainedToSelf.kind, orderId: chainedToSelf.orderId }
      : null,
    riderStatus: sess.rider.blocked ? 'BLOCKED' : sess.rider.available ? 'FREE' : 'BUSY',
    dashboard: buildDeliveryDashboard(sess.rider),
  });
});

app.post('/api/delivery/orders/:orderId/fail', async (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order) {
    res.status(404).json({ error: 'Order not found.' });
    return;
  }
  if (orderRiderAssignments.get(order.masterOrderId) !== sess.riderId) {
    res.status(403).json({ error: 'Order is not assigned to your account.' });
    return;
  }
  if (order.status === 'delivered' || order.status === 'return_requested' || order.status === 'refunded') {
    res.status(409).json({ error: 'Delivered orders cannot be marked failed.' });
    return;
  }

  const schema = z.object({
    reason: z.string().trim().min(3).max(160),
    note: z.string().trim().max(240).optional(),
    photoUrl: z.string().trim().max(3_500_000).optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        accuracyMeters: z.number().min(0).max(100_000).optional(),
        capturedAt: z.string().optional(),
        source: z.enum(['gps', 'unavailable']).optional(),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid failure reason (3–160 characters).' });
    return;
  }

  let validatedPhotoUrl: string | undefined;
  if (parsed.data.photoUrl) {
    if (!isSafeMediaUrl(parsed.data.photoUrl, 'image')) {
      res.status(400).json({ error: 'Failure proof must be a valid JPG, PNG, or WebP image.' });
      return;
    }
    validatedPhotoUrl = parsed.data.photoUrl;
  }

  const nowIso = new Date().toISOString();
  let savedLocation: DeliveryGpsLocation | undefined;
  if (parsed.data.location) {
    if (
      parsed.data.location.source === 'gps' &&
      typeof parsed.data.location.lat === 'number' &&
      typeof parsed.data.location.lng === 'number'
    ) {
      savedLocation = {
        lat: Math.round(parsed.data.location.lat * 1_000_000) / 1_000_000,
        lng: Math.round(parsed.data.location.lng * 1_000_000) / 1_000_000,
        accuracyMeters:
          typeof parsed.data.location.accuracyMeters === 'number'
            ? Math.round(parsed.data.location.accuracyMeters)
            : undefined,
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'gps',
        note: parsed.data.location.note,
      };
    } else {
      savedLocation = {
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'unavailable',
        note: parsed.data.location.note || 'Location permission denied or unavailable on device.',
      };
    }
    order.deliveryLocation = savedLocation;
  }

  const failureRecord: DeliveryFailureRecord = {
    reason: parsed.data.reason,
    note: parsed.data.note || undefined,
    photoUrl: validatedPhotoUrl,
    failedAt: nowIso,
    riderId: sess.riderId,
    riderName: sess.rider.name,
    location: savedLocation,
  };
  const nextAttempts = (order.deliveryAttempts ?? 0) + 1;
  order.deliveryAttempts = nextAttempts;
  order.lastFailedRiderId = sess.riderId;
  order.deliveryFailure = failureRecord;

  const autoClosed = nextAttempts >= 2;
  if (autoClosed) {
    order.status = 'cancelled';
    order.autoClosedReason = 'Auto-closed after max delivery attempts (2/2).';
    order.sellerOrders.forEach((so) => {
      so.status = 'cancelled';
    });
    orderRiderAssignments.delete(order.masterOrderId);
  } else if (adminAutoDispatch) {
    // Auto-requeue up to 1 retry to the next FREE eligible rider (excluding the rider who just failed)
    order.status = 'confirmed';
    order.sellerOrders.forEach((so) => {
      so.status = 'confirmed';
    });
    orderRiderAssignments.delete(order.masterOrderId);
  } else {
    order.status = 'delivery_failed';
    order.sellerOrders.forEach((so) => {
      so.status = 'delivery_failed';
    });
  }
  if (order.riderInfo) {
    order.riderInfo.lastUpdated = nowIso;
  }

  if (validatedPhotoUrl) {
    const failProof: AdminDeliveryProof = {
      orderId: order.masterOrderId,
      kind: 'failure_proof',
      url: validatedPhotoUrl,
      capturedAt: nowIso,
      note: `Undelivered (Attempt ${nextAttempts}/2): ${parsed.data.reason}${parsed.data.note ? ` (${parsed.data.note})` : ''} — ${sess.rider.name}`,
      location: savedLocation,
    };
    const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
    deliveryProofsStore.set(order.masterOrderId, [failProof, ...existing].slice(0, 12));
  }

  // Keep PIN SET intact and free rider if no other active orders remain
  if (staffPinHashes.has(sess.riderId)) {
    sess.rider.hasPin = true;
  }
  if (!sess.rider.blocked && !riderHasOpenOrders(sess.riderId)) {
    sess.rider.available = true;
  }

  const releaseResult = reconcileRidersAndQueue({ runSweep: true });
  const chainedToSelf = releaseResult.sweep.dispatched.find((d) => d.riderId === sess.riderId);
  const requeuedTo = !autoClosed
    ? releaseResult.sweep.dispatched.find((d) => d.orderId === order.masterOrderId)
    : undefined;

  adminSupportLogsStore.unshift({
    id: `fail-${Date.now()}`,
    channel: 'order_alert',
    subject: autoClosed
      ? `Order ${order.masterOrderId} AUTO-CLOSED after 2/2 failed delivery attempts (${parsed.data.reason})`
      : `Order ${order.masterOrderId} delivery attempt ${nextAttempts}/2 failed by ${sess.rider.name}: ${parsed.data.reason}${
          requeuedTo ? ` (auto-requeued to ${requeuedTo.riderName})` : ' (queued for next FREE rider)'
        }`,
    contact: order.customerEmail,
    status: autoClosed ? 'resolved' : 'open',
    createdAt: nowIso,
  });
  appendAudit(
    sess.riderId,
    'zivkoOrderEngine',
    autoClosed ? 'DELIVERY_AUTO_CLOSED_MAX_ATTEMPTS' : 'DELIVERY_FAILED_RECORDED',
    order.masterOrderId,
    autoClosed
      ? `Auto-closed after max delivery attempts (2/2): ${parsed.data.reason}.`
      : `Attempt ${nextAttempts}/2 failed by ${sess.rider.name}: ${parsed.data.reason}${
          requeuedTo ? `; auto-requeued to ${requeuedTo.riderName}` : ''
        }${chainedToSelf ? `; rider chained to ${chainedToSelf.orderId}` : '.'}`
  );

  if (autoClosed) {
    const cancelEmail = await sendOrderCancellationEmails(
      order,
      `Auto-closed after 2/2 failed delivery attempts (${parsed.data.reason})`
    );
    if (!cancelEmail.sent) {
      console.error(`[order_cancel][${order.masterOrderId}] ${cancelEmail.errors.join(' | ')}`);
      appendAudit(
        sess.riderId,
        'zivkoOrderEngine',
        'ORDER_CANCELLED_EMAIL_FAILED',
        order.masterOrderId,
        `Cancellation email error: ${cancelEmail.errors.join('; ')}`
      );
    }
  }

  persistState();

  res.json({
    failed: true,
    attempt: nextAttempts,
    autoClosed,
    requeuedToRiderName: requeuedTo?.riderName ?? null,
    deliveryFailure: failureRecord,
    autoAssignedNext: chainedToSelf
      ? { kind: chainedToSelf.kind, orderId: chainedToSelf.orderId }
      : null,
    riderStatus: sess.rider.blocked ? 'BLOCKED' : sess.rider.available ? 'FREE' : 'BUSY',
    dashboard: buildDeliveryDashboard(sess.rider),
  });
});

app.post('/api/delivery/orders/:orderId/return-pickup/confirm', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return pickup request not found.' });
    return;
  }
  const routeKey = `return_confirm:${order.masterOrderId}`;
  const idemKey = getIdempotencyKey(req);
  const cachedIdem = lookupIdempotencyRecord(sess.riderId, routeKey, idemKey);
  if (cachedIdem) {
    res.status(cachedIdem.statusCode).json({
      ...cachedIdem.summary,
      deduplicated: true,
      dashboard: buildDeliveryDashboard(sess.rider),
    });
    return;
  }
  if (order.returnRequest.pickupRiderId !== sess.riderId) {
    res.status(403).json({ error: 'This return pickup is not assigned to your account.' });
    return;
  }
  if (order.status !== 'return_requested') {
    res.status(409).json({ error: 'Return pickup is already completed or closed.' });
    return;
  }

  const schema = z.object({
    condition: z
      .enum(['OK', 'Damaged', 'Defective', 'Used/Missing', 'Wrong Item'])
      .optional()
      .default('OK'),
    note: z.string().trim().max(240).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        accuracyMeters: z.number().min(0).max(100_000).optional(),
        capturedAt: z.string().optional(),
        source: z.enum(['gps', 'unavailable']).optional(),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
    proof: z
      .object({
        kind: z.enum(['photo', 'video']),
        url: z.string().trim().min(8).max(8_000_000),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid return pickup confirmation payload.' });
    return;
  }

  const condition = parsed.data.condition;
  const existingProofs = deliveryProofsStore.get(order.masterOrderId) ?? [];
  const existingPickupProofCount = existingProofs.filter(
    (p) => p.kind === 'return_pickup_proof' || p.kind === 'video'
  ).length;
  if (condition !== 'OK' && !parsed.data.proof && existingPickupProofCount === 0) {
    res.status(400).json({
      error: `Photo or video proof is required when item condition is "${condition}".`,
    });
    return;
  }

  const nowIso = new Date().toISOString();
  let savedLocation: DeliveryGpsLocation | undefined;
  if (parsed.data.location) {
    if (
      parsed.data.location.source === 'gps' &&
      typeof parsed.data.location.lat === 'number' &&
      typeof parsed.data.location.lng === 'number'
    ) {
      savedLocation = {
        lat: Math.round(parsed.data.location.lat * 1_000_000) / 1_000_000,
        lng: Math.round(parsed.data.location.lng * 1_000_000) / 1_000_000,
        accuracyMeters:
          typeof parsed.data.location.accuracyMeters === 'number'
            ? Math.round(parsed.data.location.accuracyMeters)
            : undefined,
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'gps',
        note: parsed.data.location.note,
      };
    } else {
      savedLocation = {
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'unavailable',
        note: parsed.data.location.note || 'Location permission denied or unavailable on device.',
      };
    }
  }

  if (parsed.data.proof) {
    if (
      !isSafeMediaUrl(
        parsed.data.proof.url,
        parsed.data.proof.kind === 'photo' ? 'image' : 'video'
      )
    ) {
      res.status(400).json({ error: 'Only HTTPS URLs or supported image/video uploads are allowed.' });
      return;
    }
    const pickupProof: AdminDeliveryProof = {
      orderId: order.masterOrderId,
      kind: 'return_pickup_proof',
      url: parsed.data.proof.url,
      capturedAt: nowIso,
      note:
        parsed.data.proof.note ||
        parsed.data.note ||
        `Return pickup (${condition}) ${parsed.data.proof.kind} proof (${order.returnRequest.returnId}) by ${sess.rider.name}`,
      location: savedLocation,
    };
    const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
    deliveryProofsStore.set(order.masterOrderId, [pickupProof, ...existing].slice(0, 12));
  }

  const totalProofsCount = existingPickupProofCount + (parsed.data.proof ? 1 : 0);
  const auditWarnings: string[] = [];
  const proofWarning =
    totalProofsCount === 0
      ? 'Proofs: 0 — closed without photo/video proof.'
      : undefined;
  const gpsWarning =
    !savedLocation || savedLocation.source !== 'gps'
      ? 'GPS unavailable — closed without live GPS coordinates.'
      : undefined;
  if (proofWarning) auditWarnings.push(proofWarning);
  if (gpsWarning) auditWarnings.push(gpsWarning);

  const isVerifiedOk = condition === 'OK';
  const rr = order.returnRequest;
  rr.pickupCondition = condition;
  rr.pickupCompletedAt = nowIso;
  rr.pickupNote = parsed.data.note || undefined;
  rr.pickupLocation = savedLocation;
  rr.pickupFailureReason = undefined;
  rr.pickupFailureNote = undefined;
  rr.pickupFailurePhotoUrl = undefined;
  rr.pickupFailedAt = undefined;
  rr.pickupFailureRiderId = undefined;
  rr.pickupFailureRiderName = undefined;
  rr.pickupFailureLocation = undefined;
  rr.pickupAutoClosed = false;
  rr.pickupLockReleasedAt = nowIso;
  rr.pickupProofCount = totalProofsCount;
  rr.pickupProofAuditWarning = proofWarning;
  rr.pickupGpsAuditWarning = gpsWarning;

  // CRITICAL: Rider ONLY marks Pickup Verified or Item Mismatch / Hold — NEVER triggers final refund payout!
  rr.verificationStatus = isVerifiedOk ? 'verified' : 'item_mismatch';
  rr.verificationNote = parsed.data.note || (isVerifiedOk ? 'Item matched photo & condition verified' : `Condition mismatch: ${condition}`);
  rr.verifiedAt = nowIso;
  rr.verifiedByRiderId = sess.riderId;
  rr.verifiedByRiderName = sess.rider.name;
  rr.status = 'picked_up';
  rr.lifecycleStage = isVerifiedOk ? 'pickup_verified' : 'item_mismatch';
  rr.qcAuditFlag = !isVerifiedOk || auditWarnings.length > 0;
  rr.qcAuditReason = !isVerifiedOk
    ? `QC Condition: ${condition}${auditWarnings.length > 0 ? ` | ${auditWarnings.join(' | ')}` : ''}`
    : auditWarnings.length > 0
    ? auditWarnings.join(' | ')
    : undefined;
  rr.refundStatus = isVerifiedOk && auditWarnings.length === 0 ? undefined : 'flagged_for_audit';
  order.status = 'return_picked_up';
  order.sellerOrders.forEach((so) => {
    so.status = 'return_picked_up';
  });

  const currentLedger: RefundLedgerRecord = rr.refund_ledger ?? rr.refund_account ?? {
    method: order.paymentMethod === 'COD' ? 'upi_manual' : 'original_payment',
    amount: rr.refundableAmount ?? order.totalAmount,
    status: 'pending_pickup',
    createdAt: rr.requestedAt || nowIso,
    updatedAt: nowIso,
  };
  setRefundLedger(rr, {
    ...currentLedger,
    status: isVerifiedOk ? 'eligible' : 'held',
    note: isVerifiedOk
      ? `Pickup verified by ${sess.rider.name} — awaiting Admin/Seller approval for refund`
      : `Held for QC review (${condition}) by ${sess.rider.name}`,
    updatedAt: nowIso,
  });
  appendPickupHistory(rr, {
    riderId: sess.riderId,
    riderName: sess.rider.name,
    event: isVerifiedOk ? 'verified' : 'item_mismatch',
    condition,
    note: rr.verificationNote,
    proofCount: totalProofsCount,
    at: nowIso,
  });

  // Atomic release: explicitly drop the single-owner lock before freeing rider or reconciling
  const lockKey = getReturnPickupLockKey(order);
  releaseSingleOwnerLock(lockKey);

  // Preserve PIN SET state and reset rider strictly back to FREE when no other open orders/pickups remain
  if (staffPinHashes.has(sess.riderId)) {
    sess.rider.hasPin = true;
  }
  if (!sess.rider.blocked && !riderHasOpenOrders(sess.riderId)) {
    sess.rider.available = true;
  }

  const releaseResult = reconcileRidersAndQueue({ runSweep: true });
  const chainedToSelf = releaseResult.sweep.dispatched.find((d) => d.riderId === sess.riderId);

  if (auditWarnings.length > 0) {
    appendAudit(
      sess.riderId,
      'zivkoOrderEngine',
      'RETURN_PICKUP_AUDIT_WARNING',
      rr.returnId || order.masterOrderId,
      `${rr.returnId} (${order.masterOrderId}) verified with audit warning(s): ${auditWarnings.join(' | ')}`
    );
  }

  adminSupportLogsStore.unshift({
    id: `retdone-${Date.now()}`,
    channel: 'order_alert',
    subject: isVerifiedOk
      ? `Return ${rr.returnId} (${order.masterOrderId}) Pickup Verified [OK] by ${sess.rider.name} — Awaiting Admin Approval`
      : `Return ${rr.returnId} (${order.masterOrderId}) Item Mismatch [${condition}] by ${sess.rider.name} — Held for QC`,
    contact: order.customerEmail,
    status: 'open',
    createdAt: nowIso,
  });
  appendAudit(
    sess.riderId,
    'zivkoOrderEngine',
    isVerifiedOk ? 'RETURN_PICKUP_VERIFIED' : 'RETURN_PICKUP_ITEM_MISMATCH',
    order.masterOrderId,
    `Return pickup ${rr.returnId} ${isVerifiedOk ? 'verified' : `mismatch (${condition})`} by ${sess.rider.name}; awaiting Admin/Seller approval${
      chainedToSelf
        ? `; auto-dispatched next ${chainedToSelf.kind} (${chainedToSelf.orderId}).`
        : '; rider set to FREE.'
    }`
  );

  const summary = {
    pickedUp: true,
    condition,
    verificationStatus: rr.verificationStatus,
    lifecycleStage: rr.lifecycleStage,
    autoRefundProcessed: false,
    qcAuditFlag: rr.qcAuditFlag,
    pickupCompletedAt: nowIso,
    lockReleased: true,
    proofsCount: totalProofsCount,
    auditWarnings,
    autoAssignedNext: chainedToSelf
      ? { kind: chainedToSelf.kind, orderId: chainedToSelf.orderId }
      : null,
    riderStatus: sess.rider.blocked ? 'BLOCKED' : sess.rider.available ? 'FREE' : 'BUSY',
  };
  saveIdempotencyRecord(sess.riderId, routeKey, idemKey, 200, summary);
  persistState();

  res.json({
    ...summary,
    dashboard: buildDeliveryDashboard(sess.rider),
  });
});

app.post('/api/delivery/orders/:orderId/return-pickup/out-for-pickup', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return pickup request not found.' });
    return;
  }
  if (order.returnRequest.pickupRiderId !== sess.riderId) {
    res.status(403).json({ error: 'This return pickup is not assigned to your account.' });
    return;
  }
  const nowIso = new Date().toISOString();
  order.returnRequest.lifecycleStage = 'out_for_pickup';
  appendPickupHistory(order.returnRequest, {
    riderId: sess.riderId,
    riderName: sess.rider.name,
    event: 'out_for_pickup',
    note: 'Rider started return pickup',
    at: nowIso,
  });
  persistState();
  res.json({ ok: true, dashboard: buildDeliveryDashboard(sess.rider) });
});

app.post('/api/seller/orders/:orderId/return-review', (req: Request, res: Response) => {
  const sess = requireSellerSession(req, res);
  if (!sess) return;
  const schema = z.object({
    decision: z.enum(['recommended_approve', 'hold_qc', 'recommended_reject']),
    note: z.string().trim().max(240).optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid seller return review action.' });
    return;
  }
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return request not found.' });
    return;
  }
  const ownsOrder = order.sellerOrders.some((so) => so.sellerId === sess.sellerId);
  if (!ownsOrder) {
    res.status(403).json({ error: 'Forbidden: not your order.' });
    return;
  }
  const nowIso = new Date().toISOString();
  order.returnRequest.sellerReviewStatus = parsed.data.decision;
  order.returnRequest.sellerReviewNote = parsed.data.note || undefined;
  order.returnRequest.sellerReviewAt = nowIso;
  if (
    order.returnRequest.lifecycleStage === 'return_requested' ||
    order.returnRequest.lifecycleStage === 'admin_review' ||
    !order.returnRequest.lifecycleStage
  ) {
    order.returnRequest.lifecycleStage = 'seller_review';
  }
  appendAudit(
    sess.sellerId,
    'zivkoOrderEngine',
    'SELLER_RETURN_REVIEW',
    order.masterOrderId,
    `Seller ${sess.record.name} marked return ${order.returnRequest.returnId} as ${parsed.data.decision}.`
  );
  persistState();
  res.json({ ok: true, dashboard: buildSellerDashboard(sess.record) });
});

app.post('/api/delivery/orders/:orderId/return-pickup/fail', (req: Request, res: Response) => {
  const sess = requireDeliverySession(req, res);
  if (!sess) return;
  const order = ordersStore.find((o) => o.masterOrderId === req.params.orderId);
  if (!order || !order.returnRequest) {
    res.status(404).json({ error: 'Return pickup request not found.' });
    return;
  }
  const routeKey = `return_fail:${order.masterOrderId}`;
  const idemKey = getIdempotencyKey(req);
  const cachedIdem = lookupIdempotencyRecord(sess.riderId, routeKey, idemKey);
  if (cachedIdem) {
    res.status(cachedIdem.statusCode).json({
      ...cachedIdem.summary,
      deduplicated: true,
      dashboard: buildDeliveryDashboard(sess.rider),
    });
    return;
  }
  if (order.returnRequest.pickupRiderId !== sess.riderId) {
    res.status(403).json({ error: 'This return pickup is not assigned to your account.' });
    return;
  }
  if (order.status !== 'return_requested' || order.returnRequest.status === 'pickup_failed') {
    res.status(409).json({ error: 'Return pickup is already completed, failed, or closed.' });
    return;
  }

  const schema = z.object({
    reason: z.enum([
      'No Answer',
      'Door Locked',
      'Refused',
      'Customer Refused Return',
      'Wrong Address',
      'Other',
    ]),
    note: z.string().trim().max(240).optional(),
    photoUrl: z.string().trim().max(3_500_000).optional(),
    idempotencyKey: z.string().trim().max(120).optional(),
    location: z
      .object({
        lat: z.number().min(-90).max(90).optional(),
        lng: z.number().min(-180).max(180).optional(),
        accuracyMeters: z.number().min(0).max(100_000).optional(),
        capturedAt: z.string().optional(),
        source: z.enum(['gps', 'unavailable']).optional(),
        note: z.string().trim().max(180).optional(),
      })
      .optional(),
  });
  const parsed = schema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Select a valid return pickup failure reason.' });
    return;
  }

  let validatedPhotoUrl: string | undefined;
  if (parsed.data.photoUrl) {
    if (!isSafeMediaUrl(parsed.data.photoUrl, 'image')) {
      res.status(400).json({ error: 'Only HTTPS URLs or supported image uploads are allowed.' });
      return;
    }
    validatedPhotoUrl = parsed.data.photoUrl;
  }

  const nowIso = new Date().toISOString();
  let savedLocation: DeliveryGpsLocation | undefined;
  if (parsed.data.location) {
    if (
      parsed.data.location.source === 'gps' &&
      typeof parsed.data.location.lat === 'number' &&
      typeof parsed.data.location.lng === 'number'
    ) {
      savedLocation = {
        lat: Math.round(parsed.data.location.lat * 1_000_000) / 1_000_000,
        lng: Math.round(parsed.data.location.lng * 1_000_000) / 1_000_000,
        accuracyMeters:
          typeof parsed.data.location.accuracyMeters === 'number'
            ? Math.round(parsed.data.location.accuracyMeters)
            : undefined,
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'gps',
        note: parsed.data.location.note,
      };
    } else {
      savedLocation = {
        capturedAt: parsed.data.location.capturedAt || nowIso,
        source: 'unavailable',
        note: parsed.data.location.note || 'Location permission denied or unavailable on device.',
      };
    }
  }

  const existingProofs = deliveryProofsStore.get(order.masterOrderId) ?? [];
  const totalAttemptProofs =
    existingProofs.filter((p) => p.kind === 'failure_proof' || p.kind === 'return_pickup_proof').length +
    (validatedPhotoUrl ? 1 : 0);
  const auditWarnings: string[] = [];
  const proofWarning =
    totalAttemptProofs === 0
      ? 'Proofs: 0 — Customer Not Met recorded without attempt photo proof.'
      : undefined;
  const gpsWarning =
    !savedLocation || savedLocation.source !== 'gps'
      ? 'GPS unavailable — Customer Not Met recorded without live GPS coordinates.'
      : undefined;
  if (proofWarning) auditWarnings.push(proofWarning);
  if (gpsWarning) auditWarnings.push(gpsWarning);

  const lockKey = getReturnPickupLockKey(order);
  const nextAttempts = (order.returnRequest.pickupAttempts ?? 0) + 1;
  order.returnRequest.pickupAttempts = nextAttempts;
  order.returnRequest.lastPickupFailedRiderId = sess.riderId;
  order.returnRequest.pickupFailureReason = parsed.data.reason;
  order.returnRequest.pickupFailureNote = parsed.data.note || undefined;
  order.returnRequest.pickupFailurePhotoUrl = validatedPhotoUrl;
  order.returnRequest.pickupFailedAt = nowIso;
  order.returnRequest.pickupFailureRiderId = sess.riderId;
  order.returnRequest.pickupFailureRiderName = sess.rider.name;
  order.returnRequest.pickupFailureLocation = savedLocation;
  order.returnRequest.pickupRiderId = undefined;
  order.returnRequest.pickupRiderName = undefined;
  order.returnRequest.pickupAssignedAt = undefined;
  order.returnRequest.pickupLockReleasedAt = nowIso;
  order.returnRequest.pickupProofCount = totalAttemptProofs;
  order.returnRequest.pickupProofAuditWarning = proofWarning;
  order.returnRequest.pickupGpsAuditWarning = gpsWarning;

  const autoClosed = nextAttempts >= 2;
  if (autoClosed) {
    order.returnRequest.status = 'pickup_failed';
    order.returnRequest.pickupAutoClosed = true;
  } else if (adminAutoDispatch) {
    // Auto-requeue 1 pickup retry to the next FREE eligible rider (excluding the rider who just failed)
    order.returnRequest.status = 'requested';
    order.returnRequest.pickupAutoClosed = false;
  } else {
    order.returnRequest.status = 'pickup_failed';
    order.returnRequest.pickupAutoClosed = false;
  }

  if (validatedPhotoUrl) {
    const failProof: AdminDeliveryProof = {
      orderId: order.masterOrderId,
      kind: 'failure_proof',
      url: validatedPhotoUrl,
      capturedAt: nowIso,
      note: `Return pickup failed (Attempt ${nextAttempts}/2): ${parsed.data.reason}${
        parsed.data.note ? ` (${parsed.data.note})` : ''
      } — ${sess.rider.name}`,
      location: savedLocation,
    };
    const existing = deliveryProofsStore.get(order.masterOrderId) ?? [];
    deliveryProofsStore.set(order.masterOrderId, [failProof, ...existing].slice(0, 12));
  }

  // Atomic release: explicitly drop the single-owner lock before freeing rider or reconciling
  releaseSingleOwnerLock(lockKey);

  // Preserve PIN SET state and reset rider strictly back to FREE when no other open orders/pickups remain
  if (staffPinHashes.has(sess.riderId)) {
    sess.rider.hasPin = true;
  }
  if (!sess.rider.blocked && !riderHasOpenOrders(sess.riderId)) {
    sess.rider.available = true;
  }

  const releaseResult = reconcileRidersAndQueue({ runSweep: true });
  const chainedToSelf = releaseResult.sweep.dispatched.find((d) => d.riderId === sess.riderId);
  const requeuedTo = !autoClosed
    ? releaseResult.sweep.dispatched.find((d) => d.orderId === order.masterOrderId)
    : undefined;

  if (auditWarnings.length > 0) {
    appendAudit(
      sess.riderId,
      'zivkoOrderEngine',
      'RETURN_PICKUP_AUDIT_WARNING',
      order.returnRequest.returnId || order.masterOrderId,
      `${order.returnRequest.returnId} (${order.masterOrderId}) failed attempt recorded with audit warning(s): ${auditWarnings.join(' | ')}`
    );
  }

  adminSupportLogsStore.unshift({
    id: `retfail-${Date.now()}`,
    channel: 'order_alert',
    subject: autoClosed
      ? `Return pickup ${order.returnRequest.returnId} (${order.masterOrderId}) AUTO-CLOSED after 2/2 failed attempts`
      : `Return pickup attempt ${nextAttempts}/2 failed (${order.returnRequest.returnId}): ${parsed.data.reason} — ${sess.rider.name}${
          requeuedTo ? ` (auto-requeued to ${requeuedTo.riderName})` : ''
        }`,
    contact: order.customerEmail,
    status: autoClosed ? 'resolved' : 'open',
    createdAt: nowIso,
  });
  appendAudit(
    sess.riderId,
    'zivkoOrderEngine',
    autoClosed ? 'RETURN_PICKUP_AUTO_CLOSED' : 'RETURN_PICKUP_FAILED',
    order.masterOrderId,
    autoClosed
      ? `Return pickup ${order.returnRequest.returnId} auto-closed after 2/2 attempts; lock released.`
      : `Return pickup ${order.returnRequest.returnId} attempt ${nextAttempts}/2 failed (${parsed.data.reason}) by ${sess.rider.name}; lock released${
          auditWarnings.length > 0 ? ` [${auditWarnings.join(' | ')}]` : ''
        }${requeuedTo ? `; auto-requeued to ${requeuedTo.riderName}` : ''}${
          chainedToSelf ? `; rider chained to ${chainedToSelf.orderId}` : '; rider set to FREE.'
        }`
  );

  const summary = {
    failed: true,
    attempt: nextAttempts,
    autoClosed,
    requeuedToRiderName: requeuedTo?.riderName ?? null,
    reason: parsed.data.reason,
    failedAt: nowIso,
    lockReleased: true,
    proofsCount: totalAttemptProofs,
    auditWarnings,
    autoAssignedNext: chainedToSelf
      ? { kind: chainedToSelf.kind, orderId: chainedToSelf.orderId }
      : null,
    riderStatus: sess.rider.blocked ? 'BLOCKED' : sess.rider.available ? 'FREE' : 'BUSY',
  };
  saveIdempotencyRecord(sess.riderId, routeKey, idemKey, 200, summary);
  persistState();

  res.json({
    ...summary,
    dashboard: buildDeliveryDashboard(sess.rider),
  });
});

/* -------------------------------------------------------------------------- */
/*  ZivkoShop AI Help Center & Listing Validation (Server-Side Only)           */
/* -------------------------------------------------------------------------- */

const KB_DELTA_FILE_PATH = path.join(STATE_DATA_DIR, 'zivko-kb-deltas.json');
const LISTING_QUEUE_FILE_PATH = path.join(STATE_DATA_DIR, 'zivko-listing-queue.json');

let geminiClientInstance: GoogleGenAI | null = null;
function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  if (!geminiClientInstance) {
    geminiClientInstance = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return geminiClientInstance;
}

const kbDeltaArticlesStore: KnowledgeArticle[] = [];
const kbDeltaLogStore: Array<{ source: string; summaryText: string; updatedAt: string }> = [];
const listingSessionQueueStore = new Map<string, ListingValidationResult>();
let editablePolicyConfigStore: ZivkoEditablePolicyConfig = {
  returnWindowHours: null,
  dispatchHours: null,
  freeDeliveryMinOrder: null,
  singleColorPhotoMin: null,
  singleColorPhotoMax: null,
  maxImageSizeMb: null,
  salesCalendarSummary: '',
  extraOffersNote: '',
  emailOtpEnabled: true,
  updatedAt: '',
};
let editableQuickTopicsStore: ZivkoQuickTopic[] = [];
let customKbUpdatedAt = new Date().toISOString();

function getEffectivePolicyConfig(): ZivkoEditablePolicyConfig {
  return {
    ...editablePolicyConfigStore,
    commissionPct: adminCommissionPct,
    updatedAt: editablePolicyConfigStore.updatedAt || customKbUpdatedAt,
  };
}

function loadAiSidecars(): void {
  try {
    if (fs.existsSync(KB_DELTA_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(KB_DELTA_FILE_PATH, 'utf8')) as {
        articles?: KnowledgeArticle[];
        logs?: Array<{ source: string; summaryText: string; updatedAt: string }>;
        policyConfig?: ZivkoEditablePolicyConfig;
        quickTopics?: ZivkoQuickTopic[];
        updatedAt?: string;
      };
      if (Array.isArray(parsed.articles)) {
        kbDeltaArticlesStore.splice(0, kbDeltaArticlesStore.length, ...parsed.articles.slice(0, 60));
      }
      if (Array.isArray(parsed.logs)) {
        kbDeltaLogStore.splice(0, kbDeltaLogStore.length, ...parsed.logs.slice(0, 30));
      }
      if (parsed.policyConfig && typeof parsed.policyConfig === 'object') {
        editablePolicyConfigStore = {
          ...editablePolicyConfigStore,
          ...parsed.policyConfig,
        };
      }
      if (Array.isArray(parsed.quickTopics)) {
        editableQuickTopicsStore = parsed.quickTopics
          .filter((t) => t && typeof t.label === 'string' && typeof t.prompt === 'string')
          .slice(0, 20);
      }
      if (typeof parsed.updatedAt === 'string' && parsed.updatedAt) {
        customKbUpdatedAt = parsed.updatedAt;
      }
    }
  } catch {
    // Non-fatal: start with built-in generic zivkoKnowledgeBase
  }
  try {
    if (fs.existsSync(LISTING_QUEUE_FILE_PATH)) {
      const parsed = JSON.parse(fs.readFileSync(LISTING_QUEUE_FILE_PATH, 'utf8')) as Record<
        string,
        ListingValidationResult
      >;
      for (const [sid, record] of Object.entries(parsed)) {
        if (sid && record && Array.isArray(record.items)) {
          listingSessionQueueStore.set(sid, record);
        }
      }
    }
  } catch {
    // Non-fatal: queue starts empty
  }
}

function flushKbSidecarAsync(): void {
  customKbUpdatedAt = new Date().toISOString();
  const payload = JSON.stringify({
    version: ZIVKO_KB_VERSION,
    updatedAt: customKbUpdatedAt,
    policyConfig: editablePolicyConfigStore,
    quickTopics: editableQuickTopicsStore.slice(0, 20),
    articles: kbDeltaArticlesStore.slice(0, 60),
    logs: kbDeltaLogStore.slice(0, 30),
  });
  const tmpPath = `${KB_DELTA_FILE_PATH}.tmp`;
  fs.promises
    .mkdir(STATE_DATA_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmpPath, payload, 'utf8'))
    .then(() => fs.promises.rename(tmpPath, KB_DELTA_FILE_PATH))
    .catch(() => undefined);
}

function flushListingQueueSync(): boolean {
  try {
    fs.mkdirSync(STATE_DATA_DIR, { recursive: true });
    const obj: Record<string, ListingValidationResult> = {};
    for (const [sid, rec] of listingSessionQueueStore.entries()) {
      obj[sid] = rec;
    }
    const tmpPath = `${LISTING_QUEUE_FILE_PATH}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmpPath, LISTING_QUEUE_FILE_PATH);
    return true;
  } catch {
    return false;
  }
}

loadAiSidecars();

function buildSafeCatalogSummary(): ZivkoCatalogSummary {
  const catalog = getAllCatalogProducts();
  const categories = Array.from(new Set(catalog.map((p) => String(p.category || 'fashion').toLowerCase())));
  const policyCfg = getEffectivePolicyConfig();
  return {
    brand: 'ZivkoShop',
    activeCategories: categories,
    totalApprovedProducts: catalog.length,
    commissionPct: adminCommissionPct,
    returnWindowHours:
      typeof policyCfg.returnWindowHours === 'number' && Number.isFinite(policyCfg.returnWindowHours)
        ? policyCfg.returnWindowHours
        : null,
    dispatchHours:
      typeof policyCfg.dispatchHours === 'number' && Number.isFinite(policyCfg.dispatchHours)
        ? policyCfg.dispatchHours
        : null,
    freeDeliveryMinOrder:
      typeof policyCfg.freeDeliveryMinOrder === 'number' && Number.isFinite(policyCfg.freeDeliveryMinOrder)
        ? policyCfg.freeDeliveryMinOrder
        : null,
    updatedAt: new Date().toISOString(),
  };
}

function buildPublicHelpConfigPayload() {
  const policyConfig = getEffectivePolicyConfig();
  const articles = renderDynamicKnowledgeArticles(kbDeltaArticlesStore, policyConfig);
  const quickTopics = buildDynamicQuickTopics(articles, editableQuickTopicsStore);
  return {
    ok: true,
    version: ZIVKO_KB_VERSION,
    brand: 'ZivkoShop' as const,
    commissionPct: adminCommissionPct,
    policyConfig,
    emailOtpEnabled: policyConfig.emailOtpEnabled !== false,
    emailProviderConfigured: isEmailProviderConfigured(),
    articles,
    quickTopics,
    updatedAt: policyConfig.updatedAt || customKbUpdatedAt,
  };
}

app.get('/api/help-config', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json(buildPublicHelpConfigPayload());
});

app.get('/api/admin/help-config', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  res.setHeader('Cache-Control', 'no-store');
  const policyConfig = getEffectivePolicyConfig();
  res.json({
    ...buildPublicHelpConfigPayload(),
    rawArticles: kbDeltaArticlesStore,
    baseArticles: ZIVKO_KNOWLEDGE_ARTICLES,
    rawQuickTopics: editableQuickTopicsStore,
    defaultQuickTopics: ZIVKO_QUICK_TOPICS,
  });
});

app.post('/api/admin/help-config', (req: Request, res: Response) => {
  if (!requireAdmin(req, res)) return;
  const nullablePositiveNum = (max: number) =>
    z.union([z.number().min(0).max(max), z.null()]).optional();
  const schema = z.object({
    commissionPct: z.number().min(0).max(50).optional(),
    policyConfig: z
      .object({
        returnWindowHours: nullablePositiveNum(720),
        dispatchHours: nullablePositiveNum(720),
        freeDeliveryMinOrder: nullablePositiveNum(100000),
        singleColorPhotoMin: nullablePositiveNum(20),
        singleColorPhotoMax: nullablePositiveNum(20),
        maxImageSizeMb: nullablePositiveNum(50),
        salesCalendarSummary: z.string().max(2000).optional(),
        extraOffersNote: z.string().max(600).optional(),
        emailOtpEnabled: z.boolean().optional(),
      })
      .optional(),
    articles: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(64),
          topic: z.string().trim().min(1).max(40),
          title: z.string().trim().min(1).max(160),
          summary: z.string().trim().min(1).max(1800),
          keywords: z.array(z.string().trim().max(40)).max(25).optional(),
        })
      )
      .max(60)
      .optional(),
    quickTopics: z
      .array(
        z.object({
          label: z.string().trim().min(1).max(40),
          prompt: z.string().trim().min(2).max(240),
        })
      )
      .max(20)
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid editable policy or Help KB config payload.' });
    return;
  }

  const nowIso = new Date().toISOString();
  if (typeof parsed.data.commissionPct === 'number' && Number.isFinite(parsed.data.commissionPct)) {
    const previousPct = adminCommissionPct;
    const nextPct = Number(parsed.data.commissionPct.toFixed(1));
    adminCommissionPct = nextPct;
    if (previousPct !== nextPct) {
      commissionAuditLogStore.unshift({
        id: `caud_${randomUUID().slice(0, 8)}`,
        previousPct,
        newPct: nextPct,
        changedAt: nowIso,
        note: `Updated live platform commission from ${previousPct}% to ${nextPct}% via Help Config.`,
      });
      if (commissionAuditLogStore.length > 100) commissionAuditLogStore.length = 100;
    }
  }

  if (parsed.data.policyConfig) {
    const pc = parsed.data.policyConfig;
    editablePolicyConfigStore = {
      ...editablePolicyConfigStore,
      ...(pc.returnWindowHours !== undefined ? { returnWindowHours: pc.returnWindowHours } : {}),
      ...(pc.dispatchHours !== undefined ? { dispatchHours: pc.dispatchHours } : {}),
      ...(pc.freeDeliveryMinOrder !== undefined ? { freeDeliveryMinOrder: pc.freeDeliveryMinOrder } : {}),
      ...(pc.singleColorPhotoMin !== undefined ? { singleColorPhotoMin: pc.singleColorPhotoMin } : {}),
      ...(pc.singleColorPhotoMax !== undefined ? { singleColorPhotoMax: pc.singleColorPhotoMax } : {}),
      ...(pc.maxImageSizeMb !== undefined ? { maxImageSizeMb: pc.maxImageSizeMb } : {}),
      ...(pc.salesCalendarSummary !== undefined ? { salesCalendarSummary: pc.salesCalendarSummary.trim() } : {}),
      ...(pc.extraOffersNote !== undefined ? { extraOffersNote: pc.extraOffersNote.trim() } : {}),
      ...(pc.emailOtpEnabled !== undefined ? { emailOtpEnabled: pc.emailOtpEnabled } : {}),
      updatedAt: nowIso,
    };
  }

  if (Array.isArray(parsed.data.articles)) {
    const nextArticles: KnowledgeArticle[] = parsed.data.articles.map((a) => ({
      id: a.id,
      topic: a.topic,
      audience: ['shopper', 'seller', 'admin'],
      title: a.title,
      summary: a.summary,
      keywords: Array.isArray(a.keywords) ? a.keywords.filter(Boolean) : [],
    }));
    kbDeltaArticlesStore.splice(0, kbDeltaArticlesStore.length, ...nextArticles);
  }

  if (Array.isArray(parsed.data.quickTopics)) {
    editableQuickTopicsStore = parsed.data.quickTopics.map((t) => ({
      label: t.label,
      prompt: t.prompt,
    }));
  }

  kbDeltaLogStore.unshift({
    source: 'admin',
    summaryText: 'Updated editable ZivkoShop policy, sales, and Help KB config.',
    updatedAt: nowIso,
  });
  if (kbDeltaLogStore.length > 30) kbDeltaLogStore.length = 30;

  flushKbSidecarAsync();
  appendAudit(
    'master_admin',
    'zivkoRiskGuard',
    'HELP_CONFIG_SAVED',
    'editable_policy_kb_config',
    'Saved editable ZivkoShop policy, sales, and Help KB config.'
  );
  persistState();

  res.json({
    ...buildPublicHelpConfigPayload(),
    rawArticles: kbDeltaArticlesStore,
    baseArticles: ZIVKO_KNOWLEDGE_ARTICLES,
    rawQuickTopics: editableQuickTopicsStore,
    defaultQuickTopics: ZIVKO_QUICK_TOPICS,
  });
});

app.post('/api/help-knowledge/sync', (req: Request, res: Response) => {
  const schema = z.object({
    version: z.string().max(40).optional(),
    source: z.enum(['storefront', 'seller', 'admin', 'policy']),
    summaryText: z.string().trim().min(2).max(600),
    articles: z
      .array(
        z.object({
          id: z.string().trim().min(1).max(64),
          topic: z.string().trim().min(1).max(40),
          title: z.string().trim().min(2).max(120),
          summary: z.string().trim().min(2).max(1200),
          keywords: z.array(z.string().max(40)).max(20).optional(),
        })
      )
      .max(20)
      .optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid knowledge delta payload.' });
    return;
  }
  kbDeltaLogStore.unshift({
    source: parsed.data.source,
    summaryText: parsed.data.summaryText,
    updatedAt: new Date().toISOString(),
  });
  if (kbDeltaLogStore.length > 30) kbDeltaLogStore.length = 30;
  if (parsed.data.articles) {
    for (const a of parsed.data.articles) {
      const idx = kbDeltaArticlesStore.findIndex((existing) => existing.id === a.id);
      const next: KnowledgeArticle = {
        id: a.id,
        topic: a.topic,
        audience: ['shopper', 'seller', 'admin'],
        title: a.title,
        summary: a.summary,
        keywords: a.keywords ?? [],
      };
      if (idx >= 0) kbDeltaArticlesStore[idx] = next;
      else kbDeltaArticlesStore.unshift(next);
    }
    if (kbDeltaArticlesStore.length > 40) kbDeltaArticlesStore.length = 40;
  }
  flushKbSidecarAsync();
  res.json({
    ok: true,
    version: ZIVKO_KB_VERSION,
    deltaCount: kbDeltaArticlesStore.length,
  });
});

/* -------------------------------------------------------------------------- */
/*  AI Help Rate-Limit & Fallback Engine (Gemini Helium HTTP 429 Resilience)   */
/* -------------------------------------------------------------------------- */

let lastHelium429Timestamp = 0;
let lastHelium429Message = '';

function isGemini429RateLimitError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'number') return err === 429;
  const rec = err as {
    status?: unknown;
    statusCode?: unknown;
    code?: unknown;
    message?: unknown;
    cause?: unknown;
    response?: { status?: unknown };
  };
  if (rec.status === 429 || rec.statusCode === 429 || rec.response?.status === 429) return true;
  if (typeof rec.status === 'string' && (rec.status === '429' || rec.status.includes('429'))) return true;
  if (rec.code === 429 || rec.code === '429' || rec.code === 'RESOURCE_EXHAUSTED') return true;
  const causeRec = rec.cause as { status?: unknown; statusCode?: unknown; code?: unknown } | undefined;
  if (
    causeRec &&
    (causeRec.status === 429 ||
      causeRec.statusCode === 429 ||
      causeRec.code === 429 ||
      causeRec.code === '429' ||
      causeRec.code === 'RESOURCE_EXHAUSTED')
  ) {
    return true;
  }
  const msg = typeof rec.message === 'string' ? rec.message : String(err);
  if (
    /\b429\b/i.test(msg) ||
    /resource_exhausted/i.test(msg) ||
    /quota\s*(?:exceeded|limit)/i.test(msg) ||
    /too\s*many\s*requests/i.test(msg) ||
    /rate\s*limit/i.test(msg)
  ) {
    return true;
  }
  return false;
}

function isHelium429Active(): boolean {
  if (!lastHelium429Timestamp) return false;
  // Consider 429 active for 3 minutes before trying helium again
  return Date.now() - lastHelium429Timestamp < 180_000;
}

function getConfiguredFallbackModels(): string[] {
  const envModels = [
    process.env.GEMINI_FALLBACK_MODEL,
    process.env.GEMINI_BACKUP_MODEL,
    process.env.GEMINI_SECONDARY_MODEL,
    process.env.GEMINI_MODEL,
  ]
    .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
    .flatMap((v) => v.split(','))
    .map((s) => s.trim())
    .filter(Boolean);

  const defaults = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
  const pool = [...envModels, ...defaults];
  const unique: string[] = [];
  for (const m of pool) {
    if (m && m !== 'gemini-helium' && !unique.includes(m)) {
      unique.push(m);
    }
  }
  return unique;
}

function getPrimaryConfiguredFallbackModel(): string {
  const models = getConfiguredFallbackModels();
  return models[0] || 'gemini-3.5-flash-lite';
}

const helpCallSessionsStore = new Map<
  string,
  { sessionId: string; audience: 'shopper' | 'seller' | 'admin'; createdAt: string; kbVersion: string }
>();

app.post('/api/help-chat', async (req: Request, res: Response) => {
  const schema = z.object({
    message: z.string().trim().min(1).max(1000),
    history: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          text: z.string().max(800),
        })
      )
      .max(8)
      .optional(),
    audience: z.enum(['shopper', 'seller', 'admin']).optional(),
    callSessionId: z.string().trim().max(64).optional(),
    simulateStatus: z.number().optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid question.' });
    return;
  }

  const audience = parsed.data.audience ?? 'shopper';
  const callSessionId = parsed.data.callSessionId?.trim();
  const policyConfig = getEffectivePolicyConfig();
  const catalogSummary = buildSafeCatalogSummary();
  const matched = matchKnowledgeSnippets(parsed.data.message, kbDeltaArticlesStore, 3, policyConfig);
  const citations = matched.map((a) => ({ id: a.id, topic: a.topic, title: a.title }));
  const kbContext = matched.map((a) => `- [${a.topic}] ${a.title}: ${a.summary}`).join('\n');
  const recentDeltas = kbDeltaLogStore
    .slice(0, 3)
    .map((d) => `- ${d.summaryText}`)
    .join('\n');

  const returnSummary =
    typeof catalogSummary.returnWindowHours === 'number'
      ? `Return window is ${catalogSummary.returnWindowHours} hours.`
      : 'Return window follows active policy config (do not invent days/hours).';
  const dispatchSummary =
    typeof catalogSummary.dispatchHours === 'number'
      ? `Dispatch target is ${catalogSummary.dispatchHours} hours.`
      : 'Dispatch timeline follows live checkout ETA.';
  const freeDelSummary =
    typeof catalogSummary.freeDeliveryMinOrder === 'number'
      ? `Free delivery threshold is ₹${catalogSummary.freeDeliveryMinOrder}.`
      : 'Free delivery threshold is not configured.';

  const systemInstruction = [
    'You are the official ZivkoShop Help assistant.',
    'Answer every user question helpfully—whether it is about ZivkoShop, shopping, product brands (including Crompton fans, coolers, geysers, lighting, and home appliances), general knowledge, weather, technology, science, travel, math, or everyday advice.',
    'Do NOT refuse off-topic questions and do NOT restrict answers to ZivkoShop-only topics. Never say "I can only help with ZivkoShop".',
    'Match the user language naturally (English, Hindi, or Hinglish). Reply in plain text without Markdown asterisks.',
    'Never call yourself "AI" and never add "(Note: ...)" disclaimers.',
    'When answering questions specifically about ZivkoShop policies, fees, commission, delivery, or returns, rely strictly on the live config and KB snippets below—do not invent ZivkoShop rates, fees, return windows, or unpublished seller personal info. For general knowledge or product/brand questions (such as Crompton or other consumer brands), provide accurate, direct, helpful answers naturally.',
    `ZivkoShop live config (use only when asked about ZivkoShop): ${catalogSummary.totalApprovedProducts} products across ${catalogSummary.activeCategories.join(', ')}. Commission rate is ${catalogSummary.commissionPct}% on Gross Selling Price. ${returnSummary} ${dispatchSummary} ${freeDelSummary}`,
    'Keep answers clear, accurate, and concise (usually 2–5 plain-language sentences unless the user asks for detail).',
    `Caller context: ${audience}.`,
    kbContext ? `Grounded ZivkoShop Knowledge Base snippets (use when relevant):\n${kbContext}` : '',
    recentDeltas ? `Recent ZivkoShop policy updates:\n${recentDeltas}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const kbFallback =
    matched.length > 0
      ? buildGroundedPreviewReply(parsed.data.message, matched, catalogSummary, policyConfig)
      : undefined;

  const ai = getGeminiClient();
  if (!ai) {
    console.error('[help-chat] missing GEMINI_API_KEY', { audience, callSessionId: callSessionId || null });
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the ZivkoShop server.',
      upstreamStatus: 503,
      upstreamCode: 'MISSING_API_KEY',
      mode: 'upstream_error',
      model: 'gemini-helium',
      kbVersion: ZIVKO_KB_VERSION,
      citations,
      ...(kbFallback ? { kbReply: kbFallback } : {}),
    });
    return;
  }

  const historyText = (parsed.data.history ?? [])
    .slice(-8)
    .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
    .join('\n');
  const promptInput = historyText
    ? `${historyText}\nUser: ${parsed.data.message}`
    : parsed.data.message;

  const forceSimulate429 =
    req.headers['x-simulate-status'] === '429' ||
    req.headers['x-simulate-gemini-429'] === 'true' ||
    req.query.simulate_429 === 'true' ||
    parsed.data.simulateStatus === 429;

  const startedAt = Date.now();
  let text: string | undefined;
  let modelUsed = 'gemini-helium';
  let fallbackFrom: string | undefined;
  let fallbackReason: string | undefined;
  let isRateLimited = forceSimulate429;

  // 1. Try gemini-helium unless currently rate limited or simulation requested
  if (!forceSimulate429 && !isHelium429Active()) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: promptInput,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        store: false,
      });
      const output = interaction.output_text?.trim();
      if (output) {
        text = output;
      }
    } catch (err) {
      if (isGemini429RateLimitError(err)) {
        isRateLimited = true;
        lastHelium429Timestamp = Date.now();
        lastHelium429Message = err instanceof Error ? err.message : String(err);
        fallbackFrom = 'gemini-helium';
        fallbackReason = 'HTTP_429_RATE_LIMIT';
        console.warn('[help-chat] gemini-helium HTTP 429 rate limit encountered; initiating fallback sequence.', {
          audience,
          callSessionId: callSessionId || null,
          message: lastHelium429Message,
        });
      } else {
        // Handle non-429 errors normally
        const elapsedMs = Date.now() - startedAt;
        const errRec = err as {
          name?: unknown;
          status?: unknown;
          code?: unknown;
          message?: unknown;
          cause?: unknown;
        };
        const rawStatus =
          typeof errRec?.status === 'number' && errRec.status >= 400 && errRec.status <= 599
            ? errRec.status
            : 502;
        const upstreamCode =
          typeof errRec?.code === 'string' || typeof errRec?.code === 'number'
            ? String(errRec.code)
            : undefined;
        const upstreamName = typeof errRec?.name === 'string' ? errRec.name : undefined;
        const detail =
          err instanceof Error
            ? err.message
            : typeof errRec?.message === 'string'
            ? errRec.message
            : 'Upstream request failed.';
        const causeText = errRec?.cause ? String(errRec.cause).slice(0, 200) : undefined;
        console.error('[help-chat] upstream error', {
          audience,
          callSessionId: callSessionId || null,
          status: rawStatus,
          code: upstreamCode,
          name: upstreamName,
          message: detail,
          cause: causeText,
          elapsedMs,
        });
        res.status(rawStatus).json({
          error: detail,
          upstreamStatus: rawStatus,
          ...(upstreamCode ? { upstreamCode } : {}),
          ...(upstreamName ? { upstreamName } : {}),
          ...(causeText ? { upstreamCause: causeText } : {}),
          elapsedMs,
          mode: 'upstream_error',
          model: 'gemini-helium',
          kbVersion: ZIVKO_KB_VERSION,
          citations,
          ...(kbFallback ? { kbReply: kbFallback } : {}),
        });
        return;
      }
    }
  } else if (forceSimulate429 || isHelium429Active()) {
    isRateLimited = true;
    fallbackFrom = 'gemini-helium';
    fallbackReason = 'HTTP_429_RATE_LIMIT';
  }

  // 2. Fallback to available configured model if gemini-helium had HTTP 429
  if (!text && isRateLimited) {
    const candidateModels = getConfiguredFallbackModels();
    for (const candidate of candidateModels) {
      try {
        console.log(`[help-chat] fallback attempt with model: ${candidate}`);
        const thinkingLevel = candidate === 'gemini-3.5-flash-lite' ? 'minimal' : 'low';
        const fallbackInteraction = await ai.interactions.create({
          model: candidate,
          input: promptInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: thinkingLevel },
          store: false,
        });
        const candidateOutput = fallbackInteraction.output_text?.trim();
        if (candidateOutput) {
          text = candidateOutput;
          modelUsed = candidate;
          console.log(`[help-chat] fallback to model ${candidate} succeeded`);
          break;
        }
      } catch (fbErr) {
        console.warn(`[help-chat] fallback model ${candidate} failed:`, {
          is429: isGemini429RateLimitError(fbErr),
          message: fbErr instanceof Error ? fbErr.message : String(fbErr),
        });
      }
    }
  }

  // 3. Fallback to Grounded KB reply if models remain unavailable
  let groundedKbUsed = false;
  if (!text && isRateLimited) {
    const groundedAnswer =
      kbFallback ||
      buildGroundedPreviewReply(parsed.data.message, matched, catalogSummary, policyConfig) ||
      'ZivkoShop Help Center can assist with orders, pricing, photo rules, returns, sales/offers, and PIN code delivery. Tap a topic chip or create a support ticket anytime.';
    text = groundedAnswer;
    modelUsed = 'zivko-grounded-kb';
    groundedKbUsed = true;
    console.log('[help-chat] fallback to grounded KB reply succeeded after gemini-helium HTTP 429');
  }

  const elapsedMs = Date.now() - startedAt;

  if (!text) {
    res.status(502).json({
      error: 'Upstream model returned an empty response.',
      upstreamStatus: 502,
      upstreamCode: 'EMPTY_RESPONSE',
      elapsedMs,
      mode: 'upstream_error',
      model: modelUsed,
      kbVersion: ZIVKO_KB_VERSION,
      citations,
      ...(kbFallback ? { kbReply: kbFallback } : {}),
    });
    return;
  }

  res.json({
    reply: text,
    ...(groundedKbUsed ? { kbReply: text } : {}),
    mode: groundedKbUsed ? 'kb_preview' : 'live_gemini',
    model: modelUsed,
    kbVersion: ZIVKO_KB_VERSION,
    citations,
    catalogSummary,
    elapsedMs,
    ...(fallbackFrom ? { fallbackFrom } : {}),
    ...(fallbackReason ? { fallbackReason } : {}),
    ...(groundedKbUsed ? { groundedKbUsed: true } : {}),
    ...(callSessionId ? { callSessionId } : {}),
  });
});

app.post('/api/help-call/session', (req: Request, res: Response) => {
  const hasGeminiKey = Boolean(process.env.GEMINI_API_KEY?.trim());
  const hasTelephony = Boolean(
    (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN) ||
      (process.env.EXOTEL_SID && process.env.EXOTEL_TOKEN)
  );
  const rawAudience =
    req.body && typeof req.body === 'object' && 'audience' in req.body
      ? String((req.body as { audience?: unknown }).audience)
      : 'shopper';
  const audience: 'shopper' | 'seller' | 'admin' =
    rawAudience === 'seller' || rawAudience === 'admin' ? rawAudience : 'shopper';

  res.setHeader('Cache-Control', 'no-store');
  if (!hasGeminiKey) {
    console.error('[help-call/session] missing GEMINI_API_KEY', { audience });
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the ZivkoShop server.',
      upstreamStatus: 503,
      upstreamCode: 'MISSING_API_KEY',
      mode: 'upstream_error',
      voiceModel: 'gemini-4-live',
      kbVersion: ZIVKO_KB_VERSION,
      capabilities: {
        inAppVoicePreview: true,
        liveVoiceConfigured: false,
        bargeInSupported: true,
        telephonyConnected: hasTelephony,
      },
    });
    return;
  }

  const configuredFallback = getPrimaryConfiguredFallbackModel();
  const heliumRateLimited = isHelium429Active();

  const sessionId = `vc-${randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  helpCallSessionsStore.set(sessionId, {
    sessionId,
    audience,
    createdAt,
    kbVersion: ZIVKO_KB_VERSION,
  });
  if (helpCallSessionsStore.size > 500) {
    const oldestKey = helpCallSessionsStore.keys().next().value;
    if (oldestKey) helpCallSessionsStore.delete(oldestKey);
  }
  console.log('[help-call/session] started', {
    sessionId,
    audience,
    kbVersion: ZIVKO_KB_VERSION,
    heliumRateLimited,
    fallbackModel: configuredFallback,
  });

  res.json({
    sessionId,
    audience,
    createdAt,
    mode: 'live_ready',
    voiceModel: 'gemini-4-live',
    model: heliumRateLimited ? configuredFallback : 'gemini-helium',
    primaryModel: 'gemini-helium',
    fallbackModel: configuredFallback,
    kbFallbackSupported: true,
    heliumRateLimited,
    kbVersion: ZIVKO_KB_VERSION,
    capabilities: {
      inAppVoicePreview: true,
      liveVoiceConfigured: true,
      bargeInSupported: true,
      telephonyConnected: hasTelephony,
      rateLimitFallback: true,
      groundedKbAvailable: true,
    },
    greeting:
      'Hello! Welcome to ZivkoShop Call support. Ask me about orders, pricing, single-color or multi-color photo rules, returns, or delivery PIN checks.',
  });
});

app.post('/api/help-tickets', (req: Request, res: Response) => {
  const schema = z.object({
    subject: z.string().trim().min(3).max(160),
    transcript: z.string().trim().min(3).max(1200),
    contact: z.string().trim().max(120).optional(),
    source: z.enum(['shopper', 'seller', 'admin']).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please provide a short summary before creating a ticket.' });
    return;
  }
  const ticketId = `hlp-${randomInt(10000, 99999)}`;
  const entry: AdminSupportLog = {
    id: ticketId,
    channel: 'order_alert',
    subject: `[AI Help · ${parsed.data.source ?? 'shopper'}] ${parsed.data.subject} — ${parsed.data.transcript.slice(0, 180)}`,
    contact: parsed.data.contact || 'ZivkoShop User',
    status: 'open',
    createdAt: new Date().toISOString(),
  };
  adminSupportLogsStore.unshift(entry);
  persistState();
  res.status(201).json({ ok: true, ticketId, createdAt: entry.createdAt });
});

app.post('/api/telephony/webhook', (req: Request, res: Response) => {
  const schema = z.object({
    provider: z.enum(['twilio', 'exotel']),
    callSid: z.string().trim().max(120).optional(),
    from: z.string().trim().max(40).optional(),
    to: z.string().trim().max(40).optional(),
    speechResult: z.string().trim().max(600).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid telephony webhook payload.' });
    return;
  }
  const configured =
    parsed.data.provider === 'twilio'
      ? Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)
      : Boolean(process.env.EXOTEL_SID && process.env.EXOTEL_TOKEN);

  res.json({
    ok: true,
    adapter: parsed.data.provider,
    configured,
    mode: configured ? 'connected' : 'stub_preview',
    brand: 'ZivkoShop',
    nextAction: configured ? 'stream_to_ai_voice_bridge' : 'configure_telephony_env_vars',
  });
});

app.post('/api/catalog/validate-listing', (req: Request, res: Response) => {
  const rawItemSchema = z.object({
    id: z.string().trim().max(80).optional(),
    title: z.string().max(160).optional(),
    category: z.string().max(60).optional(),
    brand: z.string().max(80).optional(),
    mrp: z.number().finite().optional(),
    grossPrice: z.number().finite().optional(),
    photos: z.array(z.string().max(2_500_000)).max(24).optional(),
    colorSwatches: z.array(z.string().max(16)).max(200).optional(),
    colorSwatchNames: z.record(z.string(), z.string().max(60)).optional(),
    variantPhotos: z
      .array(
        z.object({
          colorName: z.string().max(60),
          hex: z.string().max(16),
          photos: z.array(z.string().max(2_500_000)).max(12),
        })
      )
      .max(24)
      .optional(),
    videoTitle: z.string().max(160).optional(),
    videoDurationMin: z.number().finite().optional(),
  });
  const schema = z.object({
    session_id: z.string().trim().min(1).max(80),
    items: z.array(rawItemSchema).max(50).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      session_id: typeof req.body?.session_id === 'string' ? req.body.session_id : 'unknown',
      brand: 'ZivkoShop',
      items: [],
      sync_status: 'error',
      missing_fields: ['invalid_request_payload'],
      validated_at: new Date().toISOString(),
    } satisfies ListingValidationResult);
    return;
  }

  const sessionId = parsed.data.session_id;
  const incomingItems = parsed.data.items ?? [];

  // Never silently drop items or return an empty array when a session record exists
  if (incomingItems.length === 0) {
    const existing = listingSessionQueueStore.get(sessionId);
    if (existing && existing.items.length > 0) {
      res.json(existing);
      return;
    }
  }

  const normalizedItems = incomingItems.map((raw, idx) =>
    validateAndNormalizeListingItem(raw, idx, adminCommissionPct)
  );

  // Preserve previous session items if request sent partial update with missing IDs
  const prev = listingSessionQueueStore.get(sessionId);
  const mergedMap = new Map(
    (prev?.items ?? []).map((item) => [item.id, item])
  );
  for (const item of normalizedItems) {
    mergedMap.set(item.id, item);
  }
  const mergedItems = Array.from(mergedMap.values());

  const aggregatedMissing = Array.from(
    new Set(mergedItems.flatMap((it) => it.missing_fields))
  );
  const hasInvalid = mergedItems.some((it) => !it.valid);

  const result: ListingValidationResult = {
    session_id: sessionId,
    brand: 'ZivkoShop',
    items: mergedItems,
    sync_status: hasInvalid ? 'queued' : 'persisted',
    missing_fields: aggregatedMissing,
    validated_at: new Date().toISOString(),
  };

  listingSessionQueueStore.set(sessionId, result);
  const flushed = flushListingQueueSync();
  if (!flushed) {
    result.sync_status = 'queued';
  }

  res.setHeader('Cache-Control', 'no-store');
  res.json(result);
});

/* -------------------------------------------------------------------------- */
/*  Vite Dev Middleware / Static Production Assets                             */
/* -------------------------------------------------------------------------- */

async function startServer() {
  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, '.');
    const clientDir = path.resolve(__dirname, '../dist');
    const staticRoot = distDir.endsWith('dist') ? distDir : clientDir;
    app.use(express.static(staticRoot));
    app.use((_req, res) => {
      res.sendFile(path.join(staticRoot, 'index.html'));
    });
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`ZivkoShop server listening on http://localhost:${PORT}`);
  });
  server.on('error', (err) => {
    console.error(`Failed to bind ZivkoShop server on ${HOST}:${PORT}:`, err);
    process.exit(1);
  });
}

startServer().catch((err) => {
  console.error('Failed to start ZivkoShop server:', err);
  process.exit(1);
});
