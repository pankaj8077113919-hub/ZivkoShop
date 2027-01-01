import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

/* -------------------------------------------------------------------------- */
/*  Cloudflare Worker Types (Zero Node/Express dependencies)                   */
/* -------------------------------------------------------------------------- */

interface WorkerKvNamespace {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete?(key: string): Promise<void>;
}

export interface Env {
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  GEMINI_FALLBACK_MODEL?: string;
  TWILIO_ACCOUNT_SID?: string;
  TWILIO_AUTH_TOKEN?: string;
  EXOTEL_SID?: string;
  EXOTEL_TOKEN?: string;
  ALLOWED_ORIGINS?: string;
  COMMISSION_PCT?: string;
  RETURN_WINDOW_HOURS?: string;
  DISPATCH_HOURS?: string;
  SALES_CALENDAR_SUMMARY?: string;
  RESEND_API_KEY?: string;
  ZIVKO_EMAIL_FROM?: string;
  ZIVKO_ORDER_ALERT_EMAIL?: string;
  TELEGRAM_BOT_TOKEN?: string;
  ZIVKO_TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  ZIVKO_TELEGRAM_CHAT_ID?: string;
  EMAIL_OTP_ENABLED?: string;
  ZIVKO_KV?: WorkerKvNamespace;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
}

/* -------------------------------------------------------------------------- */
/*  Constants & CORS Allowlist for ZivkoShop                                   */
/* -------------------------------------------------------------------------- */

const WORKER_NAME = 'zivkoshop-chat';
const BRAND_NAME = 'ZivkoShop';
const DEFAULT_TELEGRAM_CHAT_ID = '8608376127';
const DEFAULT_ADMIN_ALERT_EMAIL = 'pankaj8077113919@gmail.com';
const ZIVKO_KB_VERSION = '2026.12.25-dynamic';
const DEFAULT_COMMISSION_PCT = 10;
const RETURN_WINDOW_HOURS: number | null = null;
const KB_KV_KEY = 'zivko:kb_deltas';
const TICKETS_KV_KEY = 'zivko:help_tickets';
const LISTING_KV_PREFIX = 'zivko:listing_session:';
const DELETED_LISTINGS_AUDIT_KV_KEY = 'zivko:deleted_listings_audit';
const OTP_KV_PREFIX = 'zivko:otp:';
const SELLER_DIRECTORY_KV_KEY = 'zivko:seller_directory';
const OTP_EXPIRY_MS = 10 * 60 * 1000;
const OTP_COOLDOWN_MS = 60 * 1000;
const OTP_RATE_WINDOW_MS = 15 * 60 * 1000;
const OTP_MAX_REQUESTS_PER_WINDOW = 5;
const OTP_MAX_VERIFY_ATTEMPTS = 5;

const DEFAULT_ALLOWED_ORIGINS = [
  'https://zivkoshop.pankaj8077113919.workers.dev',
  'https://ais-dev-kim7u7sstzhdtyafwhaut5-404383667770.asia-northeast1.run.app',
  'https://ais-pre-kim7u7sstzhdtyafwhaut5-404383667770.asia-northeast1.run.app',
  'https://zivkoshop.com',
  'https://www.zivkoshop.com',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
];

function getAllowedOrigins(env: Env): Set<string> {
  const set = new Set(DEFAULT_ALLOWED_ORIGINS);
  if (env.ALLOWED_ORIGINS) {
    for (const raw of env.ALLOWED_ORIGINS.split(',')) {
      const cleaned = raw.trim();
      if (cleaned) set.add(cleaned);
    }
  }
  return set;
}

function isAllowedOrigin(origin: string, env: Env): boolean {
  if (!origin) return false;
  if (getAllowedOrigins(env).has(origin)) return true;
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== 'https:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host.endsWith('.asia-northeast1.run.app') ||
      host.endsWith('.zivkoshop.com') ||
      host === 'zivkoshop.com' ||
      host.endsWith('.workers.dev')
    );
  } catch {
    return false;
  }
}

function buildCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') ?? '';
  const matchedOrigin = isAllowedOrigin(origin, env) ? origin : DEFAULT_ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': matchedOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Zivko-Launch-Token, X-Session-Id',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(
  body: unknown,
  status: number,
  request: Request,
  env: Env
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...buildCorsHeaders(request, env),
    },
  });
}

function resolveCommissionPct(env: Env): number {
  const raw = Number(env.COMMISSION_PCT);
  if (Number.isFinite(raw) && raw >= 0 && raw <= 50) return raw;
  return DEFAULT_COMMISSION_PCT;
}

/* -------------------------------------------------------------------------- */
/*  ZivkoShop Knowledge Base (Single Source of Truth, ZivkoShop-Only)          */
/* -------------------------------------------------------------------------- */

type KnowledgeTopic =
  | 'Orders'
  | 'Pricing'
  | 'Variants & Photos'
  | 'Returns'
  | 'Delivery'
  | 'Sales & Offers'
  | 'Policies';

interface KnowledgeArticle {
  id: string;
  topic: KnowledgeTopic;
  audience: Array<'shopper' | 'seller' | 'admin'>;
  title: string;
  summary: string;
  keywords: string[];
}

interface KbDeltaState {
  version: string;
  articles: KnowledgeArticle[];
  logs: Array<{ source: string; summaryText: string; updatedAt: string }>;
}

interface HelpTicketRecord {
  ticketId: string;
  subject: string;
  transcript: string;
  contact: string;
  source: 'shopper' | 'seller' | 'admin';
  status: 'open';
  createdAt: string;
}

interface NormalizedListingItem {
  id: string;
  brand: 'ZivkoShop';
  title: string;
  category: string;
  mrp?: number;
  gross_price: number;
  commission_pct: number;
  commission_amount: number;
  net_payout: number;
  color_mode: 'single_color' | 'multi_color';
  color_count: number;
  photos: string[];
  variant_mapping: Array<{
    color_name: string;
    hex: string;
    photos: string[];
    photo_count: number;
  }>;
  valid: boolean;
  missing_fields: string[];
}

interface ListingValidationResult {
  session_id: string;
  brand: 'ZivkoShop';
  items: NormalizedListingItem[];
  sync_status: 'persisted' | 'queued' | 'error';
  missing_fields: string[];
  validated_at: string;
}

const ZIVKO_KNOWLEDGE_ARTICLES: KnowledgeArticle[] = [
  {
    id: 'kb-orders-tracking',
    topic: 'Orders',
    audience: ['shopper', 'seller', 'admin'],
    title: 'Tracking ZivkoShop orders',
    summary:
      'Open Account > Orders to see live status updates (Placed, Packed, Out for Delivery, Delivered), download receipts, and view dispatch timelines from ZivkoShop.',
    keywords: ['order', 'track', 'status', 'receipt', 'cancel', 'placed', 'packed', 'account', 'pdf'],
  },
  {
    id: 'kb-pricing-commission',
    topic: 'Pricing',
    audience: ['shopper', 'seller', 'admin'],
    title: 'Transparent pricing',
    summary:
      'ZivkoShop applies transparent pricing calculated on Gross Selling Price (never on Original MRP). Original MRP is optional and must be greater than or equal to Gross Selling Price; net payout equals Gross Selling Price minus the active platform fee configured by ZivkoShop.',
    keywords: ['price', 'pricing', 'commission', 'fee', 'mrp', 'payout', 'net', 'discount', 'gross', 'margin'],
  },
  {
    id: 'kb-variants-photos',
    topic: 'Variants & Photos',
    audience: ['shopper', 'seller', 'admin'],
    title: 'Single-color vs multi-color photo rules',
    summary:
      'Single-color items follow the active photo range configured in ZivkoShop seller rules. Multi-color items require explicit color-to-photo variant mapping for every selected color so each shade card displays only its own real photos. Images are auto-compressed within the configured upload limit with no camera capture required.',
    keywords: ['photo', 'image', 'variant', 'color', 'colour', 'swatch', 'single', 'multi', 'upload', '3d', 'video', 'cover'],
  },
  {
    id: 'kb-returns-policy',
    topic: 'Returns',
    audience: ['shopper', 'seller', 'admin'],
    title: 'Return and refund policy',
    summary:
      'Eligible ZivkoShop orders can be returned within the active return window configured in ZivkoShop policy settings directly from Account > Orders. Pickups are scheduled with verified handoff confirmation and refund tracking.',
    keywords: ['return', 'refund', 'replace', 'exchange', 'pickup', 'damaged', 'wrong', 'window'],
  },
  {
    id: 'kb-delivery-pin',
    topic: 'Delivery',
    audience: ['shopper', 'seller', 'admin'],
    title: 'PIN code check and doorstep delivery',
    summary:
      'Enter your PIN code in ZivkoShop to confirm doorstep delivery availability and the live dispatch timeline shown at checkout. Secure delivery handoff uses PIN verification.',
    keywords: ['delivery', 'pin', 'pincode', 'shipping', 'cod', 'upi', 'dispatch', 'arrive', 'fast', 'rider', 'handoff'],
  },
  {
    id: 'kb-sales-offers',
    topic: 'Sales & Offers',
    audience: ['shopper', 'seller', 'admin'],
    title: 'Active Sales & Offers',
    summary:
      'Abhi koi active sale ya offer configured nahi hai. Latest updates ke liye app/Offers section check karein.',
    keywords: [
      'sale',
      'sales',
      'offer',
      'offers',
      'eoss',
      'festive',
      'festival',
      'weekend',
      'flash',
      'coupon',
      'welcome',
      'first order',
      'discount',
    ],
  },
  {
    id: 'kb-branding-privacy',
    topic: 'Policies',
    audience: ['shopper', 'seller', 'admin'],
    title: 'ZivkoShop store policy and privacy',
    summary:
      'All storefront listings are presented under ZivkoShop branding for a consistent shopping experience. Manage account privacy, notification preferences, and data requests under Account > Other Information.',
    keywords: ['policy', 'privacy', 'brand', 'store', 'support', 'ticket', 'help', 'contact', 'delete', 'data'],
  },
];

const DISALLOWED_BRAND_TOKENS =
  /\b(pankaj\s+mega\s+mart|mega\s+mart|amazon|flipkart|meesho|myntra|ajio|nykaa|snapdeal|lorem ipsum|placeholder|demo shop|test brand)\b/gi;

function sanitizeZivkoText(raw: string | undefined, fallback = ''): string {
  const cleaned = String(raw ?? '')
    .replace(DISALLOWED_BRAND_TOKENS, 'ZivkoShop')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || fallback;
}

function matchKnowledgeSnippets(
  query: string,
  extraArticles: KnowledgeArticle[],
  limit = 3
): KnowledgeArticle[] {
  const q = query.trim().toLowerCase();
  const pool = [...extraArticles, ...ZIVKO_KNOWLEDGE_ARTICLES];
  if (!q) return pool.slice(0, limit);

  const tokens = q.split(/[^a-z0-9%]+/).filter((t) => t.length >= 2);
  const scored = pool.map((article) => {
    let score = 0;
    if (q.includes(article.topic.toLowerCase())) score += 6;
    for (const kw of article.keywords) {
      if (q.includes(kw)) score += 3;
      else if (tokens.some((t) => kw.includes(t) || t.includes(kw))) score += 1.5;
    }
    const titleLower = article.title.toLowerCase();
    const summaryLower = article.summary.toLowerCase();
    for (const tok of tokens) {
      if (titleLower.includes(tok)) score += 2;
      if (summaryLower.includes(tok)) score += 0.8;
    }
    return { article, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const matched = scored.filter((item) => item.score > 0).slice(0, limit);
  return matched.length > 0 ? matched.map((m) => m.article) : pool.slice(0, limit);
}

function buildGroundedPreviewReply(
  query: string,
  matched: KnowledgeArticle[],
  commissionPct: number
): string {
  const q = query.toLowerCase();
  if (q.includes('commission') || q.includes('payout') || q.includes('fee') || q.includes('pricing')) {
    const sampleFee = Math.round(1000 * (commissionPct / 100));
    return `ZivkoShop applies a ${commissionPct}% fee from live config on Gross Selling Price (never on Original MRP). For example, on ₹1,000 Gross Selling Price, the fee is ₹${sampleFee} and net payout is ₹${1000 - sampleFee}.`;
  }
  if (q.includes('single') || q.includes('multi') || q.includes('photo') || q.includes('variant') || q.includes('swatch')) {
    return 'ZivkoShop media rules: Single-color items follow the configured photo range. Multi-color items require explicit color-to-photo variant mapping for every color so shoppers only see real photos for each shade. Images are auto-compressed within the configured upload limit.';
  }
  if (matched.length > 0) {
    const primary = matched[0];
    const secondary = matched[1];
    return `${primary.title}: ${primary.summary}${secondary ? ` (${secondary.title}: ${secondary.summary})` : ''}`;
  }
  return 'ZivkoShop Help Center can assist with orders, pricing, photo rules, returns, sales/offers, and PIN code delivery.';
}

/* -------------------------------------------------------------------------- */
/*  Isolate Memory Fallback + Optional Cloudflare KV Persistence               */
/* -------------------------------------------------------------------------- */

let memKbState: KbDeltaState = { version: ZIVKO_KB_VERSION, articles: [], logs: [] };
const memTickets: HelpTicketRecord[] = [];
const memListingSessions = new Map<string, ListingValidationResult>();

async function readKbState(env: Env): Promise<KbDeltaState> {
  if (env.ZIVKO_KV) {
    try {
      const raw = await env.ZIVKO_KV.get(KB_KV_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<KbDeltaState>;
        memKbState = {
          version: ZIVKO_KB_VERSION,
          articles: Array.isArray(parsed.articles) ? parsed.articles.slice(0, 40) : [],
          logs: Array.isArray(parsed.logs) ? parsed.logs.slice(0, 30) : [],
        };
      }
    } catch {
      // Retain in-memory fallback cleanly
    }
  }
  return memKbState;
}

async function writeKbState(env: Env, next: KbDeltaState): Promise<void> {
  memKbState = next;
  if (env.ZIVKO_KV) {
    try {
      await env.ZIVKO_KV.put(KB_KV_KEY, JSON.stringify(next));
    } catch {
      // Keep in-memory copy without failing request
    }
  }
}

const memRawListings = new Map<string, unknown[]>();
const KV_LISTINGS_KEY = (sessionId: string) => `listings:${sessionId}`;

async function readListingSession(
  env: Env,
  sessionId: string
): Promise<ListingValidationResult | null> {
  if (env.ZIVKO_KV) {
    try {
      const raw = await env.ZIVKO_KV.get(`${LISTING_KV_PREFIX}${sessionId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as ListingValidationResult;
        if (parsed && Array.isArray(parsed.items)) {
          memListingSessions.set(sessionId, parsed);
          return parsed;
        }
      }
    } catch {
      // Fallback to isolate memory copy
    }
  }
  return memListingSessions.get(sessionId) ?? null;
}

async function writeListingSession(
  env: Env,
  sessionId: string,
  record: ListingValidationResult
): Promise<boolean> {
  memListingSessions.set(sessionId, record);
  if (!env.ZIVKO_KV) return true;
  try {
    await env.ZIVKO_KV.put(`${LISTING_KV_PREFIX}${sessionId}`, JSON.stringify(record));
    return true;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Zod Validation Schemas                                                     */
/* -------------------------------------------------------------------------- */

const KnowledgeTopicEnum = z.enum([
  'Orders',
  'Pricing',
  'Variants & Photos',
  'Returns',
  'Delivery',
  'Sales & Offers',
  'Policies',
]);

const KnowledgeSyncSchema = z.object({
  version: z.string().max(40).optional(),
  source: z.enum(['storefront', 'seller', 'admin', 'policy']),
  summaryText: z.string().trim().min(2).max(600),
  articles: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(64),
        topic: KnowledgeTopicEnum,
        title: z.string().trim().min(2).max(120),
        summary: z.string().trim().min(2).max(400),
        keywords: z.array(z.string().max(40)).max(10).optional(),
      })
    )
    .max(12)
    .optional(),
});

const HelpChatSchema = z.object({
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
});

const HelpTicketSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  transcript: z.string().trim().min(3).max(1200),
  contact: z.string().trim().max(120).optional(),
  source: z.enum(['shopper', 'seller', 'admin']).optional(),
});

const TelephonyWebhookSchema = z.object({
  provider: z.enum(['twilio', 'exotel']),
  callSid: z.string().trim().max(120).optional(),
  from: z.string().trim().max(40).optional(),
  to: z.string().trim().max(40).optional(),
  speechResult: z.string().trim().max(600).optional(),
});

const RawListingItemSchema = z.object({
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

const ValidateListingRequestSchema = z.object({
  session_id: z.string().trim().min(1).max(80),
  items: z.array(RawListingItemSchema).max(50).optional(),
});

type RawListingDraftInput = z.infer<typeof RawListingItemSchema>;

function validateAndNormalizeListingItem(
  raw: RawListingDraftInput,
  index: number,
  commissionPct: number
): NormalizedListingItem {
  const itemId = String(raw.id ?? `draft-${index + 1}`).trim() || `draft-${index + 1}`;
  const title = sanitizeZivkoText(raw.title, 'Untitled ZivkoShop Listing');
  const category = sanitizeZivkoText(raw.category, 'fashion').toLowerCase();
  const missing: string[] = [];

  if (!raw.title || raw.title.trim().length < 3) {
    missing.push('title');
  }

  const grossPrice =
    typeof raw.grossPrice === 'number' && Number.isFinite(raw.grossPrice) && raw.grossPrice > 0
      ? Math.round(raw.grossPrice)
      : 0;
  if (grossPrice <= 0) {
    missing.push('gross_price');
  }

  const mrp =
    typeof raw.mrp === 'number' && Number.isFinite(raw.mrp) && raw.mrp > 0
      ? Math.round(raw.mrp)
      : undefined;
  if (typeof mrp === 'number' && grossPrice > 0 && mrp < grossPrice) {
    missing.push('mrp_must_be_gte_gross_price');
  }

  const safeCommissionPct = Math.max(0, Math.min(50, Number.isFinite(commissionPct) ? commissionPct : 10));
  const commissionAmount = Math.round(grossPrice * (safeCommissionPct / 100));
  const netPayout = Math.max(0, grossPrice - commissionAmount);

  const generalPhotos = Array.isArray(raw.photos)
    ? raw.photos.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
    : [];

  const uniqueColors = Array.from(
    new Set(
      (Array.isArray(raw.colorSwatches) ? raw.colorSwatches : [])
        .filter((h): h is string => typeof h === 'string' && /^#[0-9A-Fa-f]{6}$/.test(h.trim()))
        .map((h) => h.trim().toUpperCase())
    )
  );

  const variantMap = new Map<string, { color_name: string; hex: string; photos: string[] }>();
  if (Array.isArray(raw.variantPhotos)) {
    for (const g of raw.variantPhotos) {
      if (!g || typeof g.hex !== 'string') continue;
      const upper = g.hex.trim().toUpperCase();
      const photos = Array.isArray(g.photos)
        ? g.photos.filter((u): u is string => typeof u === 'string' && u.trim().length > 0)
        : [];
      variantMap.set(upper, {
        color_name: sanitizeZivkoText(g.colorName, upper),
        hex: upper,
        photos,
      });
    }
  }

  const colorCount = Math.max(uniqueColors.length, variantMap.size);
  const colorMode: 'single_color' | 'multi_color' = colorCount > 1 ? 'multi_color' : 'single_color';

  const normalizedVariants: NormalizedListingItem['variant_mapping'] = [];
  if (colorCount === 0) {
    missing.push('color_swatches');
  }

  if (colorMode === 'single_color') {
    const soleHex = uniqueColors[0] ?? Array.from(variantMap.keys())[0] ?? '';
    const mapped = soleHex ? variantMap.get(soleHex) : undefined;
    const effectivePhotos = mapped && mapped.photos.length > 0 ? mapped.photos : generalPhotos;

    if (effectivePhotos.length < 3 || effectivePhotos.length > 5) {
      missing.push(
        effectivePhotos.length < 3 ? 'single_color_photos_min_3' : 'single_color_photos_max_5'
      );
    }

    if (soleHex) {
      const label = sanitizeZivkoText(mapped?.color_name ?? raw.colorSwatchNames?.[soleHex], soleHex);
      normalizedVariants.push({
        color_name: label,
        hex: soleHex,
        photos: effectivePhotos,
        photo_count: effectivePhotos.length,
      });
    }
  } else {
    const allColorHexes = Array.from(new Set([...uniqueColors, ...Array.from(variantMap.keys())]));
    for (const hex of allColorHexes) {
      const mapped = variantMap.get(hex);
      const label = sanitizeZivkoText(mapped?.color_name ?? raw.colorSwatchNames?.[hex], hex);
      const photos = mapped?.photos ?? [];
      if (photos.length === 0) {
        missing.push(`variant_photos:${label}(${hex})`);
      }
      normalizedVariants.push({
        color_name: label,
        hex,
        photos,
        photo_count: photos.length,
      });
    }
  }

  return {
    id: itemId,
    brand: 'ZivkoShop',
    title,
    category,
    ...(typeof mrp === 'number' ? { mrp } : {}),
    gross_price: grossPrice,
    commission_pct: safeCommissionPct,
    commission_amount: commissionAmount,
    net_payout: netPayout,
    color_mode: colorMode,
    color_count: Math.max(1, colorCount),
    photos: generalPhotos,
    variant_mapping: normalizedVariants,
    valid: missing.length === 0,
    missing_fields: missing,
  };
}

function createGeminiClient(env: Env): GoogleGenAI | null {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

async function readJsonBody(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*  Cloudflare Worker Entry Point                                              */
/* -------------------------------------------------------------------------- */

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === 'OPTIONS') {
      return new Response(null, {
        status: 204,
        headers: buildCorsHeaders(request, env),
      });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const commissionPct = resolveCommissionPct(env);

    try {

    // Health check (supports both /api/health and /health)
    if ((pathname === '/api/health' || pathname === '/health') && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          service: WORKER_NAME,
          worker: WORKER_NAME,
          brand: BRAND_NAME,
          kbVersion: ZIVKO_KB_VERSION,
          commissionPct,
          geminiConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
          resendConfigured: Boolean(env.RESEND_API_KEY?.trim()),
          telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN?.trim() || env.ZIVKO_TELEGRAM_BOT_TOKEN?.trim()),
          kvConnected: Boolean(env.ZIVKO_KV),
        },
        200,
        request,
        env
      );
    }

    // 1. Lightweight Knowledge Base Delta Sync
    if (pathname === '/api/help-knowledge/sync' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const parsed = KnowledgeSyncSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse({ error: 'Invalid knowledge delta payload.' }, 400, request, env);
      }

      const current = await readKbState(env);
      const nextLogs = [
        {
          source: parsed.data.source,
          summaryText: parsed.data.summaryText,
          updatedAt: new Date().toISOString(),
        },
        ...current.logs,
      ].slice(0, 30);

      const nextArticles = [...current.articles];
      if (parsed.data.articles) {
        for (const a of parsed.data.articles) {
          const idx = nextArticles.findIndex((existing) => existing.id === a.id);
          const entry: KnowledgeArticle = {
            id: a.id,
            topic: a.topic,
            audience: ['shopper', 'seller', 'admin'],
            title: sanitizeZivkoText(a.title, a.title),
            summary: sanitizeZivkoText(a.summary, a.summary),
            keywords: a.keywords ?? [],
          };
          if (idx >= 0) nextArticles[idx] = entry;
          else nextArticles.unshift(entry);
        }
      }

      const nextState: KbDeltaState = {
        version: ZIVKO_KB_VERSION,
        articles: nextArticles.slice(0, 40),
        logs: nextLogs,
      };
      await writeKbState(env, nextState);

      return jsonResponse(
        {
          ok: true,
          version: ZIVKO_KB_VERSION,
          deltaCount: nextState.articles.length,
        },
        200,
        request,
        env
      );
    }

    // 2. Grounded AI Help Chat (Gemini Interactions API + honest KB fallback; supports POST /api/help-chat, /api/help, /help, /chat and GET /chat?q=... or /help?q=...)
    if (
      ((pathname === '/api/help-chat' ||
        pathname === '/api/help' ||
        pathname === '/help' ||
        pathname === '/chat') &&
        request.method === 'POST') ||
      ((pathname === '/chat' || pathname === '/help' || pathname === '/api/help') &&
        request.method === 'GET')
    ) {
      const isGet = request.method === 'GET';
      const rawBody = isGet
        ? null
        : ((await readJsonBody(request)) as Record<string, unknown> | null);
      const queryMessage = isGet
        ? (
            url.searchParams.get('q') ||
            url.searchParams.get('message') ||
            url.searchParams.get('prompt') ||
            url.searchParams.get('text') ||
            ''
          ).trim()
        : '';
      const normalizedBody = isGet
        ? {
            message: queryMessage,
            audience:
              url.searchParams.get('audience') === 'seller' ||
              url.searchParams.get('audience') === 'admin'
                ? url.searchParams.get('audience')
                : 'admin',
          }
        : rawBody
        ? {
            ...rawBody,
            message:
              typeof rawBody.message === 'string' && rawBody.message.trim()
                ? rawBody.message
                : typeof rawBody.prompt === 'string' && rawBody.prompt.trim()
                ? rawBody.prompt
                : typeof rawBody.text === 'string'
                ? rawBody.text
                : typeof rawBody.q === 'string'
                ? rawBody.q
                : '',
          }
        : null;
      const parsed = HelpChatSchema.safeParse(normalizedBody);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, brand: 'ZivkoShop', error: 'Please enter a valid question.' },
          400,
          request,
          env
        );
      }
      const reqSessionId =
        (isGet && url.searchParams.get('session_id')?.trim()) ||
        (typeof rawBody?.session_id === 'string' && rawBody.session_id.trim()) ||
        request.headers.get('X-Session-Id')?.trim() ||
        null;

      const audience = parsed.data.audience ?? 'shopper';
      const kbState = await readKbState(env);
      const matched = matchKnowledgeSnippets(parsed.data.message, kbState.articles, 3);
      const citations = matched.map((a) => ({ id: a.id, topic: a.topic, title: a.title }));
      const kbContext = matched.map((a) => `- [${a.topic}] ${a.title}: ${a.summary}`).join('\n');
      const recentDeltas = kbState.logs
        .slice(0, 3)
        .map((d) => `- ${d.summaryText}`)
        .join('\n');

      const envReturnHours = Number(env.RETURN_WINDOW_HOURS);
      const effectiveReturnHours =
        Number.isFinite(envReturnHours) && envReturnHours > 0 ? envReturnHours : RETURN_WINDOW_HOURS;
      const envDispatchHours = Number(env.DISPATCH_HOURS);
      const effectiveDispatchHours =
        Number.isFinite(envDispatchHours) && envDispatchHours > 0 ? envDispatchHours : null;
      const salesCalendarNote = (env.SALES_CALENDAR_SUMMARY ?? '').trim();

      const catalogSummary = {
        brand: 'ZivkoShop' as const,
        commissionPct,
        returnWindowHours: effectiveReturnHours,
        dispatchHours: effectiveDispatchHours,
      };

      const returnRuleLine =
        effectiveReturnHours !== null
          ? `Return window is ${effectiveReturnHours} hours.`
          : 'Return window follows live admin policy config (do not invent days/hours).';
      const dispatchRuleLine =
        effectiveDispatchHours !== null
          ? `Dispatch target is ${effectiveDispatchHours} hours.`
          : 'Dispatch window follows live checkout ETA.';

      const systemInstruction = [
        'तुम ZivkoShop Help के सपोर्ट असिस्टेंट हो।',
        'कभी खुद को "AI" मत कहो और कोई "(Note: Main ek AI hoon...)" जैसी लाइन मत जोड़ो।',
        'जवाब छोटा, साफ़, pure plain text में और बिना किसी Markdown asterisks (* या **) के दो।',
        'कोई भी hardcoded rate, percentage, return days, ya active sale apni taraf se mat banao — sirf live config ya KB snippets mein di gayi value hi batao.',
        'अगर लाइव सेल/ऑफ़र की जानकारी उपलब्ध न हो तो सीधे कहो कि अभी एक्टिव सेल की अपडेट उपलब्ध नहीं है, ऐप/होमपेज चेक करें।',
        'Always enforce ZivkoShop-only branding. Never mention seller personal names, shop names, merchant cities, or competitor brands.',
        `Platform rules (from live config): ${commissionPct}% fee on Gross Selling Price (never on Original MRP). Multi-color items require explicit color-to-photo mapping for every color. ${returnRuleLine} ${dispatchRuleLine}`,
        salesCalendarNote ? `Active sales config: ${salesCalendarNote}` : '',
        'Keep answers concise (2–4 plain-language sentences), accurate, and actionable.',
        `Caller context: ${audience}.`,
        'Grounded Knowledge Base snippets:',
        kbContext,
        recentDeltas ? `Recent policy deltas:\n${recentDeltas}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const ai = createGeminiClient(env);
      if (!ai) {
        return jsonResponse(
          {
            ok: true,
            brand: 'ZivkoShop',
            session_id: reqSessionId,
            reply: buildGroundedPreviewReply(parsed.data.message, matched, commissionPct),
            mode: 'kb_preview',
            model: 'zivko-kb-preview',
            kbVersion: ZIVKO_KB_VERSION,
            citations,
            catalogSummary,
          },
          200,
          request,
          env
        );
      }

      const historyText = (parsed.data.history ?? [])
        .slice(-6)
        .map((h) => `${h.role === 'user' ? 'User' : 'Assistant'}: ${h.text}`)
        .join('\n');
      const promptInput = historyText
        ? `${historyText}\nUser: ${parsed.data.message}`
        : parsed.data.message;

      try {
        const preferredModel = env.GEMINI_MODEL?.trim() || 'gemini-helium';
        const fallbackModel = env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.5-flash-lite';
        let text: string | undefined;
        let modelUsed = preferredModel;

        try {
          const interaction = await ai.interactions.create({
            model: preferredModel,
            input: promptInput,
            system_instruction: systemInstruction,
            generation_config: {
              thinking_level:
                preferredModel === 'gemini-3.5-flash-lite' || preferredModel === 'gemini-helium'
                  ? 'minimal'
                  : 'low',
            },
            store: false,
          });
          text = interaction.output_text?.trim();
        } catch (firstErr) {
          const is429 = Boolean(
            (firstErr as { status?: unknown })?.status === 429 ||
              /429|resource_exhausted|quota|rate limit/i.test(
                firstErr instanceof Error ? firstErr.message : String(firstErr)
              )
          );
          if (is429 && fallbackModel !== preferredModel) {
            try {
              const fallbackInteraction = await ai.interactions.create({
                model: fallbackModel,
                input: promptInput,
                system_instruction: systemInstruction,
                generation_config: {
                  thinking_level: fallbackModel === 'gemini-3.5-flash-lite' ? 'minimal' : 'low',
                },
                store: false,
              });
              text = fallbackInteraction.output_text?.trim();
              if (text) modelUsed = fallbackModel;
            } catch {
              // will fall through to grounded KB below
            }
          } else if (!is429) {
            throw firstErr;
          }
        }

        if (!text) {
          return jsonResponse(
            {
              ok: true,
              brand: 'ZivkoShop',
              session_id: reqSessionId,
              reply: buildGroundedPreviewReply(parsed.data.message, matched, commissionPct),
              mode: 'kb_preview',
              model: 'zivko-grounded-kb',
              kbVersion: ZIVKO_KB_VERSION,
              citations,
              catalogSummary,
            },
            200,
            request,
            env
          );
        }
        const chatSnippet = sanitizeZivkoText(parsed.data.message, '').slice(0, 280);
        if (chatSnippet) {
          void sendTelegramAlert(
            env,
            `💬 <b>ZivkoShop — Customer Care Chat</b>\n<b>Session:</b> ${workerEscapeHtml(reqSessionId || 'anonymous')}\n<b>Message:</b> ${workerEscapeHtml(chatSnippet)}`,
            'customer_care_chat'
          );
        }
        return jsonResponse(
          {
            ok: true,
            brand: BRAND_NAME,
            session_id: reqSessionId,
            reply: text,
            mode: modelUsed === 'zivko-grounded-kb' ? 'kb_preview' : 'live_gemini',
            model: modelUsed,
            kbVersion: ZIVKO_KB_VERSION,
            citations,
            catalogSummary,
          },
          200,
          request,
          env
        );
      } catch (err) {
        const is429 = Boolean(
          (err as { status?: unknown })?.status === 429 ||
            /429|resource_exhausted|quota|rate limit/i.test(
              err instanceof Error ? err.message : String(err)
            )
        );
        if (is429) {
          return jsonResponse(
            {
              ok: true,
              brand: BRAND_NAME,
              session_id: reqSessionId,
              reply: buildGroundedPreviewReply(parsed.data.message, matched, commissionPct),
              mode: 'kb_preview',
              model: 'zivko-grounded-kb',
              kbVersion: ZIVKO_KB_VERSION,
              citations,
              catalogSummary,
            },
            200,
            request,
            env
          );
        }
        const detail = err instanceof Error ? err.message : 'Upstream AI request failed.';
        return jsonResponse(
          {
            ok: false,
            brand: 'ZivkoShop',
            session_id: reqSessionId,
            error: `Live AI unavailable (${detail.slice(0, 140)}). Showing Knowledge Base answer.`,
            mode: 'fallback_error',
            reply: buildGroundedPreviewReply(parsed.data.message, matched, commissionPct),
            kbVersion: ZIVKO_KB_VERSION,
            citations,
          },
          502,
          request,
          env
        );
      }
    }

    // 3. In-App AI Voice Call Session Metadata (No Secrets Exposed)
    if (pathname === '/api/help-call/session' && request.method === 'POST') {
      const hasGeminiKey = Boolean(env.GEMINI_API_KEY?.trim());
      const hasTelephony = Boolean(
        (env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN) ||
          (env.EXOTEL_SID && env.EXOTEL_TOKEN)
      );
      return jsonResponse(
        {
          sessionId: `vc-${crypto.randomUUID().slice(0, 8)}`,
          mode: hasGeminiKey ? 'live_ready' : 'not_configured',
          voiceModel: 'gemini-4-live',
          model: 'gemini-helium',
          fallbackModel: env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.5-flash-lite',
          kbFallbackSupported: true,
          kbVersion: ZIVKO_KB_VERSION,
          capabilities: {
            inAppVoicePreview: false,
            liveVoiceConfigured: hasGeminiKey,
            bargeInSupported: true,
            telephonyConnected: hasTelephony,
            rateLimitFallback: true,
            groundedKbAvailable: true,
          },
          greeting:
            'Hello! Welcome to ZivkoShop Call support. Ask me about orders, pricing, single-color or multi-color photo rules, returns, or delivery PIN checks.',
        },
        200,
        request,
        env
      );
    }

    // 2b. Compact Listing Validator Alias (/api/listings/validate)
    if (pathname === '/api/listings/validate' && request.method === 'POST') {
      const CompactItemSchema = z.object({
        sku: z.string().trim().min(1),
        title: z.string().trim().min(1),
        color_mode: z.enum(['single', 'multi']),
        colors: z.array(z.string().trim().min(1)).min(1),
        photos_count: z.number().int().nonnegative(),
        base_price_inr: z.number().positive(),
      });
      const CompactPayloadSchema = z.object({
        session_id: z.string().trim().min(1),
        items: z.array(CompactItemSchema),
      });
      const body = await readJsonBody(request);
      const parsed = CompactPayloadSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, error: 'Invalid payload', issues: parsed.error.issues },
          400,
          request,
          env
        );
      }
      const items = parsed.data.items.map((item) => {
        const commission = Number((item.base_price_inr * (commissionPct / 100)).toFixed(2));
        const net_payout_inr = Number((item.base_price_inr - commission).toFixed(2));
        const media_ok =
          item.color_mode === 'single'
            ? item.photos_count >= 3 && item.photos_count <= 5
            : item.colors.length > 0 && item.photos_count >= item.colors.length;
        return {
          ...item,
          brand: 'ZivkoShop' as const,
          title: sanitizeZivkoText(item.title, item.title),
          commission_10_pct: commission,
          net_payout_inr,
          media_ok,
        };
      });
      return jsonResponse(
        {
          ok: true,
          brand: 'ZivkoShop',
          session_id: parsed.data.session_id,
          count: items.length,
          items,
        },
        200,
        request,
        env
      );
    }

    // 2c. Direct Session Listings KV Sync (GET /api/listings & POST /api/listings/sync)
    if (pathname === '/api/listings' && request.method === 'GET') {
      const sessionId = (
        url.searchParams.get('session_id') ||
        request.headers.get('X-Session-Id') ||
        ''
      ).trim();
      if (!sessionId) {
        return jsonResponse(
          { ok: false, brand: 'ZivkoShop', error: 'session_id required' },
          400,
          request,
          env
        );
      }
      let items: unknown[] = memRawListings.get(sessionId) ?? [];
      let storage: 'kv' | 'memory_fallback' = env.ZIVKO_KV ? 'kv' : 'memory_fallback';
      let warning: string | undefined;
      if (env.ZIVKO_KV) {
        try {
          const raw = await env.ZIVKO_KV.get(KV_LISTINGS_KEY(sessionId));
          if (raw) {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              items = parsed;
              memRawListings.set(sessionId, parsed);
            } else {
              warning = 'Stored KV listing value was not an array; returned safe fallback.';
            }
          }
        } catch (err) {
          storage = 'memory_fallback';
          warning = `KV read failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); returned safe fallback.`;
        }
      }
      return jsonResponse(
        {
          ok: true,
          brand: 'ZivkoShop',
          session_id: sessionId,
          count: items.length,
          storage,
          ...(warning ? { warning } : {}),
          items,
        },
        200,
        request,
        env
      );
    }

    if (
      (pathname === '/api/listings/sync' || pathname === '/api/listings') &&
      request.method === 'POST'
    ) {
      const rawBody = (await readJsonBody(request)) as Record<string, unknown> | null;
      const querySessionId = (
        url.searchParams.get('session_id') ||
        request.headers.get('X-Session-Id') ||
        ''
      ).trim();
      const bodySessionId =
        typeof rawBody?.session_id === 'string' ? rawBody.session_id.trim() : '';
      const session_id = bodySessionId || querySessionId;

      if (!session_id) {
        return jsonResponse(
          { ok: false, brand: 'ZivkoShop', error: 'session_id required' },
          400,
          request,
          env
        );
      }

      const isSingleItemPost =
        pathname === '/api/listings' &&
        rawBody !== null &&
        !Array.isArray(rawBody.items) &&
        typeof rawBody.title === 'string' &&
        rawBody.title.trim().length > 0;

      if (isSingleItemPost) {
        const SingleItemSchema = z.object({
          id: z.string().trim().min(1).max(80).optional(),
          title: z.string().trim().min(1).max(160),
          price: z.coerce.number().positive(),
          colorMode: z.enum(['single', 'multi']).optional(),
          createdAt: z.string().max(60).optional(),
        });
        const parsedSingle = SingleItemSchema.safeParse(rawBody);
        if (!parsedSingle.success) {
          return jsonResponse(
            {
              ok: false,
              brand: 'ZivkoShop',
              error: 'title and positive price required',
              issues: parsedSingle.error.issues,
            },
            400,
            request,
            env
          );
        }
        const gross = Number(parsedSingle.data.price.toFixed(2));
        const fee = Number((gross * (commissionPct / 100)).toFixed(2));
        const net = Number((gross - fee).toFixed(2));
        const newItem = {
          id: parsedSingle.data.id || `itm-${crypto.randomUUID().slice(0, 8)}`,
          title: sanitizeZivkoText(parsedSingle.data.title, 'ZivkoShop Listing'),
          price: gross,
          gross_price: gross,
          commission_pct: commissionPct,
          commission_amount: fee,
          net_payout: net,
          colorMode: parsedSingle.data.colorMode ?? 'single',
          createdAt: parsedSingle.data.createdAt || new Date().toISOString(),
        };

        let existing: unknown[] = memRawListings.get(session_id) ?? [];
        let storage: 'kv' | 'memory_fallback' = env.ZIVKO_KV ? 'kv' : 'memory_fallback';
        let warning: string | undefined;
        if (env.ZIVKO_KV && existing.length === 0) {
          try {
            const raw = await env.ZIVKO_KV.get(KV_LISTINGS_KEY(session_id));
            if (raw) {
              const arr = JSON.parse(raw);
              if (Array.isArray(arr)) existing = arr;
            }
          } catch (err) {
            storage = 'memory_fallback';
            warning = `KV read failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); preserved in-memory copy.`;
          }
        }
        // Upsert by ID so edits update in place without creating duplicates or dropping other records
        const existingIdx = existing.findIndex(
          (rec) => rec && typeof rec === 'object' && (rec as Record<string, unknown>).id === newItem.id
        );
        const nextItems =
          existingIdx >= 0
            ? existing.map((rec, i) =>
                i === existingIdx
                  ? { ...(rec as Record<string, unknown>), ...newItem, updatedAt: new Date().toISOString() }
                  : rec
              )
            : [newItem, ...existing];
        memRawListings.set(session_id, nextItems);
        let sync_status: 'persisted' | 'queued' = 'persisted';
        if (env.ZIVKO_KV) {
          try {
            await env.ZIVKO_KV.put(KV_LISTINGS_KEY(session_id), JSON.stringify(nextItems));
          } catch (err) {
            sync_status = 'queued';
            storage = 'memory_fallback';
            warning = `KV write failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); queued in memory for retry.`;
          }
        }
        return jsonResponse(
          {
            ok: true,
            brand: 'ZivkoShop',
            session_id,
            item: newItem,
            count: nextItems.length,
            sync_status,
            storage,
            ...(warning ? { warning } : {}),
            items: nextItems,
          },
          201,
          request,
          env
        );
      }

      const ListingsSyncSchema = z.object({
        items: z.array(z.unknown()).max(100),
      });
      const parsed = ListingsSyncSchema.safeParse(rawBody);
      if (!parsed.success) {
        return jsonResponse(
          {
            ok: false,
            brand: 'ZivkoShop',
            error: 'session_id and items required',
            issues: parsed.error.issues,
          },
          400,
          request,
          env
        );
      }
      const { items } = parsed.data;
      let existing: unknown[] = memRawListings.get(session_id) ?? [];
      let storage: 'kv' | 'memory_fallback' = env.ZIVKO_KV ? 'kv' : 'memory_fallback';
      let warning: string | undefined;
      if (env.ZIVKO_KV && existing.length === 0) {
        try {
          const raw = await env.ZIVKO_KV.get(KV_LISTINGS_KEY(session_id));
          if (raw) {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) existing = arr;
          }
        } catch (err) {
          storage = 'memory_fallback';
          warning = `KV read failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); preserved in-memory copy.`;
        }
      }
      // Union-merge by ID so empty or partial syncs never erase existing session records
      const mergeKey = (rec: unknown, idx: number): string | null => {
        if (!rec || typeof rec !== 'object') return null;
        const obj = rec as Record<string, unknown>;
        const rawId = obj.id ?? obj.sku ?? obj.auditId ?? obj.orderId;
        if (typeof rawId === 'string' && rawId.trim()) return `id:${rawId.trim()}`;
        if (typeof obj.title === 'string' && obj.title.trim()) {
          return `title:${obj.title.trim().toLowerCase()}`;
        }
        return `raw:${idx}`;
      };
      let nextItems: unknown[];
      if (items.length === 0 && existing.length > 0) {
        nextItems = existing;
      } else {
        const merged = new Map<string, unknown>();
        existing.forEach((rec, idx) => {
          const k = mergeKey(rec, idx);
          if (k) merged.set(k, rec);
        });
        items.forEach((rec, idx) => {
          const k = mergeKey(rec, existing.length + idx);
          if (!k) return;
          const prev = merged.get(k);
          if (prev && typeof prev === 'object' && rec && typeof rec === 'object') {
            const p = prev as Record<string, unknown>;
            const r = rec as Record<string, unknown>;
            const mergedRec: Record<string, unknown> = { ...p, ...r };
            // Never overwrite existing non-empty media or variant mappings with empty arrays/strings on partial syncs
            const arrayMediaFields = [
              'photos',
              'variant_mapping',
              'variantPhotos',
              'colorSwatches',
              'sizeOptions',
            ];
            for (const field of arrayMediaFields) {
              const prevArr = p[field];
              const nextArr = r[field];
              if (
                Array.isArray(prevArr) &&
                prevArr.length > 0 &&
                (!Array.isArray(nextArr) || nextArr.length === 0)
              ) {
                mergedRec[field] = prevArr;
              }
            }
            const stringMediaFields = ['videoPosterUrl', 'video_url', 'model3dUrl'];
            for (const field of stringMediaFields) {
              const prevStr = p[field];
              const nextStr = r[field];
              if (
                typeof prevStr === 'string' &&
                prevStr.trim().length > 0 &&
                (typeof nextStr !== 'string' || nextStr.trim().length === 0)
              ) {
                mergedRec[field] = prevStr;
              }
            }
            if (
              p.colorSwatchNames &&
              typeof p.colorSwatchNames === 'object' &&
              !Array.isArray(p.colorSwatchNames)
            ) {
              const nextNames =
                r.colorSwatchNames &&
                typeof r.colorSwatchNames === 'object' &&
                !Array.isArray(r.colorSwatchNames)
                  ? (r.colorSwatchNames as Record<string, unknown>)
                  : {};
              mergedRec.colorSwatchNames = {
                ...(p.colorSwatchNames as Record<string, unknown>),
                ...nextNames,
              };
            }
            merged.set(k, mergedRec);
          } else {
            merged.set(k, rec);
          }
        });
        nextItems = Array.from(merged.values());
      }
      memRawListings.set(session_id, nextItems);
      let sync_status: 'persisted' | 'queued' = 'persisted';
      if (env.ZIVKO_KV) {
        try {
          await env.ZIVKO_KV.put(KV_LISTINGS_KEY(session_id), JSON.stringify(nextItems));
        } catch (err) {
          sync_status = 'queued';
          storage = 'memory_fallback';
          warning = `KV write failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); queued in memory for retry.`;
        }
      }
      return jsonResponse(
        {
          ok: true,
          brand: 'ZivkoShop',
          session_id,
          count: nextItems.length,
          sync_status,
          storage,
          ...(warning ? { warning } : {}),
          items: nextItems,
        },
        200,
        request,
        env
      );
    }

    // 2d. Explicit Single-Item Delete (never truncates session)
    if (pathname.startsWith('/api/listings/') && request.method === 'DELETE') {
      const targetId = decodeURIComponent(pathname.slice('/api/listings/'.length)).trim();
      const sessionId = (
        url.searchParams.get('session_id') ||
        request.headers.get('X-Session-Id') ||
        ''
      ).trim();
      if (!sessionId || !targetId || targetId === 'sync' || targetId === 'validate') {
        return jsonResponse(
          { ok: false, brand: 'ZivkoShop', error: 'session_id and valid item id required' },
          400,
          request,
          env
        );
      }
      let existing: unknown[] = memRawListings.get(sessionId) ?? [];
      let storage: 'kv' | 'memory_fallback' = env.ZIVKO_KV ? 'kv' : 'memory_fallback';
      let warning: string | undefined;
      if (env.ZIVKO_KV && existing.length === 0) {
        try {
          const raw = await env.ZIVKO_KV.get(KV_LISTINGS_KEY(sessionId));
          if (raw) {
            const arr = JSON.parse(raw);
            if (Array.isArray(arr)) existing = arr;
          }
        } catch (err) {
          storage = 'memory_fallback';
          warning = `KV read failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}).`;
        }
      }
      const nextItems = existing.filter(
        (rec) => !(rec && typeof rec === 'object' && (rec as Record<string, unknown>).id === targetId)
      );
      if (nextItems.length === existing.length) {
        return jsonResponse(
          { ok: false, brand: 'ZivkoShop', session_id: sessionId, error: 'Item not found', storage },
          404,
          request,
          env
        );
      }
      const deletedItem = existing.find(
        (rec) => rec && typeof rec === 'object' && (rec as Record<string, unknown>).id === targetId
      ) as Record<string, unknown> | undefined;
      memRawListings.set(sessionId, nextItems);
      let sync_status: 'persisted' | 'queued' = 'persisted';
      if (env.ZIVKO_KV) {
        try {
          await env.ZIVKO_KV.put(KV_LISTINGS_KEY(sessionId), JSON.stringify(nextItems));
          try {
            const rawAudit = await env.ZIVKO_KV.get(DELETED_LISTINGS_AUDIT_KV_KEY);
            const prevAudit = rawAudit ? (JSON.parse(rawAudit) as unknown[]) : [];
            const auditList = Array.isArray(prevAudit) ? prevAudit : [];
            auditList.unshift({
              id: targetId,
              session_id: sessionId,
              title: typeof deletedItem?.title === 'string' ? deletedItem.title : '',
              deletedAt: new Date().toISOString(),
              photoCount: Array.isArray(deletedItem?.photos) ? deletedItem.photos.length : 0,
            });
            await env.ZIVKO_KV.put(
              DELETED_LISTINGS_AUDIT_KV_KEY,
              JSON.stringify(auditList.slice(0, 500))
            );
          } catch {
            // Audit log write is best-effort and must not block confirmed explicit deletion
          }
        } catch (err) {
          sync_status = 'queued';
          storage = 'memory_fallback';
          warning = `KV write failed (${err instanceof Error ? err.message.slice(0, 100) : 'storage error'}); queued in memory.`;
        }
      }
      return jsonResponse(
        {
          ok: true,
          brand: 'ZivkoShop',
          session_id: sessionId,
          deletedId: targetId,
          count: nextItems.length,
          sync_status,
          storage,
          ...(warning ? { warning } : {}),
          items: nextItems,
        },
        200,
        request,
        env
      );
    }

    // 4. Support Ticket Escalation
    if (pathname === '/api/help-tickets' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const parsed = HelpTicketSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { error: 'Please provide a short summary before creating a ticket.' },
          400,
          request,
          env
        );
      }
      const ticket: HelpTicketRecord = {
        ticketId: `hlp-${crypto.randomUUID().slice(0, 8)}`,
        subject: sanitizeZivkoText(parsed.data.subject, 'ZivkoShop Help request'),
        transcript: parsed.data.transcript,
        contact: parsed.data.contact || 'ZivkoShop User',
        source: parsed.data.source ?? 'shopper',
        status: 'open',
        createdAt: new Date().toISOString(),
      };
      memTickets.unshift(ticket);
      if (memTickets.length > 100) memTickets.length = 100;
      if (env.ZIVKO_KV) {
        try {
          await env.ZIVKO_KV.put(TICKETS_KV_KEY, JSON.stringify(memTickets));
        } catch {
          // Keep in-memory copy safely
        }
      }
      void sendTelegramAlert(
        env,
        `🎫 <b>ZivkoShop — Customer Care Ticket</b>\n<b>Ticket ID:</b> ${workerEscapeHtml(ticket.ticketId)}\n<b>Subject:</b> ${workerEscapeHtml(ticket.subject)}\n<b>From:</b> ${workerEscapeHtml(ticket.contact)} (${workerEscapeHtml(ticket.source)})`,
        'customer_care_ticket'
      );
      return jsonResponse(
        { ok: true, ticketId: ticket.ticketId, createdAt: ticket.createdAt },
        201,
        request,
        env
      );
    }

    // 5. Telephony Adapter Webhook Stub (Twilio / Exotel)
    if (pathname === '/api/telephony/webhook' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const parsed = TelephonyWebhookSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse({ error: 'Invalid telephony webhook payload.' }, 400, request, env);
      }
      const configured =
        parsed.data.provider === 'twilio'
          ? Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN)
          : Boolean(env.EXOTEL_SID && env.EXOTEL_TOKEN);

      return jsonResponse(
        {
          ok: true,
          adapter: parsed.data.provider,
          configured,
          mode: configured ? 'connected' : 'not_configured',
          brand: BRAND_NAME,
          nextAction: configured ? 'stream_to_ai_voice_bridge' : 'configure_telephony_env_vars',
        },
        200,
        request,
        env
      );
    }

    // 6. Read Saved Listing Session (Never Drops Items)
    if (pathname === '/api/catalog/validate-listing' && request.method === 'GET') {
      const sessionId = (url.searchParams.get('session_id') ?? '').trim();
      if (!sessionId) {
        return jsonResponse(
          {
            session_id: 'unknown',
            brand: 'ZivkoShop',
            items: [],
            sync_status: 'error',
            missing_fields: ['session_id_required'],
            validated_at: new Date().toISOString(),
          } satisfies ListingValidationResult,
          400,
          request,
          env
        );
      }
      const existing = await readListingSession(env, sessionId);
      if (!existing) {
        return jsonResponse(
          {
            session_id: sessionId,
            brand: 'ZivkoShop',
            items: [],
            sync_status: 'queued',
            missing_fields: [],
            validated_at: new Date().toISOString(),
          } satisfies ListingValidationResult,
          200,
          request,
          env
        );
      }
      return jsonResponse(existing, 200, request, env);
    }

    // 7. Strict JSON Listing Validation, Normalization & Safe Session Sync
    if (pathname === '/api/catalog/validate-listing' && request.method === 'POST') {
      const body = (await readJsonBody(request)) as Record<string, unknown> | null;
      const parsed = ValidateListingRequestSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          {
            session_id: typeof body?.session_id === 'string' ? body.session_id : 'unknown',
            brand: 'ZivkoShop',
            items: [],
            sync_status: 'error',
            missing_fields: ['invalid_request_payload'],
            validated_at: new Date().toISOString(),
          } satisfies ListingValidationResult,
          400,
          request,
          env
        );
      }

      const sessionId = parsed.data.session_id;
      const incomingItems = parsed.data.items ?? [];
      const existing = await readListingSession(env, sessionId);

      // Never silently drop items or return an empty array when a session record exists
      if (incomingItems.length === 0 && existing && existing.items.length > 0) {
        return jsonResponse(existing, 200, request, env);
      }

      const normalizedIncoming = incomingItems.map((raw, idx) =>
        validateAndNormalizeListingItem(raw, idx, commissionPct)
      );

      // Merge incoming items into existing session items by ID so partial syncs never erase drafts
      const mergedMap = new Map<string, NormalizedListingItem>(
        (existing?.items ?? []).map((item) => [item.id, item])
      );
      for (const item of normalizedIncoming) {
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

      const persisted = await writeListingSession(env, sessionId, result);
      if (!persisted) {
        result.sync_status = 'queued';
      }

      return jsonResponse(result, 200, request, env);
    }

    // 8. Email OTP Self-Service Reset & Buyer Sign-In (Web Crypto PBKDF2-SHA256 + Resend API)
    if (
      (pathname === '/api/seller/pin/forgot/request' ||
        pathname === '/api/otp/request' ||
        pathname === '/api/auth/email-otp/request') &&
      request.method === 'POST'
    ) {
      const otpFlag = (env.EMAIL_OTP_ENABLED ?? 'true').trim().toLowerCase();
      if (otpFlag === 'false' || otpFlag === '0' || otpFlag === 'off') {
        return jsonResponse(
          { ok: false, error: 'Email OTP PIN reset is currently disabled by Master Admin.' },
          403,
          request,
          env
        );
      }
      const resendKey = env.RESEND_API_KEY?.trim();
      if (!resendKey) {
        return jsonResponse(
          {
            ok: false,
            error: 'Email OTP provider secret (RESEND_API_KEY) is not configured in Worker secrets.',
          },
          503,
          request,
          env
        );
      }
      const body = await readJsonBody(request);
      const reqSchema = z.object({
        email: z.string().trim().min(2).max(160).optional(),
        identifier: z.string().trim().min(2).max(160).optional(),
        sellerId: z.string().trim().min(2).max(160).optional(),
        phone: z.string().trim().min(2).max(40).optional(),
        purpose: z.string().trim().max(40).optional(),
      });
      const parsed = reqSchema.safeParse(body);
      const rawIdentifier = parsed.success
        ? (parsed.data.identifier || parsed.data.sellerId || parsed.data.email || parsed.data.phone || '')
            .trim()
            .toLowerCase()
        : '';
      if (!parsed.success || !rawIdentifier) {
        return jsonResponse(
          { ok: false, error: 'Enter your registered Gmail/email, phone, or Seller ID.' },
          400,
          request,
          env
        );
      }

      const resolved = await resolveWorkerSellerRecipient(env, rawIdentifier);
      if (!resolved.ok) {
        return jsonResponse({ ok: false, error: resolved.error }, resolved.status, request, env);
      }
      const targetEmail = resolved.email;
      const masked = resolved.masked;

      const now = Date.now();
      const otpKey = await workerHashOtpKey(resolved.otpKeySeed);
      const existing = await workerReadOtpRecord(env, otpKey);
      if (existing && now - existing.lastRequestedAt < OTP_COOLDOWN_MS) {
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((OTP_COOLDOWN_MS - (now - existing.lastRequestedAt)) / 1000)
        );
        return jsonResponse(
          {
            ok: false,
            error: `Please wait ${retryAfterSeconds}s before requesting another reset code.`,
            retryAfterSeconds,
          },
          429,
          request,
          env
        );
      }

      const recentTimestamps = (existing?.requestTimestamps ?? []).filter(
        (ts) => ts > now - OTP_RATE_WINDOW_MS
      );
      if (recentTimestamps.length >= OTP_MAX_REQUESTS_PER_WINDOW) {
        const oldest = recentTimestamps[0] ?? now;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldest + OTP_RATE_WINDOW_MS - now) / 1000)
        );
        return jsonResponse(
          {
            ok: false,
            error: `OTP request limit reached. Try again in ${Math.ceil(retryAfterSeconds / 60)} min.`,
            retryAfterSeconds,
          },
          429,
          request,
          env
        );
      }

      const isBuyerLogin =
        pathname === '/api/auth/email-otp/request' ||
        (parsed.success && parsed.data.purpose === 'buyer_login');
      const code = workerGenerateSixDigitOtp();
      const emailSend = await sendEmail(env, {
        to: targetEmail,
        tag: isBuyerLogin ? 'buyer_login_otp' : 'seller_pin_reset_otp',
        subject: isBuyerLogin
          ? 'Your ZivkoShop Sign-In OTP Code'
          : 'Your ZivkoShop Seller PIN Reset Code',
        text: isBuyerLogin
          ? `Your ZivkoShop 6-digit sign-in OTP code is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`
          : `Your 6-digit PIN reset verification code for ZivkoShop is ${code}. It expires in 10 minutes. If you did not request this, ignore this email.`,
        html: `<div style="font-family:sans-serif;max-width:440px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;"><h2 style="margin:0 0 8px;color:#0f172a;">${isBuyerLogin ? 'ZivkoShop' : 'ZivkoShop Seller'}</h2><p style="margin:0 0 16px;color:#475569;font-size:14px;">${isBuyerLogin ? 'Use this 6-digit verification code to sign in to your ZivkoShop account. It expires in 10 minutes.' : 'Use this 6-digit verification code to reset your PIN. It expires in 10 minutes.'}</p><div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:14px 18px;background:#f8fafc;border-radius:8px;text-align:center;color:#0f172a;">${workerEscapeHtml(code)}</div><p style="margin:16px 0 0;color:#64748b;font-size:12px;">If you did not request this code, you can safely ignore this email.</p></div>`,
        deliveryFailedMessage: 'Could not deliver the OTP email right now. Please try again.',
      });
      if (!emailSend.ok) {
        return jsonResponse(
          { ok: false, error: emailSend.error },
          emailSend.status,
          request,
          env
        );
      }

      const { saltHex, hashHex } = await workerHashOtpCode(code);
      await workerWriteOtpRecord(env, otpKey, {
        saltHex,
        hashHex,
        expiresAt: now + OTP_EXPIRY_MS,
        attempts: 0,
        lastRequestedAt: now,
        requestTimestamps: [...recentTimestamps, now],
        destinationMasked: masked,
        consumed: false,
      });

      const spamHint = 'Please check your Spam / Promotions folder if you do not see the email in your Inbox.';
      return jsonResponse(
        {
          ok: true,
          sent: true,
          destinationMasked: masked,
          channel: resolved.isGmail ? 'gmail' : 'email',
          spamHint,
          expiresInSeconds: Math.round(OTP_EXPIRY_MS / 1000),
          retryAfterSeconds: Math.round(OTP_COOLDOWN_MS / 1000),
          deliveryMode: 'email',
          notice: isBuyerLogin
            ? '6-digit OTP sent to your email. Check Inbox or Spam.'
            : resolved.isGmail
            ? `OTP sent to Gmail (${masked}). ${spamHint}`
            : `OTP sent to registered email (${masked}). ${spamHint}`,
        },
        200,
        request,
        env
      );
    }

    if (
      (pathname === '/api/seller/pin/forgot/verify' ||
        pathname === '/api/otp/verify' ||
        pathname === '/api/auth/email-otp/verify') &&
      request.method === 'POST'
    ) {
      const otpFlag = (env.EMAIL_OTP_ENABLED ?? 'true').trim().toLowerCase();
      if (otpFlag === 'false' || otpFlag === '0' || otpFlag === 'off') {
        return jsonResponse(
          { ok: false, error: 'Email OTP PIN reset is currently disabled by Master Admin.' },
          403,
          request,
          env
        );
      }
      const body = await readJsonBody(request);
      const verifySchema = z.object({
        email: z.string().trim().min(2).max(160).optional(),
        identifier: z.string().trim().min(2).max(160).optional(),
        sellerId: z.string().trim().min(2).max(160).optional(),
        phone: z.string().trim().min(2).max(40).optional(),
        code: z.string().regex(/^\d{6}$/).optional(),
        otp: z.string().regex(/^\d{6}$/).optional(),
      });
      const parsed = verifySchema.safeParse(body);
      const submittedCode = parsed.success ? parsed.data.code || parsed.data.otp || '' : '';
      const rawIdentifier = parsed.success
        ? (parsed.data.identifier || parsed.data.sellerId || parsed.data.email || parsed.data.phone || '')
            .trim()
            .toLowerCase()
        : '';
      if (!parsed.success || !rawIdentifier || !submittedCode) {
        return jsonResponse(
          { ok: false, error: 'Enter your email, phone, or Seller ID and the 6-digit verification code.' },
          400,
          request,
          env
        );
      }

      const resolved = await resolveWorkerSellerRecipient(env, rawIdentifier);
      if (!resolved.ok) {
        return jsonResponse({ ok: false, error: resolved.error }, resolved.status, request, env);
      }
      const otpKey = await workerHashOtpKey(resolved.otpKeySeed);
      const rec = await workerReadOtpRecord(env, otpKey);
      if (!rec || rec.consumed) {
        return jsonResponse(
          { ok: false, error: 'No active reset code found. Please request a new 6-digit code.' },
          400,
          request,
          env
        );
      }
      if (Date.now() > rec.expiresAt) {
        await workerDeleteOtpRecord(env, otpKey);
        return jsonResponse(
          { ok: false, error: 'Reset code expired (10 min limit). Please request a new code.' },
          400,
          request,
          env
        );
      }
      if (rec.attempts >= OTP_MAX_VERIFY_ATTEMPTS) {
        await workerDeleteOtpRecord(env, otpKey);
        return jsonResponse(
          { ok: false, error: 'Too many invalid attempts. Please request a new 6-digit code.' },
          429,
          request,
          env
        );
      }

      const valid = await workerVerifyOtpCode(submittedCode, rec.saltHex, rec.hashHex);
      if (!valid) {
        const nextAttempts = rec.attempts + 1;
        const remaining = Math.max(0, OTP_MAX_VERIFY_ATTEMPTS - nextAttempts);
        if (remaining === 0) {
          await workerDeleteOtpRecord(env, otpKey);
          return jsonResponse(
            { ok: false, error: 'Too many invalid attempts. Please request a new 6-digit code.' },
            429,
            request,
            env
          );
        }
        await workerWriteOtpRecord(env, otpKey, { ...rec, attempts: nextAttempts });
        return jsonResponse(
          {
            ok: false,
            error: `Invalid verification code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`,
          },
          401,
          request,
          env
        );
      }

      await workerDeleteOtpRecord(env, otpKey);
      return jsonResponse(
        { ok: true, verified: true, destinationMasked: rec.destinationMasked },
        200,
        request,
        env
      );
    }

    // 8.5 Direct Order Creation & Ingestion (POST /api/orders, /api/orders/create, /api/checkout/create)
    if (
      (pathname === '/api/orders' ||
        pathname === '/api/orders/create' ||
        pathname === '/api/checkout/create' ||
        pathname === '/api/order-sync' ||
        pathname === '/api/orders/sync') &&
      request.method === 'POST'
    ) {
      const body = await readJsonBody(request);
      const createOrderSchema = z.object({
        idempotencyKey: z.string().trim().max(120).optional(),
        orderId: z.string().trim().max(80).optional(),
        customerName: z.string().trim().min(1).max(120),
        customerPhone: z.string().trim().min(7).max(40),
        customerEmail: z.string().trim().max(160).optional(),
        buyerEmail: z.string().trim().max(160).optional(),
        addressLine: z.string().trim().min(2).max(300).optional(),
        address: z.string().trim().min(2).max(300).optional(),
        pincode: z.string().trim().min(4).max(12),
        city: z.string().trim().max(80).optional(),
        paymentMethod: z.string().trim().max(40).optional(),
        subtotal: z.number().finite().nonnegative().optional(),
        deliveryFee: z.number().finite().nonnegative().optional(),
        totalAmount: z.number().finite().nonnegative(),
        walletUseAmount: z.number().finite().nonnegative().optional(),
        items: z.array(z.any()).optional(),
        itemsSummary: z.string().trim().max(2000).optional(),
      });
      const parsed = createOrderSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, error: 'Please provide required order fields (customer name, phone, address, pincode, and total).' },
          400,
          request,
          env
        );
      }
      const d = parsed.data;
      const orderId = formatZivkoOrderId(d.orderId || `ZKO-2026-${Math.floor(1000 + Math.random() * 9000)}`);
      const buyerName = sanitizeZivkoText(d.customerName || 'Customer', 'Customer');
      const rawBuyerEmail = (d.customerEmail || d.buyerEmail || '').trim().toLowerCase();
      const validBuyerEmail = z.string().email().safeParse(rawBuyerEmail).success ? rawBuyerEmail : '';
      const phone = d.customerPhone.trim();
      const address = sanitizeZivkoText(d.addressLine || d.address || '', '');
      const pincode = d.pincode.trim();
      const city = sanitizeZivkoText(d.city || '', '');
      const paymentMethod = (d.paymentMethod || 'COD').toUpperCase();
      const totalAmount = d.totalAmount;
      const subtotal = d.subtotal ?? totalAmount;
      const deliveryFee = d.deliveryFee ?? 0;
      const nowIso = new Date().toISOString();

      let itemsSummary = d.itemsSummary || '';
      if (!itemsSummary && Array.isArray(d.items) && d.items.length > 0) {
        itemsSummary = d.items
          .map((it: any) => `- ${it.title || it.productId || 'Item'} (Size: ${it.size || 'Free'}) x${it.quantity || 1} — ₹${(it.lineTotal || it.unitPrice || 0).toLocaleString('en-IN')}`)
          .join('\n');
      }
      if (!itemsSummary) {
        itemsSummary = `Total: ₹${totalAmount.toLocaleString('en-IN')}`;
      }

      const orderRecord = {
        masterOrderId: orderId,
        idempotencyKey: d.idempotencyKey || `idem_${Date.now()}`,
        customerName: buyerName,
        customerPhone: phone,
        customerEmail: validBuyerEmail,
        addressLine: address,
        pincode,
        city,
        paymentMethod,
        paymentStatus: paymentMethod === 'COD' ? 'cod_due' : 'paid',
        status: 'confirmed',
        subtotal,
        deliveryFee,
        totalAmount,
        createdAt: nowIso,
        itemsSummary,
      };

      if (env.ZIVKO_KV) {
        try {
          await env.ZIVKO_KV.put(`zivko:order:${orderId}`, JSON.stringify(orderRecord));
          const existingListRaw = await env.ZIVKO_KV.get('zivko:orders_index');
          const existingList: string[] = existingListRaw ? JSON.parse(existingListRaw) : [];
          if (!existingList.includes(orderId)) {
            existingList.unshift(orderId);
            await env.ZIVKO_KV.put('zivko:orders_index', JSON.stringify(existingList.slice(0, 100)));
          }
        } catch {
          // ignore KV write error
        }
      }

      // Send alert via Telegram and Email
      const totalFormatted = `Rs. ${totalAmount.toLocaleString('en-IN')}`;
      const telegramAlert = await sendTelegramAlert(
        env,
        `🛍️ <b>ZivkoShop — New Order Placed</b>\n<b>Order ID:</b> #${workerEscapeHtml(orderId)}\n<b>Customer:</b> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}\n<b>Phone:</b> ${workerEscapeHtml(phone)}\n<b>Payment:</b> ${workerEscapeHtml(paymentMethod)}\n<b>Total:</b> ${workerEscapeHtml(totalFormatted)}\n<b>Address:</b> ${workerEscapeHtml(address)}, ${workerEscapeHtml(city)} ${workerEscapeHtml(pincode)}\n<b>Items:</b>\n${workerEscapeHtml(itemsSummary.slice(0, 700))}`,
        'order_placed'
      );

      const emailAlert = await sendEmail(env, {
        to: [env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL],
        tag: 'order_placed_alert',
        subject: `ZivkoShop New Order: #${orderId} — ${totalFormatted}`,
        text: `ZivkoShop — New Order Placed\n\nOrder ID: #${orderId}\nBuyer: ${buyerName}${validBuyerEmail ? ` (${validBuyerEmail})` : ''}\nPhone: ${phone}\nPayment: ${paymentMethod}\nAddress: ${address}, ${city} ${pincode}\nTotal: ${totalFormatted}\n\nItems:\n${itemsSummary}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;">ZivkoShop — New Order</h2><p style="margin:0 0 12px;font-size:13px;color:#475569;">Order ID: <strong>#${workerEscapeHtml(orderId)}</strong> · ${workerEscapeHtml(paymentMethod)}</p><p style="margin:0 0 10px;font-size:13px;"><strong>Buyer:</strong> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}</p><p style="margin:0 0 10px;font-size:13px;"><strong>Phone:</strong> ${workerEscapeHtml(phone)}</p><p style="margin:0 0 12px;font-size:13px;"><strong>Address:</strong> ${workerEscapeHtml(address)}, ${workerEscapeHtml(city)} ${workerEscapeHtml(pincode)}</p><pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;">${workerEscapeHtml(itemsSummary)}</pre><div style="font-size:16px;font-weight:700;text-align:right;">Total: &#8377;${totalAmount.toLocaleString('en-IN')}</div></div>`,
      });

      return jsonResponse(
        {
          ok: true,
          brand: BRAND_NAME,
          orderId,
          order: orderRecord,
          alert: {
            telegramOk: telegramAlert.ok,
            emailOk: emailAlert.ok,
          },
        },
        200,
        request,
        env
      );
    }

    if (pathname === '/api/orders' && request.method === 'GET') {
      const orders: any[] = [];
      if (env.ZIVKO_KV) {
        try {
          const indexRaw = await env.ZIVKO_KV.get('zivko:orders_index');
          const idList: string[] = indexRaw ? JSON.parse(indexRaw) : [];
          for (const id of idList.slice(0, 30)) {
            const raw = await env.ZIVKO_KV.get(`zivko:order:${id}`);
            if (raw) {
              orders.push(JSON.parse(raw));
            }
          }
        } catch {
          // ignore
        }
      }
      return jsonResponse({ ok: true, orders, brand: BRAND_NAME }, 200, request, env);
    }

    // 9. New Order Confirmation Alerts (Telegram + Buyer/Seller/Admin Emails)
    if (
      (pathname === '/api/orders/notify-placed' ||
        pathname === '/api/email/order-confirmation' ||
        pathname === '/api/alerts/new-order') &&
      request.method === 'POST'
    ) {
      const body = await readJsonBody(request);
      const orderSchema = z.object({
        orderId: z.string().trim().min(2).max(80),
        buyerEmail: z.string().trim().email().max(160).optional(),
        customerEmail: z.string().trim().max(160).optional(),
        buyerName: z.string().trim().min(1).max(120).optional(),
        customerName: z.string().trim().min(1).max(120).optional(),
        customerPhone: z.string().trim().max(40).optional(),
        sellerEmails: z.array(z.string().trim().email().max(160)).max(20).optional(),
        adminEmail: z.string().trim().email().max(160).optional(),
        totalAmount: z.number().finite().nonnegative(),
        paymentMethod: z.string().trim().max(40).optional(),
        address: z.string().trim().max(300).optional(),
        itemsSummary: z.string().trim().max(1200).optional(),
      });
      const parsed = orderSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, error: 'Invalid ZivkoShop order alert payload.' },
          400,
          request,
          env
        );
      }
      const d = parsed.data;
      const orderId = formatZivkoOrderId(d.orderId);
      const buyerName = sanitizeZivkoText(d.buyerName || d.customerName || 'Customer', 'Customer');
      const rawBuyerEmail = (d.buyerEmail || d.customerEmail || '').trim().toLowerCase();
      const validBuyerEmail = z.string().email().safeParse(rawBuyerEmail).success ? rawBuyerEmail : '';
      const paymentLabel = sanitizeZivkoText(d.paymentMethod || 'Order Placed', 'Order Placed');
      const itemsText = d.itemsSummary
        ? sanitizeZivkoText(d.itemsSummary, 'See your ZivkoShop account for item details.')
        : 'See your ZivkoShop account for item details.';
      const addressLine = d.address ? `Delivery Address: ${sanitizeZivkoText(d.address, '')}\n` : '';
      const phoneLine = d.customerPhone ? `Phone: ${d.customerPhone}\n` : '';
      const totalFormatted = `Rs. ${d.totalAmount.toLocaleString('en-IN')}`;

      const telegramSend = await sendTelegramAlert(
        env,
        `🛍️ <b>ZivkoShop — New Order</b>\n<b>Order ID:</b> #${workerEscapeHtml(orderId)}\n<b>Customer:</b> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}\n${d.customerPhone ? `<b>Phone:</b> ${workerEscapeHtml(d.customerPhone)}\n` : ''}<b>Payment:</b> ${workerEscapeHtml(paymentLabel)}\n<b>Total:</b> ${workerEscapeHtml(totalFormatted)}\n${d.address ? `<b>Address:</b> ${workerEscapeHtml(sanitizeZivkoText(d.address, ''))}\n` : ''}\n<b>Items:</b>\n${workerEscapeHtml(itemsText.slice(0, 700))}`,
        'order_placed'
      );

      const buyerSend = validBuyerEmail
        ? await sendEmail(env, {
            to: validBuyerEmail,
            tag: 'order_confirm_buyer',
            subject: `Order Confirmed: #${orderId} — ZivkoShop`,
            text: `Hi ${buyerName},\n\nYour ZivkoShop order #${orderId} is confirmed.\nPayment: ${paymentLabel}\n${addressLine}Total: ${totalFormatted}\n\nItems:\n${itemsText}`,
            html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;">ZivkoShop — Order Confirmed</h2><p style="margin:0 0 12px;font-size:13px;color:#475569;">Order ID: <strong>#${workerEscapeHtml(orderId)}</strong> · ${workerEscapeHtml(paymentLabel)}</p><p style="margin:0 0 12px;font-size:13px;">Hi ${workerEscapeHtml(buyerName)}, thank you for shopping with ZivkoShop.</p>${d.address ? `<p style="margin:0 0 12px;font-size:13px;"><strong>Address:</strong> ${workerEscapeHtml(sanitizeZivkoText(d.address, ''))}</p>` : ''}<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;">${workerEscapeHtml(itemsText)}</pre><div style="font-size:16px;font-weight:700;text-align:right;">Total: &#8377;${d.totalAmount.toLocaleString('en-IN')}</div></div>`,
            deliveryFailedMessage: 'Failed to send buyer order confirmation email.',
          })
        : { ok: true as const, id: undefined, from: 'skipped', to: [] as string[] };

      const stakeholderRecipients = Array.from(
        new Set(
          [
            ...(d.sellerEmails ?? []),
            d.adminEmail || env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL,
          ].filter((e) => z.string().email().safeParse(e).success)
        )
      );
      const adminSend = await sendEmail(env, {
        to: stakeholderRecipients,
        tag: 'order_confirm_seller_admin',
        subject: `ZivkoShop New Order: #${orderId} — ${totalFormatted}`,
        text: `ZivkoShop — New Order Placed\n\nOrder ID: #${orderId}\nBuyer: ${buyerName}${validBuyerEmail ? ` (${validBuyerEmail})` : ''}\n${phoneLine}Payment: ${paymentLabel}\n${addressLine}Total: ${totalFormatted}\n\nItems:\n${itemsText}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;">ZivkoShop — New Order</h2><p style="margin:0 0 12px;font-size:13px;color:#475569;">Order ID: <strong>#${workerEscapeHtml(orderId)}</strong> · ${workerEscapeHtml(paymentLabel)}</p><p style="margin:0 0 10px;font-size:13px;"><strong>Buyer:</strong> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}</p>${d.customerPhone ? `<p style="margin:0 0 10px;font-size:13px;"><strong>Phone:</strong> ${workerEscapeHtml(d.customerPhone)}</p>` : ''}${d.address ? `<p style="margin:0 0 12px;font-size:13px;"><strong>Address:</strong> ${workerEscapeHtml(sanitizeZivkoText(d.address, ''))}</p>` : ''}<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;">${workerEscapeHtml(itemsText)}</pre><div style="font-size:16px;font-weight:700;text-align:right;">Total: &#8377;${d.totalAmount.toLocaleString('en-IN')}</div></div>`,
        deliveryFailedMessage: 'Failed to send seller/admin order alert email.',
      });

      const anyOk = telegramSend.ok || adminSend.ok;
      return jsonResponse(
        {
          ok: anyOk && buyerSend.ok,
          brand: BRAND_NAME,
          orderId,
          telegramOk: telegramSend.ok,
          buyerOk: buyerSend.ok,
          sellerAdminOk: adminSend.ok,
          errors: [
            ...(!telegramSend.ok ? [`telegram: ${telegramSend.error}`] : []),
            ...(!buyerSend.ok ? [`buyer: ${buyerSend.error}`] : []),
            ...(!adminSend.ok ? [`seller/admin: ${adminSend.error}`] : []),
          ],
        },
        anyOk ? 200 : 503,
        request,
        env
      );
    }

    // 10. Order Cancellation Alerts (Telegram + Buyer/Seller/Admin Emails)
    if (
      (pathname === '/api/orders/notify-cancelled' ||
        pathname === '/api/email/order-cancelled' ||
        pathname === '/api/alerts/cancellation') &&
      request.method === 'POST'
    ) {
      const body = await readJsonBody(request);
      const cancelSchema = z.object({
        orderId: z.string().trim().min(2).max(80),
        buyerEmail: z.string().trim().email().max(160).optional(),
        customerEmail: z.string().trim().max(160).optional(),
        buyerName: z.string().trim().min(1).max(120).optional(),
        customerName: z.string().trim().min(1).max(120).optional(),
        customerPhone: z.string().trim().max(40).optional(),
        reason: z.string().trim().max(300).optional(),
        sellerEmails: z.array(z.string().trim().email().max(160)).max(20).optional(),
        adminEmail: z.string().trim().email().max(160).optional(),
        totalAmount: z.number().finite().nonnegative().optional(),
        itemsSummary: z.string().trim().max(1200).optional(),
      });
      const parsed = cancelSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, error: 'Invalid ZivkoShop order cancellation alert payload.' },
          400,
          request,
          env
        );
      }
      const d = parsed.data;
      const orderId = formatZivkoOrderId(d.orderId);
      const buyerName = sanitizeZivkoText(d.buyerName || d.customerName || 'Customer', 'Customer');
      const rawBuyerEmail = (d.buyerEmail || d.customerEmail || '').trim().toLowerCase();
      const validBuyerEmail = z.string().email().safeParse(rawBuyerEmail).success ? rawBuyerEmail : '';
      const safeReason = sanitizeZivkoText(d.reason || 'Order cancelled', 'Order cancelled');
      const totalText =
        typeof d.totalAmount === 'number' ? `\nOrder Total: Rs. ${d.totalAmount.toLocaleString('en-IN')}` : '';

      const telegramSend = await sendTelegramAlert(
        env,
        `❌ <b>ZivkoShop — Order Cancelled</b>\n<b>Order ID:</b> #${workerEscapeHtml(orderId)}\n<b>Customer:</b> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}${d.customerPhone ? `\n<b>Phone:</b> ${workerEscapeHtml(d.customerPhone)}` : ''}${typeof d.totalAmount === 'number' ? `\n<b>Order Total:</b> Rs. ${d.totalAmount.toLocaleString('en-IN')}` : ''}\n<b>Reason:</b> ${workerEscapeHtml(safeReason)}`,
        'order_cancelled'
      );

      const buyerSend = validBuyerEmail
        ? await sendEmail(env, {
            to: validBuyerEmail,
            tag: 'order_cancel_buyer',
            subject: `Order Cancelled: #${orderId} — ZivkoShop`,
            text: `Hi ${buyerName},\n\nYour ZivkoShop order #${orderId} has been cancelled.\nReason: ${safeReason}${totalText}${d.itemsSummary ? `\n\nItems:\n${sanitizeZivkoText(d.itemsSummary, '')}` : ''}`,
            html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;color:#be123c;">ZivkoShop — Order Cancelled</h2><p style="margin:0 0 12px;font-size:13px;color:#475569;">Order ID: <strong>#${workerEscapeHtml(orderId)}</strong></p><p style="margin:0 0 10px;font-size:13px;">Hi ${workerEscapeHtml(buyerName)}, your order has been cancelled.</p><div style="background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:10px 12px;font-size:13px;color:#881337;margin-bottom:12px;"><strong>Reason:</strong> ${workerEscapeHtml(safeReason)}</div>${d.itemsSummary ? `<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;">${workerEscapeHtml(sanitizeZivkoText(d.itemsSummary, ''))}</pre>` : ''}${typeof d.totalAmount === 'number' ? `<div style="font-size:15px;font-weight:700;text-align:right;">Total: &#8377;${d.totalAmount.toLocaleString('en-IN')}</div>` : ''}</div>`,
            deliveryFailedMessage: 'Failed to send buyer cancellation email.',
          })
        : { ok: true as const, id: undefined, from: 'skipped', to: [] as string[] };

      const stakeholderRecipients = Array.from(
        new Set(
          [
            ...(d.sellerEmails ?? []),
            d.adminEmail || env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL,
          ].filter((e) => z.string().email().safeParse(e).success)
        )
      );
      const adminSend = await sendEmail(env, {
        to: stakeholderRecipients,
        tag: 'order_cancel_seller_admin',
        subject: `ZivkoShop Order Cancelled: #${orderId}`,
        text: `ZivkoShop — Order Cancelled Alert\n\nOrder ID: #${orderId}\nBuyer: ${buyerName}${validBuyerEmail ? ` (${validBuyerEmail})` : ''}\nReason: ${safeReason}${totalText}${d.itemsSummary ? `\n\nItems:\n${sanitizeZivkoText(d.itemsSummary, '')}` : ''}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;color:#be123c;">ZivkoShop — Order Cancelled</h2><p style="margin:0 0 12px;font-size:13px;color:#475569;">Order ID: <strong>#${workerEscapeHtml(orderId)}</strong></p><p style="margin:0 0 10px;font-size:13px;"><strong>Buyer:</strong> ${workerEscapeHtml(buyerName)}${validBuyerEmail ? ` (${workerEscapeHtml(validBuyerEmail)})` : ''}</p><div style="background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:10px 12px;font-size:13px;color:#881337;margin-bottom:12px;"><strong>Reason:</strong> ${workerEscapeHtml(safeReason)}</div>${d.itemsSummary ? `<pre style="background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;font-size:12px;white-space:pre-wrap;">${workerEscapeHtml(sanitizeZivkoText(d.itemsSummary, ''))}</pre>` : ''}${typeof d.totalAmount === 'number' ? `<div style="font-size:15px;font-weight:700;text-align:right;">Total: &#8377;${d.totalAmount.toLocaleString('en-IN')}</div>` : ''}</div>`,
        deliveryFailedMessage: 'Failed to send seller/admin cancellation email.',
      });

      const anyOk = telegramSend.ok || adminSend.ok;
      return jsonResponse(
        {
          ok: anyOk && buyerSend.ok,
          brand: BRAND_NAME,
          orderId,
          telegramOk: telegramSend.ok,
          buyerOk: buyerSend.ok,
          sellerAdminOk: adminSend.ok,
          errors: [
            ...(!telegramSend.ok ? [`telegram: ${telegramSend.error}`] : []),
            ...(!buyerSend.ok ? [`buyer: ${buyerSend.error}`] : []),
            ...(!adminSend.ok ? [`seller/admin: ${adminSend.error}`] : []),
          ],
        },
        anyOk ? 200 : 503,
        request,
        env
      );
    }

    // 11. Refund & Replacement Alerts (Telegram + Admin Email)
    if (
      (pathname === '/api/orders/notify-refund' ||
        pathname === '/api/alerts/refund' ||
        pathname === '/api/orders/notify-replacement' ||
        pathname === '/api/alerts/replacement') &&
      request.method === 'POST'
    ) {
      const isRefund = pathname.includes('refund');
      const body = await readJsonBody(request);
      const schema = z.object({
        orderId: z.string().trim().min(2).max(80),
        customerName: z.string().trim().max(120).optional(),
        buyerName: z.string().trim().max(120).optional(),
        customerEmail: z.string().trim().max(160).optional(),
        customerPhone: z.string().trim().max(40).optional(),
        amount: z.number().finite().nonnegative().optional(),
        reason: z.string().trim().max(300).optional(),
        adminEmail: z.string().trim().email().max(160).optional(),
      });
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse(
          { ok: false, error: `Invalid ZivkoShop ${isRefund ? 'refund' : 'replacement'} alert payload.` },
          400,
          request,
          env
        );
      }
      const d = parsed.data;
      const orderId = formatZivkoOrderId(d.orderId);
      const customerName = sanitizeZivkoText(d.customerName || d.buyerName || 'Customer', 'Customer');
      const reason = sanitizeZivkoText(
        d.reason || (isRefund ? 'Refund requested' : 'Replacement requested'),
        isRefund ? 'Refund requested' : 'Replacement requested'
      );
      const label = isRefund ? 'Refund' : 'Replacement';
      const icon = isRefund ? '💸' : '🔁';
      const amountLine =
        typeof d.amount === 'number' ? `\nAmount: Rs. ${d.amount.toLocaleString('en-IN')}` : '';

      const telegramSend = await sendTelegramAlert(
        env,
        `${icon} <b>ZivkoShop — ${label} Alert</b>\n<b>Order ID:</b> #${workerEscapeHtml(orderId)}\n<b>Customer:</b> ${workerEscapeHtml(customerName)}${d.customerPhone ? `\n<b>Phone:</b> ${workerEscapeHtml(d.customerPhone)}` : ''}${typeof d.amount === 'number' ? `\n<b>Amount:</b> Rs. ${d.amount.toLocaleString('en-IN')}` : ''}\n<b>Reason:</b> ${workerEscapeHtml(reason)}`,
        isRefund ? 'order_refund' : 'order_replacement'
      );
      const adminTo = d.adminEmail || env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL;
      const adminSend = await sendEmail(env, {
        to: adminTo,
        tag: isRefund ? 'order_refund_admin' : 'order_replacement_admin',
        subject: `ZivkoShop ${label} Alert: #${orderId}`,
        text: `ZivkoShop — ${label} Alert\n\nOrder ID: #${orderId}\nCustomer: ${customerName}${d.customerPhone ? `\nPhone: ${d.customerPhone}` : ''}${amountLine}\nReason: ${reason}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;">ZivkoShop — ${label} Alert</h2><p style="margin:0 0 10px;font-size:13px;"><strong>Order ID:</strong> #${workerEscapeHtml(orderId)}</p><p style="margin:0 0 10px;font-size:13px;"><strong>Customer:</strong> ${workerEscapeHtml(customerName)}</p>${typeof d.amount === 'number' ? `<p style="margin:0 0 10px;font-size:13px;"><strong>Amount:</strong> &#8377;${d.amount.toLocaleString('en-IN')}</p>` : ''}<p style="margin:0;font-size:13px;"><strong>Reason:</strong> ${workerEscapeHtml(reason)}</p></div>`,
        deliveryFailedMessage: `Failed to send ZivkoShop ${label.toLowerCase()} alert email.`,
      });
      const anyOk = telegramSend.ok || adminSend.ok;
      return jsonResponse(
        {
          ok: anyOk,
          brand: BRAND_NAME,
          orderId,
          type: isRefund ? 'refund' : 'replacement',
          telegramOk: telegramSend.ok,
          adminEmailOk: adminSend.ok,
        },
        anyOk ? 200 : 503,
        request,
        env
      );
    }

    // 12. Security Alert (Repeated Invalid Password/PIN Attempts)
    if (pathname === '/api/alerts/security' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const secSchema = z.object({
        scope: z.string().trim().max(80).optional(),
        accountLabel: z.string().trim().min(1).max(120),
        attemptCount: z.number().int().min(1).max(1000).optional(),
        reason: z.string().trim().max(300).optional(),
        adminEmail: z.string().trim().email().max(160).optional(),
      });
      const parsed = secSchema.safeParse(body);
      if (!parsed.success) {
        return jsonResponse({ ok: false, error: 'Invalid security alert payload.' }, 400, request, env);
      }
      const d = parsed.data;
      const count = d.attemptCount ?? 2;
      const label = sanitizeZivkoText(d.accountLabel, 'ZivkoShop Account');
      const reason = sanitizeZivkoText(
        d.reason || `${count} consecutive wrong password/PIN attempts detected`,
        `${count} consecutive wrong password/PIN attempts detected`
      );
      const telegramSend = await sendTelegramAlert(
        env,
        `🚨 <b>ZivkoShop — Security Alert</b>\n<b>Account:</b> ${workerEscapeHtml(label)}\n<b>Attempts:</b> ${count}\n<b>Reason:</b> ${workerEscapeHtml(reason)}`,
        'security_alert'
      );
      const adminTo = d.adminEmail || env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL;
      const adminSend = await sendEmail(env, {
        to: adminTo,
        tag: 'security_alert_admin',
        subject: `ZivkoShop Security Alert: ${count} Wrong Password Attempts (${label})`,
        text: `ZivkoShop — Security Alert\n\nAccount: ${label}\nAttempts: ${count}\nReason: ${reason}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #fecdd3;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;color:#be123c;">ZivkoShop — Security Alert</h2><p style="margin:0 0 8px;font-size:13px;"><strong>Account:</strong> ${workerEscapeHtml(label)}</p><p style="margin:0 0 8px;font-size:13px;"><strong>Attempts:</strong> ${count}</p><p style="margin:0;font-size:13px;"><strong>Reason:</strong> ${workerEscapeHtml(reason)}</p></div>`,
        deliveryFailedMessage: 'Failed to send ZivkoShop security alert email.',
      });
      const anyOk = telegramSend.ok || adminSend.ok;
      return jsonResponse(
        {
          ok: anyOk,
          brand: BRAND_NAME,
          telegramOk: telegramSend.ok,
          adminEmailOk: adminSend.ok,
        },
        anyOk ? 200 : 503,
        request,
        env
      );
    }

    // 13. Dedicated Telegram Test Route (POST /api/telegram/test)
    if (pathname === '/api/telegram/test' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const customMessage =
        body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
          ? sanitizeZivkoText(body.message, 'Telegram alert pipeline check.').slice(0, 400)
          : 'Telegram alert pipeline check.';
      const result = await sendTelegramAlert(
        env,
        `✅ <b>ZivkoShop — Test Telegram Alert</b>\n<b>Worker:</b> ${WORKER_NAME}\n<b>Message:</b> ${workerEscapeHtml(customMessage)}\n<b>Time:</b> ${new Date().toISOString()}`,
        'telegram_test'
      );
      return jsonResponse(
        {
          ok: result.ok,
          status: result.status,
          error: result.error,
          brand: BRAND_NAME,
          worker: WORKER_NAME,
          chatId: env.TELEGRAM_CHAT_ID?.trim() || env.ZIVKO_TELEGRAM_CHAT_ID?.trim() || DEFAULT_TELEGRAM_CHAT_ID,
        },
        result.ok ? 200 : result.status || 503,
        request,
        env
      );
    }

    // 14. ZivkoShop Combined Test Alert (Telegram + Admin Email)
    if (pathname === '/api/alerts/test' && request.method === 'POST') {
      const body = await readJsonBody(request);
      const customMessage =
        body && typeof body === 'object' && 'message' in body && typeof body.message === 'string'
          ? sanitizeZivkoText(body.message, 'ZivkoShop alert pipeline check.').slice(0, 400)
          : 'ZivkoShop alert pipeline check.';
      const telegramSend = await sendTelegramAlert(
        env,
        `✅ <b>ZivkoShop — Test Alert</b>\n<b>Worker:</b> ${WORKER_NAME}\n<b>Message:</b> ${workerEscapeHtml(customMessage)}\n<b>Time:</b> ${new Date().toISOString()}`,
        'test_alert'
      );
      const adminTo = env.ZIVKO_ORDER_ALERT_EMAIL?.trim() || DEFAULT_ADMIN_ALERT_EMAIL;
      const adminSend = await sendEmail(env, {
        to: adminTo,
        tag: 'test_alert_admin',
        subject: 'ZivkoShop — Test Alert',
        text: `ZivkoShop Test Alert\n\nWorker: ${WORKER_NAME}\nMessage: ${customMessage}\nTime: ${new Date().toISOString()}`,
        html: `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e2e8f0;border-radius:12px;color:#0f172a;"><h2 style="margin:0 0 6px;color:#0f766e;">ZivkoShop — Test Alert</h2><p style="margin:0 0 8px;font-size:13px;"><strong>Worker:</strong> ${workerEscapeHtml(WORKER_NAME)}</p><p style="margin:0;font-size:13px;">${workerEscapeHtml(customMessage)}</p></div>`,
        deliveryFailedMessage: 'Failed to send ZivkoShop test alert email.',
      });
      const anyOk = telegramSend.ok || adminSend.ok;
      return jsonResponse(
        {
          ok: anyOk,
          brand: BRAND_NAME,
          worker: WORKER_NAME,
          telegramOk: telegramSend.ok,
          telegramStatus: telegramSend.status,
          telegramError: telegramSend.ok ? undefined : telegramSend.error,
          adminEmailOk: adminSend.ok,
          adminEmailError: adminSend.ok ? undefined : adminSend.error,
        },
        anyOk ? 200 : 503,
        request,
        env
      );
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      try {
        const assetResp = await env.ASSETS.fetch(request);
        if (assetResp && assetResp.status !== 404) {
          return assetResp;
        }
      } catch {
        // fall through
      }
    }

    return jsonResponse(
      { ok: false, error: 'Not found', worker: WORKER_NAME, brand: BRAND_NAME },
      404,
      request,
      env
    );
    } catch (err) {
      return jsonResponse(
        {
          ok: false,
          brand: BRAND_NAME,
          worker: WORKER_NAME,
          error: err instanceof Error ? err.message.slice(0, 180) : 'Unexpected Worker error.',
        },
        500,
        request,
        env
      );
    }
  },
};

/* -------------------------------------------------------------------------- */
/*  Worker Email OTP Helpers (Web Crypto PBKDF2-SHA256, zero plaintext OTP)   */
/* -------------------------------------------------------------------------- */

interface WorkerSendEmailParams {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  tag?: string;
  deliveryFailedMessage?: string;
}

type WorkerSendEmailResult =
  | { ok: true; id?: string; from: string; to: string[] }
  | { ok: false; status: number; error: string };

function workerEscapeHtml(raw: string): string {
  return String(raw)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatZivkoOrderId(raw: string): string {
  const cleaned = String(raw ?? '').trim().replace(/^#/, '');
  if (!cleaned) return 'ZKO-ORDER';
  return cleaned.replace(/^PMM[-_]?/i, 'ZKO-');
}

function formatTelegramPlainText(raw: string): string {
  return String(raw ?? '')
    .replace(DISALLOWED_BRAND_TOKENS, 'ZivkoShop')
    .replace(/#PMM[-_]?/gi, '#ZKO-')
    .replace(/<[^>]+>/g, '')
    .trim()
    .slice(0, 3800);
}

async function sendTelegramAlert(
  env: Env,
  text: string,
  tag = 'alert'
): Promise<{ ok: boolean; status: number; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() || env.ZIVKO_TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    env.TELEGRAM_CHAT_ID?.trim() || env.ZIVKO_TELEGRAM_CHAT_ID?.trim() || DEFAULT_TELEGRAM_CHAT_ID;
  if (!token) {
    const error = 'TELEGRAM_BOT_TOKEN is missing in Worker secrets.';
    console.error(`[telegram][${tag}] ${error}`);
    return { ok: false, status: 503, error };
  }
  if (!chatId) {
    const error = 'TELEGRAM_CHAT_ID is missing in Worker variables/secrets.';
    console.error(`[telegram][${tag}] ${error}`);
    return { ok: false, status: 503, error };
  }

  const htmlText = String(text ?? '')
    .replace(DISALLOWED_BRAND_TOKENS, 'ZivkoShop')
    .replace(/#PMM[-_]?/gi, '#ZKO-')
    .trim()
    .slice(0, 3800);

  const redactToken = (msg: string) => msg.replace(token, '[redacted]').slice(0, 200);
  const apiUrl = `https://api.telegram.org/bot${token}/sendMessage`;

  try {
    let resp = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: htmlText,
        parse_mode: 'HTML',
        disable_web_page_preview: true,
      }),
    });

    // If Telegram rejects HTML formatting, retry once as clean plain text.
    if (!resp.ok && resp.status === 400) {
      const firstErrBody = redactToken(await resp.text().catch(() => ''));
      console.warn(`[telegram][${tag}] HTML parse failed (HTTP 400): ${firstErrBody}. Retrying plain text.`);
      resp = await fetch(apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: formatTelegramPlainText(htmlText),
          disable_web_page_preview: true,
        }),
      });
    }

    if (!resp.ok) {
      const errBody = redactToken(await resp.text().catch(() => ''));
      const error = errBody
        ? `Telegram delivery failed (HTTP ${resp.status}): ${errBody}`
        : `Telegram delivery failed (HTTP ${resp.status}).`;
      console.error(`[telegram][${tag}] ${error}`);
      return { ok: false, status: resp.status, error };
    }
    return { ok: true, status: resp.status };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Telegram network error.';
    const error = redactToken(rawMsg);
    console.error(`[telegram][${tag}] Network error: ${error}`);
    return { ok: false, status: 502, error };
  }
}

async function sendEmail(
  env: Env,
  params: WorkerSendEmailParams
): Promise<WorkerSendEmailResult> {
  const tag = params.tag || 'email';
  const resendKey = env.RESEND_API_KEY?.trim();
  if (!resendKey) {
    const error = 'Email provider API key (RESEND_API_KEY) is missing in Worker secrets.';
    console.error(`[sendEmail][${tag}] ${error}`);
    return { ok: false, status: 503, error };
  }
  const fromAddress = env.ZIVKO_EMAIL_FROM?.trim() || 'ZivkoShop <onboarding@resend.dev>';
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
  const deliveryFailedMsg =
    params.deliveryFailedMessage || 'Could not deliver the email right now. Please try again.';
  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${resendKey}`,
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
    console.error(`[sendEmail][${tag}] Network error: ${reason}`);
    return {
      ok: false,
      status: 502,
      error: 'Could not reach the email delivery service. Please try again.',
    };
  }
}

interface WorkerOtpRecord {
  saltHex: string;
  hashHex: string;
  expiresAt: number;
  attempts: number;
  lastRequestedAt: number;
  requestTimestamps: number[];
  destinationMasked: string;
  consumed?: boolean;
}

const memOtpRecords = new Map<string, WorkerOtpRecord>();

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function hexToBytes(hex: string): Uint8Array {
  const len = Math.floor(hex.length / 2);
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function workerGenerateSixDigitOtp(): string {
  const buf = new Uint32Array(1);
  const limit = 4294967296 - (4294967296 % 900000);
  let val = 0;
  do {
    crypto.getRandomValues(buf);
    val = buf[0] ?? 0;
  } while (val >= limit);
  return String(100000 + (val % 900000));
}

interface WorkerSellerDirectoryEntry {
  sellerId?: string;
  userId?: string;
  email?: string;
  phone?: string;
  contact?: string;
  deleted?: boolean;
  blocked?: boolean;
}

async function resolveWorkerSellerRecipient(
  env: Env,
  rawIdentifier: string
): Promise<
  | { ok: true; email: string; masked: string; isGmail: boolean; otpKeySeed: string }
  | { ok: false; status: number; error: string }
> {
  const lowered = rawIdentifier.trim().toLowerCase();
  if (!lowered) {
    return {
      ok: false,
      status: 400,
      error: 'Enter your registered Gmail/email, phone, or Seller ID.',
    };
  }
  const queryDigits = lowered.includes('@') ? '' : lowered.replace(/\D/g, '');
  const queryPhone10 = queryDigits.length >= 10 ? queryDigits.slice(-10) : '';

  let directory: WorkerSellerDirectoryEntry[] = [];
  if (env.ZIVKO_KV) {
    try {
      const rawDir = await env.ZIVKO_KV.get(SELLER_DIRECTORY_KV_KEY);
      if (rawDir) {
        const parsedDir = JSON.parse(rawDir);
        if (Array.isArray(parsedDir)) directory = parsedDir as WorkerSellerDirectoryEntry[];
      }
    } catch {
      directory = [];
    }
  }

  if (directory.length > 0) {
    const matches = directory.filter((entry) => {
      if (!entry || entry.deleted) return false;
      const entryId = (entry.sellerId || entry.userId || '').trim().toLowerCase();
      if (entryId && entryId === lowered) return true;
      const entryEmail = (entry.email || '').trim().toLowerCase();
      if (entryEmail && entryEmail === lowered) return true;
      const entryContact = (entry.contact || '').trim().toLowerCase();
      if (entryContact && entryContact === lowered) return true;
      if (queryPhone10) {
        const phoneDigits = (entry.phone || (!entryContact.includes('@') ? entryContact : '')).replace(/\D/g, '');
        if (phoneDigits.length >= 10 && phoneDigits.slice(-10) === queryPhone10) return true;
      }
      return false;
    });
    if (matches.length > 1) {
      return {
        ok: false,
        status: 409,
        error: 'Multiple shops share this contact. Enter your unique Seller ID to reset your own PIN.',
      };
    }
    const matched = matches[0];
    if (matched) {
      if (matched.blocked) {
        return { ok: false, status: 403, error: 'This seller account is blocked by Master Admin.' };
      }
      const candidateEmail = (
        matched.email || (matched.contact && matched.contact.includes('@') ? matched.contact : '')
      )
        .trim()
        .toLowerCase();
      if (!z.string().email().safeParse(candidateEmail).success) {
        return {
          ok: false,
          status: 400,
          error: 'No registered Gmail/email address is linked to this seller account.',
        };
      }
      const canonicalId = (matched.sellerId || matched.userId || candidateEmail).trim().toLowerCase();
      return {
        ok: true,
        email: candidateEmail,
        masked: candidateEmail.replace(/^(..).*(@.*)$/, '$1***$2'),
        isGmail: /@(gmail|googlemail)\.com$/i.test(candidateEmail),
        otpKeySeed: `seller:${canonicalId}`,
      };
    }
  }

  if (z.string().email().safeParse(lowered).success) {
    return {
      ok: true,
      email: lowered,
      masked: lowered.replace(/^(..).*(@.*)$/, '$1***$2'),
      isGmail: /@(gmail|googlemail)\.com$/i.test(lowered),
      otpKeySeed: `email:${lowered}`,
    };
  }

  return {
    ok: false,
    status: 404,
    error:
      'No matching seller account with a linked Gmail/email was found for that Seller ID or phone. Try your registered Gmail address.',
  };
}

async function workerHashOtpKey(email: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(email));
  return bytesToHex(new Uint8Array(digest)).slice(0, 32);
}

async function workerDerivePbkdf2Hex(code: string, saltBytes: Uint8Array): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(code),
    { name: 'PBKDF2' },
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new Uint8Array(saltBytes), iterations: 100000, hash: 'SHA-256' },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

async function workerHashOtpCode(code: string): Promise<{ saltHex: string; hashHex: string }> {
  const saltBytes = crypto.getRandomValues(new Uint8Array(16));
  const hashHex = await workerDerivePbkdf2Hex(code, saltBytes);
  return { saltHex: bytesToHex(saltBytes), hashHex };
}

async function workerVerifyOtpCode(
  code: string,
  saltHex: string,
  expectedHashHex: string
): Promise<boolean> {
  const derivedHex = await workerDerivePbkdf2Hex(code, hexToBytes(saltHex));
  if (derivedHex.length !== expectedHashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < derivedHex.length; i += 1) {
    diff |= derivedHex.charCodeAt(i) ^ expectedHashHex.charCodeAt(i);
  }
  return diff === 0;
}

async function workerReadOtpRecord(env: Env, key: string): Promise<WorkerOtpRecord | null> {
  if (env.ZIVKO_KV) {
    try {
      const raw = await env.ZIVKO_KV.get(OTP_KV_PREFIX + key);
      if (raw) {
        const parsed = JSON.parse(raw) as WorkerOtpRecord;
        if (parsed && typeof parsed.hashHex === 'string') return parsed;
      }
    } catch {
      // fall through to memory fallback
    }
  }
  return memOtpRecords.get(key) ?? null;
}

async function workerWriteOtpRecord(
  env: Env,
  key: string,
  record: WorkerOtpRecord
): Promise<void> {
  memOtpRecords.set(key, record);
  if (env.ZIVKO_KV) {
    try {
      await env.ZIVKO_KV.put(OTP_KV_PREFIX + key, JSON.stringify(record));
    } catch {
      // keep isolate copy
    }
  }
}

async function workerDeleteOtpRecord(env: Env, key: string): Promise<void> {
  memOtpRecords.delete(key);
  if (env.ZIVKO_KV) {
    try {
      if (typeof env.ZIVKO_KV.delete === 'function') {
        await env.ZIVKO_KV.delete(OTP_KV_PREFIX + key);
      } else {
        await env.ZIVKO_KV.put(
          OTP_KV_PREFIX + key,
          JSON.stringify({
            saltHex: '',
            hashHex: '',
            expiresAt: 0,
            attempts: 0,
            lastRequestedAt: Date.now(),
            requestTimestamps: [],
            destinationMasked: '',
            consumed: true,
          })
        );
      }
    } catch {
      // ignore delete errors
    }
  }
}
