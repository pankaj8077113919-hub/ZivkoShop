import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertTriangle,
  Ban,
  Bot,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  IndianRupee,
  KeyRound,
  Loader2,
  MapPin,
  Package,
  Percent,
  Phone,
  Plus,
  RefreshCw,
  Share2,
  ShieldCheck,
  Store,
  Trash2,
  UserCheck,
  Video,
  X,
  XCircle,
  ZoomIn,
} from 'lucide-react';
import {
  Product,
  SellerKycApplication,
  SellerKycStatus,
  StoreOrder,
  StoreSettings,
} from '../types';
import {
  PRIMARY_STORE_NAME,
  getActiveRoleUrl,
  isPendingApprovalProduct,
  isSellerSubmittedProduct,
  normalizeProductApprovalStatus,
  productBelongsToSeller,
  readUnifiedProductsWithPending,
} from '../utils/storeIsolation';
import { compressBulkImageToJpeg1200 } from '../utils/imageCompressor';
import {
  AdminSellerAccount,
  PublicSellerSummary,
  addAdminSeller,
  approveAdminSellerKyc,
  deleteAdminSeller,
  fetchAdminSellers,
  rejectAdminSellerKyc,
  updateAdminSeller,
} from '../utils/serverAuthClient';
import {
  calculatePerOrderSettlementLine,
  getNormalizedCommissionConfig,
  resolveCommissionPercent,
} from '../utils/commissionLedger';
import {
  syncProductToCloud,
  updateSellerKycStatusInCloud,
} from '../utils/firebaseStoreSync';
import { formatINR } from '../data/products';
import {
  SellerPresenceStatus,
  subscribeToSellersOnlinePresence,
} from '../utils/webrtcCallService';
import { auth, db, firebaseConfig } from '../firebase';
import { AdminSellerVideoCallModal } from './AdminSellerVideoCallModal';

function extractMediaEntryUrl(entry: unknown): string {
  if (typeof entry === 'string') return entry.trim();
  if (entry && typeof entry === 'object') {
    const obj = entry as Record<string, unknown>;
    const val = obj.url ?? obj.src ?? obj.imageUrl ?? obj.photoUrl ?? obj.downloadURL;
    if (typeof val === 'string') return val.trim();
  }
  return '';
}

function getPendingCardThumbUrl(product: Product): string {
  const raw = product as Product & Record<string, unknown>;
  const candidates: unknown[] = [
    Array.isArray(raw.images) ? raw.images[0] : undefined,
    Array.isArray(raw.photos) ? raw.photos[0] : undefined,
    Array.isArray(raw.gallery) ? raw.gallery[0] : undefined,
    raw.photoUrl,
    raw.imageUrl,
    Array.isArray(raw.media) ? raw.media[0] : undefined,
    raw.image,
    product.colors?.[0]?.image,
    product.colors?.[0]?.photos?.[0]?.url,
  ];
  for (const candidate of candidates) {
    const url = extractMediaEntryUrl(candidate);
    if (!url) continue;
    if (/^blob:/i.test(url)) return '';
    return url;
  }
  return '';
}

const LazySellerApp = lazy(() =>
  import('./SellerApp').then((m) => ({ default: m.SellerApp }))
);

interface AdminSellersTabProps {
  products: Product[];
  orders: StoreOrder[];
  storeSettings: StoreSettings;
  sellerKycApplications?: SellerKycApplication[];
  onUpdateLocalSellerKycStatus?: (
    sellerId: string,
    status: SellerKycStatus,
    extra?: { rejectionReason?: string; commissionPercent?: number }
  ) => void;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onUpdateProduct: (productId: string, updates: Partial<Product>) => void;
  onAddProduct?: (product: Product) => void;
  onDeleteProduct?: (productId: string) => void;
  onPendingCountChange?: (count: number) => void;
}

type SellerSubTab = 'shops' | 'approvals' | 'payouts';

export const AdminSellersTab: React.FC<AdminSellersTabProps> = ({
  products,
  orders,
  storeSettings,
  sellerKycApplications = [],
  onUpdateLocalSellerKycStatus,
  onUpdateStoreSettings,
  onUpdateProduct,
  onAddProduct,
  onDeleteProduct,
  onPendingCountChange,
}) => {
  const [subTab, setSubTab] = useState<SellerSubTab>('shops');
  const [inspectedSeller, setInspectedSeller] =
    useState<AdminSellerAccount | null>(null);
  const [sellers, setSellers] = useState<AdminSellerAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [statusMsg, setStatusMsg] = useState('');

  const appendAdminSellerAudit = useCallback(
    (seller: Pick<AdminSellerAccount, 'id' | 'shopName'>, action: string, details?: string) => {
      const entry = {
        id: `AUD-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        sellerId: seller.id,
        shopName: seller.shopName || 'ZivkoShop Seller',
        action,
        details,
        at: new Date().toLocaleString('en-IN', {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
      };
      onUpdateStoreSettings({
        ...storeSettings,
        adminSellerAuditLogs: [
          entry,
          ...(storeSettings.adminSellerAuditLogs || []),
        ].slice(0, 120),
      });
    },
    [storeSettings, onUpdateStoreSettings]
  );

  // Pending Seller KYC verification UI state
  const [kycCommissionDrafts, setKycCommissionDrafts] = useState<
    Record<string, string>
  >({});
  const [rejectingKycId, setRejectingKycId] = useState<string | null>(null);
  const [kycRejectReason, setKycRejectReason] = useState('');
  const [previewPhoto, setPreviewPhoto] = useState<{
    url: string;
    title: string;
  } | null>(null);

  // Register new shop form
  const [showAddForm, setShowAddForm] = useState(false);
  const [newShopName, setNewShopName] = useState('');
  const [newOwnerName, setNewOwnerName] = useState('');
  const [newMobile, setNewMobile] = useState('');
  const [newAddress, setNewAddress] = useState('Kasganj Market, UP - 207123');
  const [newCommission, setNewCommission] = useState('10');
  const [newPin, setNewPin] = useState('');
  const [addingSeller, setAddingSeller] = useState(false);

  // Per-shop UI states
  const [visiblePins, setVisiblePins] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [editingPinSellerId, setEditingPinSellerId] = useState<string | null>(
    null
  );
  const [editPinValue, setEditPinValue] = useState('');
  const [editingCommSellerId, setEditingCommSellerId] = useState<string | null>(
    null
  );
  const [editCommValue, setEditCommValue] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Approval queue filters & rejection note
  const [approvalFilter, setApprovalFilter] = useState<
    'pending' | 'approved' | 'rejected'
  >('pending');
  const [rejectingProductId, setRejectingProductId] = useState<string | null>(
    null
  );
  const [rejectReasonInput, setRejectReasonInput] = useState('');

  // Seller live online presence & Admin-to-Seller Live Video Call
  const [sellerPresenceMap, setSellerPresenceMap] = useState<
    Record<string, SellerPresenceStatus>
  >({});
  const [activeVideoCallSeller, setActiveVideoCallSeller] =
    useState<AdminSellerAccount | null>(null);

  useEffect(() => {
    const unsubscribe = subscribeToSellersOnlinePresence((map) => {
      setSellerPresenceMap(map);
    });
    return () => unsubscribe();
  }, []);

  const enrichPublicSellers = useCallback(
    (publicSellers: PublicSellerSummary[]) => {
      const prevMap = new Map(
        (storeSettings.sellersSync || []).map((s) => [s.id, s])
      );
      const kycByIdMap = new Map(sellerKycApplications.map((k) => [k.id, k]));
      return publicSellers.map((ps) => {
        const prev = prevMap.get(ps.id);
        const kyc = kycByIdMap.get(ps.id) || prev;
        return {
          ...ps,
          gstNumber: ps.gstNumber || kyc?.gstNumber || prev?.gstNumber,
          bankAccountHolder:
            ps.bankAccountHolder ||
            kyc?.bankAccountHolder ||
            prev?.bankAccountHolder,
          bankAccountNumber:
            ps.bankAccountNumber ||
            kyc?.bankAccountNumber ||
            prev?.bankAccountNumber,
          bankIfsc: ps.bankIfsc || kyc?.bankIfsc || prev?.bankIfsc,
          bankName: ps.bankName || kyc?.bankName || prev?.bankName,
          sellerUpiId: ps.sellerUpiId || kyc?.sellerUpiId || prev?.sellerUpiId,
        };
      });
    },
    [sellerKycApplications, storeSettings.sellersSync]
  );

  const syncPublicSellersToFirestore = useCallback(
    (publicSellers: PublicSellerSummary[]) => {
      onUpdateStoreSettings({
        ...storeSettings,
        sellersSync: enrichPublicSellers(publicSellers),
      });
    },
    [enrichPublicSellers, onUpdateStoreSettings, storeSettings]
  );

  const [unifiedRefreshTick, setUnifiedRefreshTick] = useState(0);
  const [remoteSyncedProducts, setRemoteSyncedProducts] = useState<Product[]>([]);
  const [directPendingFirestoreDocs, setDirectPendingFirestoreDocs] = useState<Product[]>([]);
  const [confirmDeleteProdId, setConfirmDeleteProdId] = useState<string | null>(null);
  const [forceLoadAllSellerMode, setForceLoadAllSellerMode] = useState(false);
  const [forceLoadedDocs, setForceLoadedDocs] = useState<Product[]>([]);
  const [brokenThumbIds, setBrokenThumbIds] = useState<Record<string, boolean>>({});
  const [replacingPhotoId, setReplacingPhotoId] = useState<string | null>(null);
  const replacePhotoTargetRef = useRef<Product | null>(null);
  const replacePhotoInputRef = useRef<HTMLInputElement | null>(null);
  const diagAutoCheckedRef = useRef(false);
  const [firestoreDiag, setFirestoreDiag] = useState<{
    loading: boolean;
    checkedAt: number | null;
    authUid: string | null;
    collections: Record<
      'products' | 'pending_products' | 'seller_products',
      { total: number | null; pendingCount: number | null; error: string | null }
    >;
  }>({
    loading: false,
    checkedAt: null,
    authUid: null,
    collections: {
      products: { total: null, pendingCount: null, error: null },
      pending_products: { total: null, pendingCount: null, error: null },
      seller_products: { total: null, pendingCount: null, error: null },
    },
  });

  const loadRemoteSyncedProducts = useCallback(async () => {
    try {
      const resp = await fetch('/api/seller-products/sync', {
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as { ok?: boolean; products?: Product[] };
      if (data?.ok && Array.isArray(data.products)) {
        setRemoteSyncedProducts(data.products);
      }
    } catch {
      // Ignore offline/network sync read errors
    }
  }, []);

  const inspectFirestoreApprovalCollections = useCallback(
    async (forceLoad = false) => {
      const colNames = ['products', 'pending_products', 'seller_products'] as const;
      setFirestoreDiag((prev) => ({
        ...prev,
        loading: true,
        authUid: auth.currentUser?.uid ?? null,
      }));
      if (forceLoad) {
        void loadRemoteSyncedProducts();
        setUnifiedRefreshTick((t) => t + 1);
      }

      const nextCols: Record<
        'products' | 'pending_products' | 'seller_products',
        { total: number | null; pendingCount: number | null; error: string | null }
      > = {
        products: { total: null, pendingCount: null, error: null },
        pending_products: { total: null, pendingCount: null, error: null },
        seller_products: { total: null, pendingCount: null, error: null },
      };
      const collectedAll: Product[] = [];
      const collectedPending: Product[] = [];
      const seenDocIds = new Set<string>();
      const seenPendingIds = new Set<string>();

      const results = await Promise.allSettled(
        colNames.map(async (colName) => {
          const snap = await getDocs(query(collection(db, colName), limit(250)));
          return { colName, snap };
        })
      );

      results.forEach((res, idx) => {
        const colName = colNames[idx];
        if (res.status === 'fulfilled') {
          let pendingCount = 0;
          res.value.snap.forEach((docSnap) => {
            const raw = (docSnap.data() || {}) as Record<string, unknown>;
            const rawStatus = String(
              raw.sellerApprovalStatus ?? raw.approvalStatus ?? raw.status ?? ''
            )
              .trim()
              .toLowerCase();
            const isPending = rawStatus === 'pending';
            const id = String(raw.id || docSnap.id).trim();
            const normalizedDoc: Product = {
              ...(raw as unknown as Product),
              id,
              title: String(raw.title || raw.name || `Unnamed Product (${id})`),
              price: Number(raw.price || 0),
              mrp: Number(raw.mrp || raw.price || 0),
              primaryCategory: (raw.primaryCategory ||
                raw.category ||
                'General') as Product['primaryCategory'],
              sellerShopName: String(
                raw.sellerShopName || raw.shopName || `Firestore: ${colName}`
              ),
              ...(isPending ? { sellerApprovalStatus: 'pending' as const } : {}),
            };
            if (isPending) {
              pendingCount += 1;
              if (id && !seenPendingIds.has(id)) {
                seenPendingIds.add(id);
                collectedPending.push(normalizedDoc);
              }
            }
            if (forceLoad && id && !seenDocIds.has(id)) {
              seenDocIds.add(id);
              collectedAll.push(normalizedDoc);
            }
          });
          nextCols[colName] = {
            total: res.value.snap.size,
            pendingCount,
            error: null,
          };
        } else {
          const errObj = res.reason as { code?: string; message?: string } | undefined;
          const errText = errObj?.code || errObj?.message || 'read failed';
          nextCols[colName] = {
            total: null,
            pendingCount: null,
            error: String(errText).slice(0, 60),
          };
        }
      });

      setFirestoreDiag({
        loading: false,
        checkedAt: Date.now(),
        authUid: auth.currentUser?.uid ?? null,
        collections: nextCols,
      });

      // Always populate pending docs from Firestore directly (even when signed-out, no Force Load click required)
      setDirectPendingFirestoreDocs(collectedPending);

      if (forceLoad) {
        setForceLoadedDocs(collectedAll);
        setForceLoadAllSellerMode(true);
        setStatusMsg(
          `Force Load complete: ${collectedAll.length} Firestore docs loaded (sellerId/origin filters bypassed).`
        );
      }
    },
    [loadRemoteSyncedProducts]
  );

  const loadSellers = useCallback(async () => {
    setUnifiedRefreshTick((t) => t + 1);
    void loadRemoteSyncedProducts();
    void inspectFirestoreApprovalCollections(false);
    setLoading(true);
    setErrorMsg('');
    const res = await fetchAdminSellers();
    setLoading(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'दुकानदार सूची लोड नहीं हो सकी।');
      return;
    }
    setSellers(res.sellers);
    if (res.publicSellers) {
      onUpdateStoreSettings({
        ...storeSettings,
        sellersSync: enrichPublicSellers(res.publicSellers),
      });
    }
  }, [
    enrichPublicSellers,
    inspectFirestoreApprovalCollections,
    loadRemoteSyncedProducts,
    onUpdateStoreSettings,
    storeSettings,
  ]);

  const aiFlaggedSellers = useMemo(
    () =>
      (storeSettings.aiSecurityFlags || []).filter(
        (f) => f.role === 'seller' && !f.resolved
      ),
    [storeSettings.aiSecurityFlags]
  );

  const handleDismissSellerFlag = (flagId: string) => {
    const nextFlags = (storeSettings.aiSecurityFlags || []).map((f) =>
      f.id === flagId ? { ...f, resolved: true } : f
    );
    onUpdateStoreSettings({
      ...storeSettings,
      aiSecurityFlags: nextFlags,
    });
  };

  useEffect(() => {
    void loadSellers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const sellerPortalUrl = useMemo(() => getActiveRoleUrl('seller'), []);

  // Unified product catalog across in-memory state + current/legacy localStorage + shared server sync + direct Firestore pending docs
  const unifiedProducts = useMemo(() => {
    const mergedBase = [...products];
    const seenIds = new Set(products.map((p) => p.id));
    for (const dp of directPendingFirestoreDocs) {
      if (dp?.id && !seenIds.has(dp.id)) {
        mergedBase.push(dp);
        seenIds.add(dp.id);
      }
    }
    for (const rp of remoteSyncedProducts) {
      if (rp?.id && !seenIds.has(rp.id)) {
        mergedBase.push(rp);
        seenIds.add(rp.id);
      }
    }
    for (const fd of forceLoadedDocs) {
      if (fd?.id && !seenIds.has(fd.id)) {
        mergedBase.push(fd);
        seenIds.add(fd.id);
      }
    }
    return readUnifiedProductsWithPending(mergedBase);
  }, [
    products,
    directPendingFirestoreDocs,
    remoteSyncedProducts,
    forceLoadedDocs,
    unifiedRefreshTick,
  ]);

  // Seller-submitted products grouped by normalized approval status
  const sellerProducts = useMemo(
    () => unifiedProducts.filter((p) => isSellerSubmittedProduct(p)),
    [unifiedProducts]
  );

  // Include ALL pending products directly (even Firestore `products` docs with status == "pending" and no sellerId)
  const pendingProducts = useMemo(
    () => unifiedProducts.filter((p) => isPendingApprovalProduct(p)),
    [unifiedProducts]
  );

  useEffect(() => {
    onPendingCountChange?.(pendingProducts.length);
  }, [pendingProducts.length, onPendingCountChange]);

  const approvedSellerProducts = useMemo(
    () =>
      sellerProducts.filter(
        (p) => normalizeProductApprovalStatus(p) === 'approved'
      ),
    [sellerProducts]
  );
  const rejectedSellerProducts = useMemo(
    () =>
      sellerProducts.filter(
        (p) => normalizeProductApprovalStatus(p) === 'rejected'
      ),
    [sellerProducts]
  );

  const displayedApprovalProducts = forceLoadAllSellerMode
    ? unifiedProducts
    : approvalFilter === 'pending'
      ? pendingProducts
      : approvalFilter === 'approved'
        ? approvedSellerProducts
        : rejectedSellerProducts;

  useEffect(() => {
    if (subTab === 'approvals' && !diagAutoCheckedRef.current) {
      diagAutoCheckedRef.current = true;
      void inspectFirestoreApprovalCollections(false);
    }
  }, [subTab, inspectFirestoreApprovalCollections]);

  // Map all KYC apps by sellerId and mobile so GST/Bank & AI KYC details match reliably
  const kycAppById = useMemo(() => {
    const map = new Map<string, SellerKycApplication>();
    for (const app of sellerKycApplications) {
      map.set(app.id, app);
      const mob = (app.mobile || '').replace(/\D/g, '').slice(-10);
      if (mob && !map.has(`mob:${mob}`)) {
        map.set(`mob:${mob}`, app);
      }
    }
    return map;
  }, [sellerKycApplications]);

  const syncedSellerById = useMemo(() => {
    const map = new Map<string, NonNullable<StoreSettings['sellersSync']>[number]>();
    for (const s of storeSettings.sellersSync || []) {
      map.set(s.id, s);
    }
    return map;
  }, [storeSettings.sellersSync]);

  // Combine Firestore KYC applications (pending_kyc / pending_review) + server pending_kyc records
  const pendingKycQueue = useMemo(() => {
    const byId = new Map<string, SellerKycApplication>();
    for (const app of sellerKycApplications) {
      if (app.status === 'pending_kyc' || app.status === 'pending_review') {
        byId.set(app.id, app);
      }
    }
    for (const s of sellers) {
      if (s.kycStatus === 'pending_kyc' && !byId.has(s.id)) {
        byId.set(s.id, {
          id: s.id,
          ownerName: s.ownerName,
          mobile: s.mobile,
          shopName: s.shopName,
          shopAddress: s.shopAddress,
          city: s.city || 'Kasganj',
          pincode: s.pincode || '207123',
          gpsLat: typeof s.gpsLat === 'number' ? s.gpsLat : 27.8056,
          gpsLng: typeof s.gpsLng === 'number' ? s.gpsLng : 78.6458,
          liveSelfieUrl: '',
          liveShopPhotoUrl: '',
          status: 'pending_review',
          aiVerified: Boolean(s.aiVerified),
          aiConfidenceScore: s.aiConfidenceScore,
          aiDecision: s.aiDecision,
          aiSummary: s.aiSummary,
          aiFlags: s.aiFlags,
          commissionPercent: s.commissionPercent,
          submittedAt: s.kycSubmittedAt || s.createdAt || '',
          submittedTimestamp: Date.now(),
        });
      }
    }
    // Exclude anyone already approved/rejected on server
    const serverStatusById = new Map(sellers.map((s) => [s.id, s.kycStatus]));
    return Array.from(byId.values())
      .filter((app) => {
        const srv = serverStatusById.get(app.id);
        return !srv || srv === 'pending_kyc';
      })
      .sort((a, b) => (b.submittedTimestamp || 0) - (a.submittedTimestamp || 0));
  }, [sellerKycApplications, sellers]);

  // Active/Approved/Rejected registered shops (keep pending KYC in top queue)
  const registeredSellers = useMemo(
    () => sellers.filter((s) => s.kycStatus !== 'pending_kyc'),
    [sellers]
  );

  // Commission Manager draft state synced with storeSettings.commissionConfig
  const normalizedCommCfg = useMemo(
    () => getNormalizedCommissionConfig(storeSettings),
    [storeSettings]
  );
  const [globalCommDraft, setGlobalCommDraft] = useState(
    String(normalizedCommCfg.globalPercent)
  );
  const [reverseFeeDraft, setReverseFeeDraft] = useState(
    String(normalizedCommCfg.reverseShippingFee)
  );
  const [catOverrideName, setCatOverrideName] = useState('Men');
  const [catOverridePct, setCatOverridePct] = useState('');
  const [commSavedNote, setCommSavedNote] = useState('');

  useEffect(() => {
    setGlobalCommDraft(String(normalizedCommCfg.globalPercent));
    setReverseFeeDraft(String(normalizedCommCfg.reverseShippingFee));
  }, [normalizedCommCfg.globalPercent, normalizedCommCfg.reverseShippingFee]);

  const handleSaveGlobalCommission = () => {
    const g = Math.max(0, Math.min(60, Number(globalCommDraft) || 0));
    const rf = Math.max(0, Math.min(500, Math.round(Number(reverseFeeDraft) || 0)));
    onUpdateStoreSettings({
      ...storeSettings,
      commissionConfig: {
        ...normalizedCommCfg,
        globalPercent: g,
        reverseShippingFee: rf,
      },
    });
    setCommSavedNote(`✅ ग्लोबल कमीशन ${g}% व रिवर्स शिपिंग ₹${rf} सेव हुआ।`);
  };

  const handleSaveCategoryCommission = () => {
    const cat = catOverrideName.trim();
    const pct = Math.max(0, Math.min(60, Number(catOverridePct) || 0));
    if (!cat) return;
    onUpdateStoreSettings({
      ...storeSettings,
      commissionConfig: {
        ...normalizedCommCfg,
        categoryPercents: {
          ...normalizedCommCfg.categoryPercents,
          [cat]: pct,
        },
      },
    });
    setCatOverridePct('');
    setCommSavedNote(`✅ ${cat} कैटेगरी कमीशन ${pct}% सेव हुआ।`);
  };

  // Commission & Payout Ledger per Seller (Gross − Commission − Returns − Reverse Fee = Net Payable)
  const payoutLedger = useMemo(() => {
    const map = new Map<
      string,
      {
        sellerId: string;
        shopName: string;
        ownerName: string;
        mobile: string;
        commissionPercent: number;
        active: boolean;
        deliveredSales: number;
        processingSales: number;
        ownerCommission: number;
        returnDeductions: number;
        reverseShippingFees: number;
        netPayable: number;
        deliveredOrderIds: Set<string>;
        totalOrderIds: Set<string>;
        returnCount: number;
      }
    >();

    for (const s of sellers) {
      map.set(s.id, {
        sellerId: s.id,
        shopName: s.shopName,
        ownerName: s.ownerName,
        mobile: s.mobile,
        commissionPercent: resolveCommissionPercent(storeSettings, {
          sellerId: s.id,
          fallbackPercent: s.commissionPercent,
        }).percent,
        active: s.active,
        deliveredSales: 0,
        processingSales: 0,
        ownerCommission: 0,
        returnDeductions: 0,
        reverseShippingFees: 0,
        netPayable: 0,
        deliveredOrderIds: new Set<string>(),
        totalOrderIds: new Set<string>(),
        returnCount: 0,
      });
    }

    for (const order of orders) {
      if (order.status === 'Cancelled' || order.status === 'Refund Initiated') {
        continue;
      }
      const isRefundedReturn =
        order.returnRequest?.status === 'Completed' &&
        order.returnRequest.requestType === 'refund';
      const isDelivered = order.status === 'Delivered' && !isRefundedReturn;

      for (const item of order.items || []) {
        if (!item.sellerId) continue;
        let row = map.get(item.sellerId);
        if (!row) {
          row = {
            sellerId: item.sellerId,
            shopName: item.sellerShopName || 'Partner Shop',
            ownerName: '',
            mobile: '',
            commissionPercent: resolveCommissionPercent(storeSettings, {
              sellerId: item.sellerId,
              fallbackPercent:
                typeof item.sellerCommissionPercent === 'number'
                  ? item.sellerCommissionPercent
                  : 10,
            }).percent,
            active: true,
            deliveredSales: 0,
            processingSales: 0,
            ownerCommission: 0,
            returnDeductions: 0,
            reverseShippingFees: 0,
            netPayable: 0,
            deliveredOrderIds: new Set<string>(),
            totalOrderIds: new Set<string>(),
            returnCount: 0,
          };
          map.set(item.sellerId, row);
        }
        const line = calculatePerOrderSettlementLine(
          order,
          item,
          storeSettings,
          row.commissionPercent
        );
        row.totalOrderIds.add(order.orderId);
        if (order.returnRequest) {
          row.returnCount += 1;
        }
        if (line.isDelivered) {
          row.deliveredSales += line.grossSales;
          row.ownerCommission += line.commissionDeduction;
          row.netPayable += line.netPayable;
          row.deliveredOrderIds.add(order.orderId);
        } else if (line.isReturnedRefund) {
          row.returnDeductions += line.returnDeduction;
          row.reverseShippingFees += line.reverseShippingFee;
          row.netPayable = Math.max(0, row.netPayable - line.reverseShippingFee);
        } else if (!isRefundedReturn) {
          row.processingSales += line.grossSales;
        }
      }
    }

    return Array.from(map.values()).sort(
      (a, b) => b.deliveredSales - a.deliveredSales
    );
  }, [sellers, orders, storeSettings]);

  const totals = useMemo(() => {
    return payoutLedger.reduce(
      (acc, row) => ({
        deliveredSales: acc.deliveredSales + row.deliveredSales,
        ownerCommission: acc.ownerCommission + row.ownerCommission,
        returnDeductions: acc.returnDeductions + row.returnDeductions,
        reverseShippingFees: acc.reverseShippingFees + row.reverseShippingFees,
        netPayable: acc.netPayable + row.netPayable,
        processingSales: acc.processingSales + row.processingSales,
      }),
      {
        deliveredSales: 0,
        ownerCommission: 0,
        returnDeductions: 0,
        reverseShippingFees: 0,
        netPayable: 0,
        processingSales: 0,
      }
    );
  }, [payoutLedger]);

  const handleSettleSellerPayout = (
    sellerId: string,
    shopName: string,
    netPayable: number
  ) => {
    const nowLabel = new Date().toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
    onUpdateStoreSettings({
      ...storeSettings,
      sellerSettlements: {
        ...(storeSettings.sellerSettlements || {}),
        [sellerId]: {
          settledAt: nowLabel,
          settledTimestamp: Date.now(),
          settledAmount: netPayable,
          note: `Owner settled ₹${netPayable}`,
        },
      },
    });
    setStatusMsg(
      `💸 "${shopName}" का ${formatINR(netPayable)} पेआउट सेटल कर दिया गया है (${nowLabel})।`
    );
  };

  const handleResetSellerSettlement = (sellerId: string, shopName: string) => {
    const next = { ...(storeSettings.sellerSettlements || {}) };
    delete next[sellerId];
    onUpdateStoreSettings({
      ...storeSettings,
      sellerSettlements: next,
    });
    setStatusMsg(`"${shopName}" का पेआउट सेटलमेंट पेंडिंग पर रीसेट किया गया।`);
  };

  const handleGenerateRandomPin = () => {
    const pin = String(Math.floor(100000 + Math.random() * 900000));
    setNewPin(pin);
  };

  const handleAddSeller = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    const cleanMobile = newMobile.replace(/\D/g, '').slice(-10);
    const cleanPin = newPin.replace(/\D/g, '').slice(0, 6);
    if (newShopName.trim().length < 2) {
      setErrorMsg('कृपया दुकान का नाम (Shop Name) लिखें।');
      return;
    }
    if (newOwnerName.trim().length < 2) {
      setErrorMsg('कृपया दुकानदार का नाम (Owner Name) लिखें।');
      return;
    }
    if (cleanMobile.length !== 10) {
      setErrorMsg('कृपया सही 10 अंकों का मोबाइल नंबर डालें।');
      return;
    }
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setErrorMsg('कृपया 4 से 6 अंकों का Seller PIN डालें।');
      return;
    }

    setAddingSeller(true);
    const res = await addAdminSeller({
      shopName: newShopName.trim(),
      ownerName: newOwnerName.trim(),
      mobile: cleanMobile,
      shopAddress: newAddress.trim() || 'Kasganj Market, UP - 207123',
      commissionPercent: Number(newCommission) || 0,
      pin: cleanPin,
    });
    setAddingSeller(false);

    if (!res.ok) {
      setErrorMsg(res.error || 'नया दुकानदार रजिस्टर नहीं हो सका।');
      return;
    }
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setStatusMsg(
      `✅ "${newShopName.trim()}" सफलतापूर्वक जुड़ गई! अब दुकानदार ${cleanMobile} व PIN से लॉगिन कर सकते हैं।`
    );
    setNewShopName('');
    setNewOwnerName('');
    setNewMobile('');
    setNewAddress('Kasganj Market, UP - 207123');
    setNewCommission('10');
    setNewPin('');
    setShowAddForm(false);
  };

  const handleToggleBlockSeller = async (seller: AdminSellerAccount) => {
    setBusyId(seller.id);
    setErrorMsg('');
    setStatusMsg('');
    const nextActive = !seller.active;
    const res = await updateAdminSeller(seller.id, { active: nextActive });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error || 'स्टेटस अपडेट नहीं हो सका।');
      return;
    }
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setStatusMsg(
      nextActive
        ? `✅ ${seller.shopName} को Unblock कर दिया गया है।`
        : `🚫 ${seller.shopName} को Block कर दिया गया है — उनका लॉगिन तुरंत बंद हो गया है।`
    );
  };

  const handleSaveNewPin = async (seller: AdminSellerAccount) => {
    const cleanPin = editPinValue.replace(/\D/g, '').slice(0, 6);
    if (!/^\d{4,6}$/.test(cleanPin)) {
      setErrorMsg('नया PIN 4 से 6 अंकों (0-9) का होना चाहिए।');
      return;
    }
    setBusyId(seller.id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await updateAdminSeller(seller.id, { newPin: cleanPin });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error || 'PIN अपडेट नहीं हो सका।');
      return;
    }
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setEditingPinSellerId(null);
    setEditPinValue('');
    setStatusMsg(
      `🔐 ${seller.shopName} का नया PIN सेव हो गया — पुराना सेशन तुरंत लॉगआउट हो गया।`
    );
  };

  const handleSaveCommission = async (seller: AdminSellerAccount) => {
    const comm = Number(editCommValue);
    if (!Number.isFinite(comm) || comm < 0 || comm > 50) {
      setErrorMsg('कमीशन 0% से 50% के बीच होना चाहिए।');
      return;
    }
    setBusyId(seller.id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await updateAdminSeller(seller.id, { commissionPercent: comm });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(res.error || 'कमीशन अपडेट नहीं हो सका।');
      return;
    }
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setEditingCommSellerId(null);
    setEditCommValue('');
    setStatusMsg(`✅ ${seller.shopName} का कमीशन ${comm}% अपडेट हो गया।`);
  };

  const handleDeleteSeller = async (seller: AdminSellerAccount) => {
    setBusyId(seller.id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await deleteAdminSeller(seller.id);
    setBusyId(null);
    setConfirmDeleteId(null);
    if (!res.ok) {
      setErrorMsg(res.error || 'दुकानदार हटाया नहीं जा सका।');
      return;
    }
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setStatusMsg(`🗑️ "${seller.shopName}" को हटा दिया गया है।`);
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failure in restricted iframes
    }
  };

  const buildSellerWhatsAppShareUrl = (seller: AdminSellerAccount) => {
    const msg = [
      `🏪 *ZivkoShop — Seller Portal Login*`,
      `दुकान: *${seller.shopName}*`,
      `मालिक: ${seller.ownerName}`,
      ``,
      `🔗 *Seller App लिंक:* ${sellerPortalUrl}`,
      `📱 *रजिस्टर्ड मोबाइल:* ${seller.mobile}`,
      seller.activePin ? `🔐 *आपका Seller PIN:* ${seller.activePin}` : '',
      ``,
      `लिंक खोलकर अपने मोबाइल नंबर व PIN से लॉगिन करें और नए प्रोडक्ट अपलोड करें।`,
    ]
      .filter(Boolean)
      .join('\n');
    const waPhone = seller.mobile.length === 10 ? `91${seller.mobile}` : '';
    return `https://wa.me/${waPhone}?text=${encodeURIComponent(msg)}`;
  };

  const syncProductMutation = useCallback((prod: Product) => {
    void fetch('/api/seller-products/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ product: prod }),
    }).catch(() => {});
    void syncProductToCloud(prod);
  }, []);

  const handleApproveProduct = (product: Product) => {
    const approvedProduct: Product = {
      ...product,
      sellerApprovalStatus: 'approved',
      sellerShopName: PRIMARY_STORE_NAME,
      sellerRejectionReason: undefined,
      isHiddenFromStore: false,
      inStock: product.inStock !== false,
      ...({ status: 'approved' } as Partial<Product>),
    };
    const existsInState = products.some((p) => p.id === product.id);
    if (existsInState) {
      onUpdateProduct(product.id, {
        sellerApprovalStatus: 'approved',
        sellerShopName: PRIMARY_STORE_NAME,
        sellerRejectionReason: undefined,
        isHiddenFromStore: false,
        inStock: product.inStock !== false,
        ...({ status: 'approved' } as Partial<Product>),
      });
    } else {
      onAddProduct?.(approvedProduct);
    }
    setDirectPendingFirestoreDocs((prev) => prev.filter((p) => p.id !== product.id));
    setRemoteSyncedProducts((prev) => [
      approvedProduct,
      ...prev.filter((p) => p.id !== product.id),
    ]);
    syncProductMutation(approvedProduct);
    setUnifiedRefreshTick((t) => t + 1);
    setStatusMsg(
      `✅ "${product.title}" (${product.sellerShopName || PRIMARY_STORE_NAME}) अब Customer Store पर LIVE हो गया है!`
    );
  };

  const handleRejectProduct = (product: Product) => {
    const reason =
      rejectReasonInput.trim() || 'ओनर द्वारा अस्वीकृत (कृपया फोटो/कीमत जांचें)';
    const rejectedProduct: Product = {
      ...product,
      sellerApprovalStatus: 'rejected',
      sellerRejectionReason: reason,
      ...({ status: 'rejected' } as Partial<Product>),
    };
    if (products.some((p) => p.id === product.id)) {
      onUpdateProduct(product.id, {
        sellerApprovalStatus: 'rejected',
        sellerRejectionReason: reason,
        ...({ status: 'rejected' } as Partial<Product>),
      });
    }
    setDirectPendingFirestoreDocs((prev) => prev.filter((p) => p.id !== product.id));
    setRemoteSyncedProducts((prev) => [
      rejectedProduct,
      ...prev.filter((p) => p.id !== product.id),
    ]);
    syncProductMutation(rejectedProduct);
    setUnifiedRefreshTick((t) => t + 1);
    setRejectingProductId(null);
    setRejectReasonInput('');
    setStatusMsg(`❌ "${product.title}" को Reject कर दिया गया है।`);
  };

  const handleToggleHideProduct = (product: Product) => {
    const nextHidden = !product.isHiddenFromStore;
    const updatedProduct: Product = {
      ...product,
      isHiddenFromStore: nextHidden,
    };
    if (products.some((p) => p.id === product.id)) {
      onUpdateProduct(product.id, { isHiddenFromStore: nextHidden });
    } else {
      onAddProduct?.(updatedProduct);
    }
    setDirectPendingFirestoreDocs((prev) =>
      prev.map((p) => (p.id === product.id ? updatedProduct : p))
    );
    setRemoteSyncedProducts((prev) => [
      updatedProduct,
      ...prev.filter((p) => p.id !== product.id),
    ]);
    syncProductMutation(updatedProduct);
    setUnifiedRefreshTick((t) => t + 1);
    setStatusMsg(
      nextHidden
        ? `🙈 "${product.title}" को स्टोर से छुपा (Hide) दिया गया है।`
        : `👁️ "${product.title}" फिर से स्टोर पर दिखने लगा है।`
    );
  };

  const handleDeleteApprovalProduct = (product: Product) => {
    onDeleteProduct?.(product.id);
    setDirectPendingFirestoreDocs((prev) => prev.filter((p) => p.id !== product.id));
    setForceLoadedDocs((prev) => prev.filter((p) => p.id !== product.id));
    setRemoteSyncedProducts((prev) => prev.filter((p) => p.id !== product.id));
    void fetch(`/api/seller-products/sync/${encodeURIComponent(product.id)}`, {
      method: 'DELETE',
    }).catch(() => {});
    setConfirmDeleteProdId(null);
    setUnifiedRefreshTick((t) => t + 1);
    setStatusMsg(`🗑️ "${product.title}" को सफलतापूर्वक डिलीट कर दिया गया।`);
  };

  const triggerReplaceApprovalPhoto = (product: Product) => {
    replacePhotoTargetRef.current = product;
    if (replacePhotoInputRef.current) {
      replacePhotoInputRef.current.value = '';
      replacePhotoInputRef.current.click();
    }
  };

  const handleReplaceApprovalPhotoSelected = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    const target = replacePhotoTargetRef.current;
    replacePhotoTargetRef.current = null;
    if (!file || !target) return;

    setReplacingPhotoId(target.id);
    setErrorMsg('');
    try {
      const { dataUrl } = await compressBulkImageToJpeg1200(file);
      const nextImages = [
        dataUrl,
        ...(Array.isArray(target.images)
          ? target.images.slice(1).filter((u) => typeof u === 'string' && !/^blob:/i.test(u))
          : []),
      ];
      const nextColors = Array.isArray(target.colors) && target.colors.length > 0
        ? target.colors.map((c, idx) =>
            idx === 0
              ? {
                  ...c,
                  image: dataUrl,
                  photos: [
                    {
                      id: c.photos?.[0]?.id || `photo-${Date.now()}`,
                      url: dataUrl,
                      label: c.photos?.[0]?.label || 'Front',
                    },
                    ...(c.photos || []).slice(1),
                  ],
                }
              : c
          )
        : target.colors;
      const updates: Partial<Product> & Record<string, unknown> = {
        image: dataUrl,
        images: nextImages,
        photos: nextImages,
        photoUrl: dataUrl,
        imageUrl: dataUrl,
        colors: nextColors,
      };
      const updatedProduct: Product = {
        ...target,
        ...(updates as Partial<Product>),
      };
      if (products.some((p) => p.id === target.id)) {
        onUpdateProduct(target.id, updates as Partial<Product>);
      } else {
        onAddProduct?.(updatedProduct);
      }
      setDirectPendingFirestoreDocs((prev) =>
        prev.map((p) => (p.id === target.id ? updatedProduct : p))
      );
      setForceLoadedDocs((prev) =>
        prev.map((p) => (p.id === target.id ? updatedProduct : p))
      );
      setRemoteSyncedProducts((prev) => [
        updatedProduct,
        ...prev.filter((p) => p.id !== target.id),
      ]);
      setBrokenThumbIds((prev) => {
        if (!prev[target.id]) return prev;
        const next = { ...prev };
        delete next[target.id];
        return next;
      });
      syncProductMutation(updatedProduct);
      setUnifiedRefreshTick((t) => t + 1);
      setStatusMsg(`Photo updated for "${target.title}".`);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Photo replace failed: ${err.message}`
          : 'Could not process the selected photo.'
      );
    } finally {
      setReplacingPhotoId(null);
    }
  };

  const handleApproveSellerKyc = async (app: SellerKycApplication) => {
    const draftComm = Number(kycCommissionDrafts[app.id] ?? app.commissionPercent ?? 10);
    const finalCommission =
      Number.isFinite(draftComm) && draftComm >= 0 && draftComm <= 50
        ? draftComm
        : 10;

    setBusyId(app.id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await approveAdminSellerKyc(app.id, finalCommission);
    if (!res.ok) {
      setBusyId(null);
      setErrorMsg(res.error || 'KYC अप्रूव नहीं हो सका। कृपया दोबारा प्रयास करें।');
      return;
    }

    await updateSellerKycStatusInCloud(app.id, 'approved', {
      commissionPercent: finalCommission,
    });
    onUpdateLocalSellerKycStatus?.(app.id, 'approved', {
      commissionPercent: finalCommission,
    });
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setBusyId(null);
    setStatusMsg(
      `✅ "${app.shopName}" (${app.ownerName}) का KYC अप्रूव और दुकान चालू (Active) हो गई! अब वे अपने मोबाइल (${app.mobile}) व PIN से लॉगिन कर सकते हैं।`
    );
  };

  const handleRejectSellerKyc = async (app: SellerKycApplication) => {
    const cleanReason =
      kycRejectReason.trim() ||
      'लाइव सेल्फ़ी या दुकान की फ़ोटो स्पष्ट नहीं है — कृपया सही विवरण के साथ पुनः आवेदन करें।';

    setBusyId(app.id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await rejectAdminSellerKyc(app.id, cleanReason);
    if (!res.ok) {
      setBusyId(null);
      setErrorMsg(res.error || 'KYC रिजेक्ट नहीं हो सका। कृपया दोबारा प्रयास करें।');
      return;
    }

    await updateSellerKycStatusInCloud(app.id, 'rejected_kyc', {
      rejectionReason: cleanReason,
    });
    onUpdateLocalSellerKycStatus?.(app.id, 'rejected_kyc', {
      rejectionReason: cleanReason,
    });
    setSellers(res.sellers);
    syncPublicSellersToFirestore(res.publicSellers);
    setRejectingKycId(null);
    setKycRejectReason('');
    setBusyId(null);
    setStatusMsg(
      `❌ "${app.shopName}" का KYC आवेदन अस्वीकृत (Rejected) कर दिया गया। कारण: ${cleanReason}`
    );
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#0F766E] to-[#115E59] text-white p-4 sm:p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-teal-100">
              <Store className="w-4 h-4" />
              <span>Multi-Vendor Master Control</span>
            </div>
            <h3 className="font-display font-extrabold text-lg sm:text-xl">
              🏪 दुकानदार अलग PIN व सिंगल-पर्सन ब्लॉक नियंत्रण (Single-Seller PIN &amp; Block Control)
            </h3>
            <p className="text-xs text-teal-100 max-w-2xl">
              हर दुकानदार का अपना अलग Seller PIN है। किसी एक दुकानदार को Block करने पर केवल उसी की दुकान व प्रोडक्ट्स बंद होंगे — बाकी सभी दुकानें बिना रुकावट चलेंगी।
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSellers()}
              className="min-h-[40px] px-3 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>रिफ्रेश</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSubTab('shops');
                setShowAddForm((prev) => !prev);
              }}
              className="min-h-[40px] px-3.5 rounded-xl bg-[#FFE500] hover:bg-yellow-300 text-slate-900 text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>+ नया दुकानदार जोड़ें</span>
            </button>
          </div>
        </div>

        {/* Sub-Tabs */}
        <div className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setSubTab('shops')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              subTab === 'shops'
                ? 'bg-white text-teal-900 shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <Store className="w-4 h-4" />
            <span>दुकानदार व PIN ({registeredSellers.length})</span>
            {pendingKycQueue.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#FFE500] text-slate-900 text-[11px] font-black">
                {pendingKycQueue.length} KYC
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('approvals')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              subTab === 'approvals'
                ? 'bg-white text-teal-900 shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>⏳ प्रोडक्ट मंज़ूरी (Pending Approvals)</span>
            {pendingProducts.length > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-[#FFE500] text-slate-900 text-[11px] font-black">
                {pendingProducts.length}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setSubTab('payouts')}
            className={`min-h-[40px] px-3.5 rounded-xl text-xs sm:text-sm font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              subTab === 'payouts'
                ? 'bg-white text-teal-900 shadow-sm'
                : 'bg-white/15 text-white hover:bg-white/25'
            }`}
          >
            <IndianRupee className="w-4 h-4" />
            <span>💰 कमीशन व पेआउट खाता</span>
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <span>⚠️ {errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="text-red-600 font-black px-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs sm:text-sm font-bold flex items-center justify-between gap-2">
          <span>{statusMsg}</span>
          <button
            type="button"
            onClick={() => setStatusMsg('')}
            className="text-emerald-700 font-black px-2 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* HIGHLIGHTED PENDING SELLER LIVE CAMERA KYC VERIFICATION QUEUE */}
      <div
        className={`rounded-2xl border-2 p-4 space-y-3.5 ${
          pendingKycQueue.length > 0
            ? 'bg-amber-50/90 border-amber-400 shadow-sm'
            : 'bg-emerald-50/60 border-emerald-200'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                pendingKycQueue.length > 0
                  ? 'bg-amber-500 text-white'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h4 className="font-display font-extrabold text-sm sm:text-base text-slate-900 flex flex-wrap items-center gap-2">
                <span>🆕 नए दुकानदार की KYC जाँच (Pending Seller Verification)</span>
                {pendingKycQueue.length > 0 && (
                  <span className="px-2.5 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-black">
                    {pendingKycQueue.length} लंबित (Pending)
                  </span>
                )}
              </h4>
              <p className="text-[11px] font-semibold text-slate-600">
                नए दुकानदार की लाइव सेल्फ़ी, दुकान की लाइव फ़ोटो और GPS लोकेशन जाँचकर
                अप्रूव या रिजेक्ट करें। मंज़ूरी के बिना दुकानदार लॉगिन नहीं कर सकते।
              </p>
            </div>
          </div>
        </div>

        {pendingKycQueue.length === 0 ? (
          <div className="rounded-xl bg-white/80 border border-emerald-200 px-3.5 py-2.5 text-xs font-bold text-emerald-900 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              अभी कोई नया दुकानदार KYC आवेदन लंबित नहीं है। नया आवेदन आते ही यहाँ
              तुरंत दिखेगा।
            </span>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
            {pendingKycQueue.map((app) => {
              const isBusy = busyId === app.id;
              const mapsUrl = `https://www.google.com/maps?q=${app.gpsLat},${app.gpsLng}`;
              const commDraft =
                kycCommissionDrafts[app.id] ??
                String(
                  typeof app.commissionPercent === 'number'
                    ? app.commissionPercent
                    : 10
                );

              return (
                <div
                  key={app.id}
                  className="rounded-2xl bg-white border-2 border-amber-300 p-4 space-y-3 shadow-xs"
                >
                  {/* Header info */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h5 className="font-display font-extrabold text-base text-slate-900">
                          🏪 {app.shopName}
                        </h5>
                        {app.shopCategory && (
                          <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 border border-teal-300 text-[10px] font-black">
                            🏷️ {app.shopCategory}
                          </span>
                        )}
                        <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 text-[10px] font-black">
                          ⏳ स्मार्ट जांच पेंडिंग
                        </span>
                        {typeof app.aiConfidenceScore === 'number' && (
                          <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-200 text-[10px] font-black inline-flex items-center gap-1">
                            <Bot className="w-3 h-3" />
                            <span>स्मार्ट स्कोर: {app.aiConfidenceScore}%</span>
                          </span>
                        )}
                      </div>
                      {(app.aiSummary ||
                        (Array.isArray(app.aiFlags) && app.aiFlags.length > 0)) && (
                        <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-950 space-y-0.5">
                          {app.aiSummary && <p>🤖 {app.aiSummary}</p>}
                          {Array.isArray(app.aiFlags) &&
                            app.aiFlags.map((flag, i) => (
                              <p key={i} className="text-red-800">
                                ⚠️ {flag}
                              </p>
                            ))}
                        </div>
                      )}
                      <p className="text-xs font-bold text-slate-700 mt-0.5">
                        मालिक: <span className="text-slate-950">{app.ownerName}</span>
                      </p>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-xs">
                        <a
                          href={`tel:+91${app.mobile}`}
                          className="inline-flex items-center gap-1 font-mono font-extrabold text-teal-800 hover:underline"
                        >
                          <Phone className="w-3.5 h-3.5 text-teal-600" />
                          <span>+91 {app.mobile}</span>
                        </a>
                        {app.submittedAt && (
                          <span className="text-[11px] font-semibold text-slate-500">
                            🕒 {app.submittedAt}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Live Selfie & Live Shop Photo */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                      {app.liveSelfieUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              url: app.liveSelfieUrl,
                              title: `📸 लाइव सेल्फ़ी — ${app.ownerName} (${app.shopName})`,
                            })
                          }
                          className="relative w-full h-36 block group cursor-pointer"
                        >
                          <img
                            src={app.liveSelfieUrl}
                            alt={`Live Selfie - ${app.ownerName}`}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-1">
                            <ZoomIn className="w-3 h-3" />
                            <span>बड़ा देखें</span>
                          </span>
                        </button>
                      ) : (
                        <div className="h-36 flex items-center justify-center text-[11px] font-bold text-slate-400 p-2 text-center">
                          सेल्फ़ी लोड हो रही है...
                        </div>
                      )}
                      <p className="text-[11px] font-extrabold text-center text-slate-700 py-1.5 bg-slate-100">
                        📸 लाइव सेल्फ़ी (Selfie)
                      </p>
                    </div>

                    <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50">
                      {app.liveShopPhotoUrl ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              url: app.liveShopPhotoUrl,
                              title: `🏪 दुकान की लाइव फ़ोटो — ${app.shopName}`,
                            })
                          }
                          className="relative w-full h-36 block group cursor-pointer"
                        >
                          <img
                            src={app.liveShopPhotoUrl}
                            alt={`Live Shop - ${app.shopName}`}
                            className="w-full h-full object-cover"
                            loading="lazy"
                            decoding="async"
                          />
                          <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-slate-900/75 text-white text-[10px] font-bold inline-flex items-center gap-1">
                            <ZoomIn className="w-3 h-3" />
                            <span>बड़ा देखें</span>
                          </span>
                        </button>
                      ) : (
                        <div className="h-36 flex items-center justify-center text-[11px] font-bold text-slate-400 p-2 text-center">
                          दुकान फ़ोटो लोड हो रही है...
                        </div>
                      )}
                      <p className="text-[11px] font-extrabold text-center text-slate-700 py-1.5 bg-slate-100">
                        🏪 दुकान की लाइव फ़ोटो
                      </p>
                    </div>
                  </div>

                  {/* Full Address, PIN Code & Google Maps Link */}
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                    <p className="font-semibold text-slate-800 flex items-start gap-1.5">
                      <MapPin className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>
                        {app.shopAddress}, <strong>{app.city}</strong> — PIN:{' '}
                        <strong className="font-mono">{app.pincode}</strong>
                      </span>
                    </p>
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[38px] px-3 rounded-lg bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 text-xs font-extrabold inline-flex items-center justify-center gap-1.5"
                    >
                      <MapPin className="w-3.5 h-3.5 text-blue-700" />
                      <span>📍 मैप पर दुकान देखें (View on Google Maps)</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                    {(app.gstNumber ||
                      app.bankAccountNumber ||
                      app.bankIfsc ||
                      app.sellerUpiId) && (
                      <div className="p-2 rounded-lg bg-teal-50/80 border border-teal-200 text-[11px] text-teal-950 space-y-0.5">
                        <p className="font-extrabold">
                          🏦 GST व बैंक विवरण:
                        </p>
                        {app.gstNumber && (
                          <p className="font-mono">
                            GSTIN: <strong>{app.gstNumber}</strong>
                          </p>
                        )}
                        {(app.bankAccountNumber || app.bankIfsc) && (
                          <p>
                            {app.bankName ? `${app.bankName} · ` : ''}
                            A/C:{' '}
                            <strong className="font-mono">
                              {app.bankAccountNumber
                                ? `••••${app.bankAccountNumber.slice(-4)}`
                                : '—'}
                            </strong>
                            {app.bankIfsc ? ` · IFSC: ${app.bankIfsc}` : ''}
                            {app.bankAccountHolder
                              ? ` (${app.bankAccountHolder})`
                              : ''}
                          </p>
                        )}
                        {app.sellerUpiId && (
                          <p>
                            UPI ID: <strong className="font-mono">{app.sellerUpiId}</strong>
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Commission selector before approval */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-teal-50 border border-teal-200">
                    <label className="text-xs font-extrabold text-teal-950">
                      ओनर कमीशन % (Approve करते समय):
                    </label>
                    <div className="flex items-center gap-1">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={commDraft}
                        onChange={(e) =>
                          setKycCommissionDrafts((prev) => ({
                            ...prev,
                            [app.id]: e.target.value,
                          }))
                        }
                        className="w-20 h-9 px-2.5 rounded-lg bg-white border border-teal-300 text-sm font-extrabold text-slate-900 text-center"
                      />
                      <span className="text-xs font-extrabold text-teal-900">%</span>
                    </div>
                  </div>

                  {/* Reject Reason Box (when Reject KYC clicked) */}
                  {rejectingKycId === app.id && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-2">
                      <p className="text-xs font-extrabold text-red-900">
                        ❌ KYC रिजेक्ट करने का कारण (Hindi/English):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {[
                          'लाइव सेल्फ़ी स्पष्ट नहीं है',
                          'दुकान के बोर्ड की फ़ोटो स्पष्ट नहीं है',
                          'पता या GPS लोकेशन सेवा क्षेत्र से बाहर है',
                        ].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setKycRejectReason(preset)}
                            className="px-2 py-1 rounded-lg bg-white border border-red-200 hover:bg-red-100 text-[11px] font-bold text-red-900 cursor-pointer"
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                      <input
                        type="text"
                        value={kycRejectReason}
                        onChange={(e) => setKycRejectReason(e.target.value)}
                        placeholder="अस्वीकृति का कारण लिखें..."
                        className="w-full h-10 px-3 rounded-lg bg-white border border-red-300 text-xs font-semibold text-slate-900"
                      />
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRejectSellerKyc(app)}
                          className="flex-1 min-h-[38px] px-3 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer"
                        >
                          {isBusy ? 'प्रक्रिया जारी...' : '❌ कन्फर्म Reject KYC'}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setRejectingKycId(null);
                            setKycRejectReason('');
                          }}
                          className="min-h-[38px] px-3 rounded-lg bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                        >
                          रद्द करें
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Primary 1-Tap Approve / Block Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleApproveSellerKyc(app)}
                      className="flex-1 min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer"
                    >
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="w-4 h-4" />
                      )}
                      <span>✅ Approve &amp; Activate Shop</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => {
                        setRejectingKycId(
                          rejectingKycId === app.id ? null : app.id
                        );
                        setKycRejectReason('');
                      }}
                      className="min-h-[44px] px-4 rounded-xl bg-red-100 hover:bg-red-200 text-red-900 text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-4 h-4" />
                      <span>🚫 Block / Reject</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Full-screen Photo Lightbox Preview */}
      {previewPhoto && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewPhoto(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-slate-900 text-white overflow-hidden shadow-2xl border border-slate-700"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 bg-slate-800 flex items-center justify-between gap-2">
              <p className="text-xs sm:text-sm font-extrabold truncate">
                {previewPhoto.title}
              </p>
              <button
                type="button"
                onClick={() => setPreviewPhoto(null)}
                className="w-8 h-8 rounded-lg bg-slate-700 hover:bg-slate-600 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={previewPhoto.url}
              alt={previewPhoto.title}
              className="w-full max-h-[75vh] object-contain bg-black"
              loading="lazy"
              decoding="async"
            />
          </div>
        </div>
      )}

      {/* SUB-TAB 1: SHOPS & PIN CONTROL */}
      {subTab === 'shops' && (
        <div className="space-y-4">
          {/* AI-Flagged Sellers Alert Banner (Alert-Only — Owner decides Single-Seller Block/Unblock) */}
          {aiFlaggedSellers.length > 0 && (
            <div className="p-3.5 rounded-2xl bg-amber-50 border-2 border-amber-300 space-y-2">
              <p className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  🛡️ ऑटो-सुरक्षा अलर्ट: {aiFlaggedSellers.length} संदिग्ध दुकानदार चेतावनी (अपने आप ब्लॉक नहीं किया गया)
                </span>
              </p>
              <div className="space-y-2">
                {aiFlaggedSellers.slice(0, 5).map((flag) => {
                  const matchedSeller = sellers.find(
                    (s) =>
                      s.id === flag.userId ||
                      s.mobile === flag.mobile.replace(/\D/g, '').slice(-10)
                  );
                  return (
                    <div
                      key={flag.id}
                      className="p-2.5 rounded-xl bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-extrabold text-slate-900">
                          🏪 {flag.name}{' '}
                          <span className="font-mono text-slate-600">
                            ({flag.mobile})
                          </span>
                        </p>
                        <p className="text-[11px] font-bold text-red-800">
                          ⚠️ {flag.reason}
                        </p>
                        <p className="text-[10px] text-slate-500">
                          🕒 {flag.timestampLabel}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {matchedSeller && (
                          <button
                            type="button"
                            disabled={busyId === matchedSeller.id}
                            onClick={() =>
                              void handleToggleBlockSeller(matchedSeller)
                            }
                            className={`h-8 px-2.5 rounded-lg text-[11px] font-extrabold cursor-pointer ${
                              matchedSeller.active
                                ? 'bg-red-600 hover:bg-red-700 text-white'
                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                            }`}
                          >
                            {matchedSeller.active
                              ? '🚫 Block Only This Seller'
                              : '✅ Unblock (चालू करें)'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleDismissSellerFlag(flag.id)}
                          className="h-8 px-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer"
                        >
                          ✓ Dismiss
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Quick Seller Portal Link Strip */}
          <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-teal-950">
                🔗 दुकानदार पोर्टल लिंक (Seller App Link — PWA "ZivkoShop Seller")
              </p>
              <p className="text-[11px] font-mono text-teal-800 truncate">
                {sellerPortalUrl}
              </p>
            </div>
            <button
              type="button"
              onClick={() => handleCopyText('seller-url', sellerPortalUrl)}
              className="min-h-[38px] px-3 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
            >
              {copiedId === 'seller-url' ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  <span>कॉपी हो गया!</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>लिंक कॉपी करें</span>
                </>
              )}
            </button>
          </div>

          {/* Add New Seller Form */}
          {showAddForm && (
            <form
              onSubmit={handleAddSeller}
              className="p-4 rounded-2xl bg-slate-50 border-2 border-teal-300 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h4 className="font-display font-extrabold text-sm sm:text-base text-slate-900">
                  ➕ नया दुकानदार रजिस्टर करें (Register New Shop)
                </h4>
                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer"
                >
                  बंद करें ✕
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    दुकान का नाम (Shop Name) *
                  </label>
                  <input
                    type="text"
                    required
                    value={newShopName}
                    onChange={(e) => setNewShopName(e.target.value)}
                    placeholder="उदा. Sharma Garments Kasganj"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    दुकानदार का नाम (Owner Name) *
                  </label>
                  <input
                    type="text"
                    required
                    value={newOwnerName}
                    onChange={(e) => setNewOwnerName(e.target.value)}
                    placeholder="उदा. Rajesh Sharma"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    मोबाइल नंबर (10 Digits — Login ID) *
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={10}
                    value={newMobile}
                    onChange={(e) =>
                      setNewMobile(e.target.value.replace(/\D/g, '').slice(0, 10))
                    }
                    placeholder="9876543210"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    दुकान का पता / बाज़ार (Kasganj Market / Pickup Address) *
                  </label>
                  <input
                    type="text"
                    required
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Main Market, Soron Gate, Kasganj - 207123"
                    className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    ओनर कमीशन % (Commission %)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={50}
                    step={0.5}
                    value={newCommission}
                    onChange={(e) => setNewCommission(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                  />
                </div>
                <div className="sm:col-span-2 lg:col-span-3">
                  <label className="block text-[11px] font-extrabold text-slate-700 mb-1">
                    यूनिक Seller PIN (4 से 6 अंक) *
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="tel"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={newPin}
                      onChange={(e) =>
                        setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                      }
                      placeholder="उदा. 445566"
                      className="flex-1 min-w-[160px] h-11 px-3 rounded-xl bg-white border border-slate-300 text-base font-mono font-black tracking-widest text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-500"
                    />
                    <button
                      type="button"
                      onClick={handleGenerateRandomPin}
                      className="min-h-[44px] px-3.5 rounded-xl bg-slate-200 hover:bg-slate-300 text-slate-800 text-xs font-extrabold cursor-pointer"
                    >
                      🎲 ऑटो PIN बनाएं
                    </button>
                    <button
                      type="submit"
                      disabled={addingSeller}
                      className="min-h-[44px] px-5 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs sm:text-sm font-extrabold inline-flex items-center gap-2 cursor-pointer"
                    >
                      {addingSeller ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="w-4 h-4" />
                      )}
                      <span>दुकान रजिस्टर करें</span>
                    </button>
                  </div>
                </div>
              </div>
            </form>
          )}

          {/* Sellers List */}
          {loading ? (
            <div className="py-10 text-center text-slate-500 text-sm font-bold flex items-center justify-center gap-2">
              <Loader2 className="w-5 h-5 animate-spin text-teal-600" />
              <span>दुकानदार सूची लोड हो रही है...</span>
            </div>
          ) : registeredSellers.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2">
              <Store className="w-10 h-10 text-teal-600 mx-auto" />
              <p className="font-display font-extrabold text-base text-slate-900">
                अभी कोई सक्रिय दुकानदार रजिस्टर नहीं है
              </p>
              <p className="text-xs text-slate-600 max-w-md mx-auto">
                ऊपर &quot;+ नया दुकानदार जोड़ें&quot; बटन दबाकर दुकान जोड़ें या ऊपर लंबित KYC
                आवेदन को Approve करें।
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
              {registeredSellers.map((seller) => {
                const pinShown = Boolean(visiblePins[seller.id]);
                const isBusy = busyId === seller.id;
                const sellerMobKey = (seller.mobile || '')
                  .replace(/\D/g, '')
                  .slice(-10);
                const kycDoc =
                  kycAppById.get(seller.id) ||
                  (sellerMobKey ? kycAppById.get(`mob:${sellerMobKey}`) : undefined);
                const syncedDoc = syncedSellerById.get(seller.id);
                const sellerGst = kycDoc?.gstNumber || syncedDoc?.gstNumber;
                const sellerBankNum =
                  kycDoc?.bankAccountNumber || syncedDoc?.bankAccountNumber;
                const sellerIfsc = kycDoc?.bankIfsc || syncedDoc?.bankIfsc;
                const sellerUpi = kycDoc?.sellerUpiId || syncedDoc?.sellerUpiId;
                const sellerBankName = kycDoc?.bankName || syncedDoc?.bankName;
                const resolvedAiScore =
                  typeof seller.aiConfidenceScore === 'number'
                    ? seller.aiConfidenceScore
                    : kycDoc?.aiConfidenceScore;
                const isAiVerified = Boolean(
                  seller.aiVerified || kycDoc?.aiVerified
                );
                const shopProductCount = sellerProducts.filter((p) =>
                  productBelongsToSeller(p, seller)
                ).length;
                const shopPendingCount = pendingProducts.filter((p) =>
                  productBelongsToSeller(p, seller)
                ).length;
                const sellerOnline = Boolean(
                  sellerPresenceMap[seller.id]?.online
                );
                const uploadedShopPhoto =
                  storeSettings.sellerShopPhotos?.[seller.id];

                return (
                  <div
                    key={seller.id}
                    className={`rounded-2xl border-2 p-4 space-y-3 transition-colors ${
                      seller.active
                        ? 'bg-white border-slate-200'
                        : 'bg-red-50/50 border-red-300'
                    }`}
                  >
                    {/* Top Row */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="font-display font-extrabold text-base text-slate-900 truncate">
                            🏪 {seller.shopName}
                          </h4>
                          {(seller.shopCategory || kycDoc?.shopCategory) && (
                            <span className="px-2 py-0.5 rounded-full bg-teal-100 text-teal-900 border border-teal-200 text-[10px] font-black">
                              🏷️ {seller.shopCategory || kycDoc?.shopCategory}
                            </span>
                          )}
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                              seller.active
                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                                : 'bg-red-600 text-white'
                            }`}
                          >
                            {seller.active ? '● Active' : '🚫 Blocked'}
                          </span>
                          {seller.active && (
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                                sellerOnline
                                  ? 'bg-green-50 text-green-800 border-green-300'
                                  : 'bg-slate-100 text-slate-600 border-slate-200'
                              }`}
                            >
                              {sellerOnline ? '🟢 ऐप ऑनलाइन' : '⚪ ऑफ़लाइन'}
                            </span>
                          )}
                          {(isAiVerified || typeof resolvedAiScore === 'number') && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-200 text-[10px] font-black inline-flex items-center gap-1">
                              <Bot className="w-3 h-3" />
                              <span>
                                {isAiVerified ? 'स्मार्ट सत्यापित' : 'स्मार्ट स्कोर'}
                                {typeof resolvedAiScore === 'number'
                                  ? ` (${resolvedAiScore}%)`
                                  : ''}
                              </span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-slate-600 mt-0.5">
                          मालिक: <strong className="text-slate-900">{seller.ownerName}</strong>
                        </p>
                        <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-600">
                          <span className="inline-flex items-center gap-1 font-mono font-bold text-slate-800">
                            <Phone className="w-3.5 h-3.5 text-teal-600" />
                            {seller.mobile}
                          </span>
                          <span className="inline-flex items-center gap-1 font-bold text-teal-800 bg-teal-50 px-2 py-0.5 rounded-md border border-teal-200">
                            <Percent className="w-3 h-3" />
                            कमीशन: {seller.commissionPercent}%
                          </span>
                          <span className="inline-flex items-center gap-1 font-bold text-slate-700">
                            <Package className="w-3.5 h-3.5 text-slate-500" />
                            {shopProductCount} प्रोडक्ट
                            {shopPendingCount > 0 && (
                              <span className="text-amber-700">
                                ({shopPendingCount} पेंडिंग)
                              </span>
                            )}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1 inline-flex items-start gap-1">
                          <MapPin className="w-3.5 h-3.5 text-rose-500 shrink-0 mt-0.5" />
                          <span>
                            {seller.shopAddress}
                            {seller.city ? `, ${seller.city}` : ''}
                            {seller.pincode ? ` - ${seller.pincode}` : ''}
                          </span>
                        </p>
                        {(sellerGst || sellerBankNum || sellerUpi) && (
                          <div className="mt-1.5 px-2.5 py-1.5 rounded-lg bg-teal-50/70 border border-teal-200 text-[10px] text-teal-950 flex flex-wrap gap-x-3 gap-y-0.5">
                            {sellerGst && (
                              <span>
                                <strong>GSTIN:</strong>{' '}
                                <span className="font-mono">{sellerGst}</span>
                              </span>
                            )}
                            {sellerBankNum && (
                              <span>
                                <strong>Bank:</strong>{' '}
                                {sellerBankName ? `${sellerBankName} ` : ''}
                                ••••{sellerBankNum.slice(-4)}
                                {sellerIfsc ? ` (${sellerIfsc})` : ''}
                              </span>
                            )}
                            {sellerUpi && (
                              <span>
                                <strong>UPI:</strong>{' '}
                                <span className="font-mono">{sellerUpi}</span>
                              </span>
                            )}
                          </div>
                        )}
                        {typeof seller.gpsLat === 'number' &&
                          typeof seller.gpsLng === 'number' && (
                            <div className="mt-1.5">
                              <a
                                href={`https://www.google.com/maps?q=${seller.gpsLat},${seller.gpsLng}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] font-extrabold text-blue-700 hover:underline"
                              >
                                <MapPin className="w-3 h-3" />
                                <span>📍 मैप पर दुकान देखें (Google Maps GPS)</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            </div>
                          )}
                        {(kycDoc?.liveSelfieUrl ||
                          kycDoc?.liveShopPhotoUrl ||
                          uploadedShopPhoto) && (
                          <div className="mt-2 grid grid-cols-3 gap-2 max-w-md">
                            {kycDoc?.liveSelfieUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPhoto({
                                    url: kycDoc.liveSelfieUrl,
                                    title: `📸 लाइव सेल्फ़ी — ${seller.ownerName} (${seller.shopName})`,
                                  })
                                }
                                className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50 text-left cursor-pointer group"
                              >
                                <img
                                  src={kycDoc.liveSelfieUrl}
                                  alt={`Selfie - ${seller.ownerName}`}
                                  className="w-full h-16 object-cover"
                                  loading="lazy"
                                  decoding="async"
                                />
                                <span className="block text-[10px] font-extrabold text-teal-900 text-center py-0.5 bg-slate-100 group-hover:bg-teal-50">
                                  📸 लाइव सेल्फ़ी
                                </span>
                              </button>
                            )}
                            {kycDoc?.liveShopPhotoUrl && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPhoto({
                                    url: kycDoc.liveShopPhotoUrl,
                                    title: `🏪 दुकान की लाइव फ़ोटो — ${seller.shopName}`,
                                  })
                                }
                                className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50 text-left cursor-pointer group"
                              >
                                <img
                                  src={kycDoc.liveShopPhotoUrl}
                                  alt={`Shop - ${seller.shopName}`}
                                  className="w-full h-16 object-cover"
                                  loading="lazy"
                                  decoding="async"
                                />
                                <span className="block text-[10px] font-extrabold text-teal-900 text-center py-0.5 bg-slate-100 group-hover:bg-teal-50">
                                  🏪 दुकान फ़ोटो
                                </span>
                              </button>
                            )}
                            {uploadedShopPhoto && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPreviewPhoto({
                                    url: uploadedShopPhoto,
                                    title: `🖼️ दुकान बैनर / फ़ोटो — ${seller.shopName}`,
                                  })
                                }
                                className="rounded-lg overflow-hidden border border-slate-200 bg-slate-50 text-left cursor-pointer group"
                              >
                                <img
                                  src={uploadedShopPhoto}
                                  alt={`Banner - ${seller.shopName}`}
                                  className="w-full h-16 object-cover"
                                  loading="lazy"
                                  decoding="async"
                                />
                                <span className="block text-[10px] font-extrabold text-teal-900 text-center py-0.5 bg-slate-100 group-hover:bg-teal-50">
                                  🖼️ दुकान बैनर
                                </span>
                              </button>
                            )}
                          </div>
                        )}
                        {seller.kycStatus === 'rejected_kyc' && (
                          <p className="mt-1 text-[11px] font-bold text-red-700 bg-red-100/80 px-2 py-1 rounded-lg">
                            ❌ KYC अस्वीकृत: {seller.kycRejectionReason || 'ओनर द्वारा रिजेक्ट'}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* PIN Vault Strip */}
                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <KeyRound className="w-4 h-4 text-teal-700 shrink-0" />
                        <span className="text-xs font-bold text-slate-600">
                          Seller PIN:
                        </span>
                        <span className="font-mono font-black text-sm tracking-widest text-slate-900 bg-white px-2.5 py-0.5 rounded-lg border border-slate-200">
                          {pinShown
                            ? seller.activePin || '••••••'
                            : '•'.repeat(seller.pinLength || 6)}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setVisiblePins((prev) => ({
                              ...prev,
                              [seller.id]: !prev[seller.id],
                            }))
                          }
                          className="h-8 px-2.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                        >
                          {pinShown ? (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>छुपाएं</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>देखें</span>
                            </>
                          )}
                        </button>
                        {seller.activePin && (
                          <button
                            type="button"
                            onClick={() =>
                              handleCopyText(`pin-${seller.id}`, seller.activePin || '')
                            }
                            className="h-8 px-2.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                          >
                            {copiedId === `pin-${seller.id}` ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            <span>कॉपी</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Inline Change PIN editor */}
                    {editingPinSellerId === seller.id && (
                      <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center gap-2">
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={6}
                          value={editPinValue}
                          onChange={(e) =>
                            setEditPinValue(
                              e.target.value.replace(/\D/g, '').slice(0, 6)
                            )
                          }
                          placeholder="नया 4-6 अंकों का PIN"
                          className="flex-1 min-w-[140px] h-9 px-3 rounded-lg bg-white border border-amber-400 font-mono font-bold text-sm"
                        />
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveNewPin(seller)}
                          className="h-9 px-3 rounded-lg bg-teal-700 text-white text-xs font-extrabold cursor-pointer"
                        >
                          सेव करें
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPinSellerId(null);
                            setEditPinValue('');
                          }}
                          className="h-9 px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                        >
                          रद्द
                        </button>
                      </div>
                    )}

                    {/* Inline Commission editor */}
                    {editingCommSellerId === seller.id && (
                      <div className="p-2.5 rounded-xl bg-teal-50 border border-teal-300 flex flex-wrap items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={50}
                          step={0.5}
                          value={editCommValue}
                          onChange={(e) => setEditCommValue(e.target.value)}
                          placeholder="नया कमीशन %"
                          className="w-28 h-9 px-3 rounded-lg bg-white border border-teal-400 font-bold text-sm"
                        />
                        <span className="text-xs font-bold text-teal-900">%</span>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleSaveCommission(seller)}
                          className="h-9 px-3 rounded-lg bg-teal-700 text-white text-xs font-extrabold cursor-pointer"
                        >
                          अपडेट करें
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingCommSellerId(null);
                            setEditCommValue('');
                          }}
                          className="h-9 px-2.5 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                        >
                          रद्द
                        </button>
                      </div>
                    )}

                    {/* Action Buttons */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          appendAdminSellerAudit(
                            seller,
                            'दुकान खोली (Admin Inspect)',
                            `Owner: ${seller.ownerName || '—'}`
                          );
                          setInspectedSeller(seller);
                        }}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#3E2723] hover:bg-[#2E1D19] text-[#FFE500] text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Store className="w-3.5 h-3.5" />
                        <span>🏪 दुकान खोलें (Inspect)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setActiveVideoCallSeller(seller)}
                        className="min-h-[38px] px-3.5 rounded-xl bg-gradient-to-r from-indigo-600 to-violet-600 hover:from-indigo-700 hover:to-violet-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
                      >
                        <Video className="w-3.5 h-3.5" />
                        <span>📹 लाइव वीडियो बात करें (Live Video Call)</span>
                      </button>
                      <a
                        href={buildSellerWhatsAppShareUrl(seller)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[38px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5"
                      >
                        <Share2 className="w-3.5 h-3.5" />
                        <span>💬 WhatsApp PIN</span>
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPinSellerId(seller.id);
                          setEditPinValue('');
                          setEditingCommSellerId(null);
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>🔑 PIN बदलें</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingCommSellerId(seller.id);
                          setEditCommValue(String(seller.commissionPercent));
                          setEditingPinSellerId(null);
                        }}
                        className="min-h-[38px] px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Percent className="w-3.5 h-3.5" />
                        <span>कमीशन %</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleBlockSeller(seller)}
                        className={`min-h-[38px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer ${
                          seller.active
                            ? 'bg-red-100 hover:bg-red-200 text-red-800'
                            : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900'
                        }`}
                      >
                        {seller.active ? (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            <span>🚫 Block Only This Seller</span>
                          </>
                        ) : (
                          <>
                            <UserCheck className="w-3.5 h-3.5" />
                            <span>✅ Unblock (चालू करें)</span>
                          </>
                        )}
                      </button>
                      {confirmDeleteId === seller.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDeleteSeller(seller)}
                            className="min-h-[36px] px-2.5 rounded-lg bg-red-600 text-white text-xs font-extrabold cursor-pointer"
                          >
                            हाँ, हटाएं
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[36px] px-2 rounded-lg bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                          >
                            नहीं
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(seller.id)}
                          className="min-h-[38px] px-3 rounded-xl bg-white border border-slate-200 hover:bg-red-50 text-slate-600 hover:text-red-700 text-xs font-extrabold inline-flex items-center gap-1 cursor-pointer"
                          title="दुकानदार हटाएं (Delete)"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: PENDING PRODUCT APPROVALS */}
      {subTab === 'approvals' && (
        <div className="space-y-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setApprovalFilter('pending')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold cursor-pointer ${
                approvalFilter === 'pending'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'bg-amber-50 text-amber-900 border border-amber-200'
              }`}
            >
              ⏳ Pending Approval ({pendingProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setApprovalFilter('approved')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold cursor-pointer ${
                approvalFilter === 'approved'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-emerald-50 text-emerald-900 border border-emerald-200'
              }`}
            >
              ✅ Approved Live ({approvedSellerProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setApprovalFilter('rejected')}
              className={`min-h-[38px] px-3.5 rounded-xl text-xs font-extrabold cursor-pointer ${
                approvalFilter === 'rejected'
                  ? 'bg-red-600 text-white shadow-xs'
                  : 'bg-red-50 text-red-900 border border-red-200'
              }`}
            >
              ❌ Rejected ({rejectedSellerProducts.length})
            </button>
          </div>

          {forceLoadAllSellerMode && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <div className="font-bold">
                Force Load Active: sellerId / origin filters ignored ({displayedApprovalProducts.length} items shown from Firestore, local cache & sync)
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void inspectFirestoreApprovalCollections(true)}
                  disabled={firestoreDiag.loading}
                  className="px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-60 text-white font-bold cursor-pointer"
                >
                  {firestoreDiag.loading ? 'Loading...' : 'Reload All'}
                </button>
                <button
                  type="button"
                  onClick={() => setForceLoadAllSellerMode(false)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-amber-900 font-bold cursor-pointer"
                >
                  Reset Filter
                </button>
              </div>
            </div>
          )}

          {displayedApprovalProducts.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2.5">
              <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
              <p className="font-display font-extrabold text-sm text-slate-900">
                {approvalFilter === 'pending'
                  ? 'कोई पेंडिंग सेलर प्रोडक्ट नहीं है!'
                  : approvalFilter === 'approved'
                    ? 'अभी कोई अप्रूव्ड सेलर प्रोडक्ट नहीं है।'
                    : 'कोई रिजेक्टेड प्रोडक्ट नहीं है।'}
              </p>
              <p className="text-xs text-slate-500">
                जब कोई दुकानदार नया प्रोडक्ट अपलोड करेगा, तो वह पहले यहाँ आपकी मंज़ूरी के लिए
                दिखेगा। बिना आपकी मंज़ूरी के कोई भी प्रोडक्ट ग्राहक को नहीं दिखेगा।
              </p>

              {/* Compact Firestore read-only diagnostic line */}
              <div className="mt-3 pt-3 border-t border-slate-200/80 space-y-2">
                <p className="text-[11px] font-mono text-slate-600 break-all leading-relaxed">
                  project: <span className="font-bold text-slate-800">{firebaseConfig.projectId}</span>
                  {' · '}uid:{' '}
                  <span className="font-bold text-slate-800">
                    {firestoreDiag.authUid ?? auth.currentUser?.uid ?? 'signed-out'}
                  </span>
                  {' · '}
                  {(['products', 'pending_products', 'seller_products'] as const).map(
                    (colName, idx) => {
                      const info = firestoreDiag.collections[colName];
                      return (
                        <React.Fragment key={colName}>
                          {idx > 0 ? ' | ' : ''}
                          <span className="font-bold text-slate-800">{colName}</span>:{' '}
                          {firestoreDiag.loading
                            ? '...'
                            : info.error
                              ? `err(${info.error})`
                              : info.total === null
                                ? '—'
                                : `${info.total} (pending:${info.pendingCount ?? 0})`}
                        </React.Fragment>
                      );
                    }
                  )}
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void inspectFirestoreApprovalCollections(true)}
                    disabled={firestoreDiag.loading}
                    className="min-h-[36px] px-3.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {firestoreDiag.loading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" />
                    )}
                    <span>Force Load All Seller Products</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void inspectFirestoreApprovalCollections(false)}
                    disabled={firestoreDiag.loading}
                    className="min-h-[36px] px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Recheck Counts
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
              <input
                ref={replacePhotoInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => void handleReplaceApprovalPhotoSelected(e)}
              />
              {displayedApprovalProducts.map((product) => {
                const rawThumb = getPendingCardThumbUrl(product);
                const thumb = rawThumb && !brokenThumbIds[product.id] ? rawThumb : '';
                const isReplacing = replacingPhotoId === product.id;
                const isRejecting = rejectingProductId === product.id;

                return (
                  <div
                    key={product.id}
                    className="rounded-2xl bg-white border-2 border-slate-200 p-3.5 space-y-3 shadow-2xs"
                  >
                    <div className="flex gap-3">
                      <div className="w-[72px] shrink-0 flex flex-col items-center gap-1.5">
                        <div className="w-[72px] h-[72px] min-w-[72px] min-h-[72px] rounded-xl bg-slate-200 border border-slate-300 overflow-hidden flex flex-col items-center justify-center text-slate-500">
                          {thumb ? (
                            <img
                              src={thumb}
                              alt={product.title}
                              className="w-[72px] h-[72px] object-cover block"
                              loading="lazy"
                              decoding="async"
                              onError={() =>
                                setBrokenThumbIds((prev) => ({
                                  ...prev,
                                  [product.id]: true,
                                }))
                              }
                            />
                          ) : (
                            <>
                              <Package className="w-6 h-6 text-slate-500" />
                              <span className="text-[9px] font-bold leading-tight mt-0.5 text-slate-600">
                                No Photo
                              </span>
                            </>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={isReplacing}
                          onClick={() => triggerReplaceApprovalPhoto(product)}
                          className="w-[72px] px-1 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-[9px] font-extrabold text-slate-800 leading-tight text-center cursor-pointer disabled:opacity-60"
                        >
                          {isReplacing ? 'Saving...' : 'Replace Photo'}
                        </button>
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-teal-50 text-teal-900 border border-teal-200 text-[10px] font-extrabold">
                            🏪 {product.sellerShopName || 'Partner Shop'}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[10px] font-bold">
                            {product.primaryCategory}
                          </span>
                        </div>
                        <h4 className="font-display font-extrabold text-sm text-slate-900 line-clamp-2">
                          {product.title}
                        </h4>
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-black text-emerald-700">
                            {formatINR(product.price)}
                          </span>
                          {product.mrp > product.price && (
                            <span className="line-through text-slate-400">
                              {formatINR(product.mrp)}
                            </span>
                          )}
                          <span className="text-slate-600 font-semibold">
                            • साइज़: {(product.sizes || []).join(', ')}
                          </span>
                        </div>
                        {product.sellerSubmittedAt && (
                          <p className="text-[10px] text-slate-500">
                            अपलोड समय: {product.sellerSubmittedAt}
                          </p>
                        )}
                        {product.sellerRejectionReason && (
                          <p className="text-[11px] font-bold text-red-700 bg-red-50 px-2 py-1 rounded-lg">
                            रिजेक्शन कारण: {product.sellerRejectionReason}
                          </p>
                        )}
                      </div>
                    </div>

                    {isRejecting ? (
                      <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 space-y-2">
                        <input
                          type="text"
                          value={rejectReasonInput}
                          onChange={(e) => setRejectReasonInput(e.target.value)}
                          placeholder="रिजेक्ट करने का कारण (वैकल्पिक — जैसे साफ फोटो डालें)"
                          className="w-full h-9 px-3 rounded-lg bg-white border border-red-300 text-xs font-semibold"
                        />
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleRejectProduct(product)}
                            className="h-9 px-3.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-extrabold cursor-pointer"
                          >
                            ❌ कन्फर्म Reject
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingProductId(null);
                              setRejectReasonInput('');
                            }}
                            className="h-9 px-3 rounded-lg bg-white border border-slate-300 text-xs font-bold text-slate-700 cursor-pointer"
                          >
                            वापस
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex flex-wrap items-center gap-2">
                        {product.sellerApprovalStatus !== 'approved' && (
                          <button
                            type="button"
                            onClick={() => handleApproveProduct(product)}
                            className="flex-1 min-h-[40px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>✅ Approve (लाइव करें)</span>
                          </button>
                        )}
                        {product.sellerApprovalStatus !== 'rejected' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRejectingProductId(product.id);
                              setRejectReasonInput('');
                            }}
                            className="min-h-[40px] px-3 rounded-xl bg-red-100 hover:bg-red-200 text-red-800 text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <XCircle className="w-4 h-4" />
                            <span>Reject</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleToggleHideProduct(product)}
                          className={`min-h-[40px] px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer border ${
                            product.isHiddenFromStore
                              ? 'bg-amber-100 border-amber-300 text-amber-900 hover:bg-amber-200'
                              : 'bg-slate-100 border-slate-300 text-slate-800 hover:bg-slate-200'
                          }`}
                        >
                          {product.isHiddenFromStore ? (
                            <>
                              <Eye className="w-3.5 h-3.5" />
                              <span>Unhide</span>
                            </>
                          ) : (
                            <>
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>Hide</span>
                            </>
                          )}
                        </button>
                        {confirmDeleteProdId === product.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleDeleteApprovalProduct(product)}
                              className="min-h-[40px] px-2.5 rounded-xl bg-rose-700 hover:bg-rose-800 text-white text-xs font-extrabold cursor-pointer"
                            >
                              Confirm Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteProdId(null)}
                              className="min-h-[40px] px-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-bold cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteProdId(product.id)}
                            className="min-h-[40px] px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-xs font-extrabold inline-flex items-center justify-center gap-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 3: COMMISSION & PAYOUT LEDGER */}
      {subTab === 'payouts' && (
        <div className="space-y-4">
          {/* Admin Commission Manager (Global % · Per-Category % · Reverse Shipping Fee) */}
          <div className="p-4 rounded-2xl bg-gradient-to-br from-teal-50 to-emerald-50 border border-teal-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-display font-extrabold text-sm text-teal-950 flex items-center gap-1.5">
                <Percent className="w-4 h-4 text-teal-700" />
                <span>एडमिन कमीशन मैनेजर (Global / Category / Per-Seller Override)</span>
              </p>
              <span className="text-[11px] font-bold text-teal-800">
                ऑटो-हिसाब सूत्र: बिक्री − कमीशन − रिटर्न कटौती − रिवर्स शिपिंग = शुद्ध देय
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-white border border-teal-200 flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    ग्लोबल कमीशन (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={globalCommDraft}
                    onChange={(e) => setGlobalCommDraft(e.target.value)}
                    className="w-20 h-9 px-2 rounded-lg border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    रिवर्स शिपिंग शुल्क (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={reverseFeeDraft}
                    onChange={(e) => setReverseFeeDraft(e.target.value)}
                    className="w-24 h-9 px-2 rounded-lg border border-slate-300 font-bold"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveGlobalCommission}
                  className="h-9 px-3.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white font-extrabold cursor-pointer"
                >
                  सेव करें
                </button>
              </div>

              <div className="p-3 rounded-xl bg-white border border-teal-200 flex flex-wrap items-end gap-2">
                <div>
                  <label className="block text-[10px] font-bold text-slate-600 mb-1">
                    कैटेगरी कमीशन (%)
                  </label>
                  <select
                    value={catOverrideName}
                    onChange={(e) => setCatOverrideName(e.target.value)}
                    className="h-9 px-2 rounded-lg border border-slate-300 font-bold bg-white"
                  >
                    {(storeSettings.categories || [])
                      .filter((c) => c.id !== 'All')
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.label}
                        </option>
                      ))}
                  </select>
                </div>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={catOverridePct}
                  onChange={(e) => setCatOverridePct(e.target.value)}
                  placeholder="%"
                  className="w-16 h-9 px-2 rounded-lg border border-slate-300 font-bold"
                />
                <button
                  type="button"
                  onClick={handleSaveCategoryCommission}
                  className="h-9 px-3 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-extrabold cursor-pointer"
                >
                  कैटेगरी जोड़ें
                </button>
              </div>
            </div>

            {Object.keys(normalizedCommCfg.categoryPercents).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Object.entries(normalizedCommCfg.categoryPercents).map(([cat, pct]) => (
                  <span
                    key={cat}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-teal-300 text-[11px] font-bold text-teal-950"
                  >
                    {cat}: {pct}%
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...normalizedCommCfg.categoryPercents };
                        delete next[cat];
                        onUpdateStoreSettings({
                          ...storeSettings,
                          commissionConfig: {
                            ...normalizedCommCfg,
                            categoryPercents: next,
                          },
                        });
                      }}
                      className="text-red-600 hover:text-red-800 cursor-pointer"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
            {commSavedNote && (
              <p className="text-xs font-extrabold text-emerald-800">{commSavedNote}</p>
            )}
          </div>

          {/* Summary KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
              <p className="text-[11px] font-bold text-slate-500">
                कुल सेलर डिलीवर्ड बिक्री
              </p>
              <p className="font-display font-black text-lg sm:text-xl text-slate-900 mt-1 tabular-nums">
                {formatINR(totals.deliveredSales)}
              </p>
            </div>
            <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
              <p className="text-[11px] font-bold text-emerald-800">
                ओनर कुल कमीशन कमाई
              </p>
              <p className="font-display font-black text-lg sm:text-xl text-emerald-700 mt-1 tabular-nums">
                {formatINR(totals.ownerCommission)}
              </p>
            </div>
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200">
              <p className="text-[11px] font-bold text-rose-800">
                रिटर्न + रिवर्स शिपिंग कटौती
              </p>
              <p className="font-display font-black text-lg sm:text-xl text-rose-700 mt-1 tabular-nums">
                -{formatINR(totals.returnDeductions + totals.reverseShippingFees)}
              </p>
            </div>
            <div className="p-3.5 rounded-2xl bg-teal-50 border border-teal-200">
              <p className="text-[11px] font-bold text-teal-800">
                दुकानदारों को कुल देय (Net Payable)
              </p>
              <p className="font-display font-black text-lg sm:text-xl text-teal-900 mt-1 tabular-nums">
                {formatINR(totals.netPayable)}
              </p>
            </div>
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
              <p className="text-[11px] font-bold text-amber-800">
                प्रोसेसिंग / इन-ट्रांजिट बिक्री
              </p>
              <p className="font-display font-black text-lg sm:text-xl text-amber-900 mt-1 tabular-nums">
                {formatINR(totals.processingSales)}
              </p>
            </div>
          </div>

          {payoutLedger.length === 0 ? (
            <div className="p-8 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center text-sm font-bold text-slate-500">
              अभी कोई दुकानदार बिक्री रिकॉर्ड उपलब्ध नहीं है।
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl border border-slate-200">
              <table className="w-full text-left border-collapse text-xs sm:text-sm">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 font-extrabold border-b border-slate-200">
                    <th className="p-3">दुकान (Shop)</th>
                    <th className="p-3">GST / बैंक खाता</th>
                    <th className="p-3 text-right">ऑर्डर</th>
                    <th className="p-3 text-right">डिलीवर्ड बिक्री</th>
                    <th className="p-3 text-right">कमीशन %</th>
                    <th className="p-3 text-right">ओनर कमीशन</th>
                    <th className="p-3 text-right">रिटर्न / रिवर्स शुल्क</th>
                    <th className="p-3 text-right">सेलर को देय (Payable)</th>
                    <th className="p-3 text-right">सेटलमेंट (Settlement)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 bg-white">
                  {payoutLedger.map((row) => {
                    const rowMob = (row.mobile || '')
                      .replace(/\D/g, '')
                      .slice(-10);
                    const rowKyc =
                      kycAppById.get(row.sellerId) ||
                      (rowMob ? kycAppById.get(`mob:${rowMob}`) : undefined);
                    const rowSync = syncedSellerById.get(row.sellerId);
                    const gst = rowKyc?.gstNumber || rowSync?.gstNumber;
                    const bankNum =
                      rowKyc?.bankAccountNumber || rowSync?.bankAccountNumber;
                    const ifsc = rowKyc?.bankIfsc || rowSync?.bankIfsc;
                    const upi = rowKyc?.sellerUpiId || rowSync?.sellerUpiId;
                    const settlement =
                      storeSettings.sellerSettlements?.[row.sellerId];
                    const isFullySettled =
                      Boolean(settlement) &&
                      (settlement?.settledAmount || 0) >= row.netPayable;
                    const pendingDelta = settlement
                      ? Math.max(0, row.netPayable - settlement.settledAmount)
                      : row.netPayable;

                    return (
                      <tr key={row.sellerId} className="hover:bg-slate-50">
                        <td className="p-3">
                          <p className="font-extrabold text-slate-900">
                            {row.shopName}
                          </p>
                          {row.ownerName && (
                            <p className="text-[11px] text-slate-500">
                              {row.ownerName} {row.mobile ? `· ${row.mobile}` : ''}
                            </p>
                          )}
                        </td>
                        <td className="p-3 text-[11px] text-slate-700">
                          {gst || bankNum || upi ? (
                            <div className="space-y-0.5">
                              {gst && (
                                <p className="font-mono font-bold text-slate-900">
                                  GST: {gst}
                                </p>
                              )}
                              {bankNum && (
                                <p>
                                  A/C ••••{bankNum.slice(-4)}
                                  {ifsc ? ` (${ifsc})` : ''}
                                </p>
                              )}
                              {upi && <p className="font-mono">UPI: {upi}</p>}
                            </div>
                          ) : (
                            <span className="text-slate-400">KYC में बैंक नहीं</span>
                          )}
                        </td>
                        <td className="p-3 text-right font-bold tabular-nums">
                          {row.deliveredOrderIds.size} / {row.totalOrderIds.size}
                        </td>
                        <td className="p-3 text-right font-extrabold text-slate-900 tabular-nums">
                          {formatINR(row.deliveredSales)}
                        </td>
                        <td className="p-3 text-right font-bold text-teal-800 tabular-nums">
                          {row.commissionPercent}%
                        </td>
                        <td className="p-3 text-right font-extrabold text-emerald-700 tabular-nums">
                          {formatINR(row.ownerCommission)}
                        </td>
                        <td className="p-3 text-right font-bold text-rose-700 tabular-nums">
                          {row.returnDeductions > 0 || row.reverseShippingFees > 0 ? (
                            <div>
                              <div>-{formatINR(row.returnDeductions)}</div>
                              {row.reverseShippingFees > 0 && (
                                <p className="text-[10px] text-rose-600">
                                  शुल्क: -{formatINR(row.reverseShippingFees)}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-slate-400">₹0</span>
                          )}
                        </td>
                        <td className="p-3 text-right font-black text-teal-950 tabular-nums">
                          <div>{formatINR(row.netPayable)}</div>
                          {settlement && pendingDelta > 0 && (
                            <p className="text-[10px] font-bold text-amber-700">
                              बाकी: {formatINR(pendingDelta)}
                            </p>
                          )}
                        </td>
                        <td className="p-3 text-right">
                          {row.netPayable <= 0 ? (
                            <span className="inline-block px-2 py-1 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold">
                              ₹0 देय
                            </span>
                          ) : isFullySettled && settlement ? (
                            <div className="inline-flex flex-col items-end gap-1">
                              <span className="px-2 py-1 rounded-lg bg-emerald-100 text-emerald-800 text-[11px] font-extrabold">
                                ✅ सेटल ({formatINR(settlement.settledAmount)})
                              </span>
                              <span className="text-[10px] text-slate-500">
                                {settlement.settledAt}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  handleResetSellerSettlement(
                                    row.sellerId,
                                    row.shopName
                                  )
                                }
                                className="text-[10px] font-bold text-slate-500 hover:text-rose-700 underline cursor-pointer"
                              >
                                पेंडिंग पर रीसेट करें
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex flex-col items-end gap-1">
                              {settlement && (
                                <span className="text-[10px] font-bold text-emerald-700">
                                  पूर्व सेटल: {formatINR(settlement.settledAmount)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  handleSettleSellerPayout(
                                    row.sellerId,
                                    row.shopName,
                                    row.netPayable
                                  )
                                }
                                className="min-h-[34px] px-2.5 rounded-lg bg-teal-700 hover:bg-teal-800 text-white text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer shadow-2xs"
                              >
                                💸 पेआउट सेटल करें
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Admin-to-Seller Direct Live Video Call Overlay */}
      {activeVideoCallSeller && (
        <AdminSellerVideoCallModal
          mode="outgoing"
          sellerId={activeVideoCallSeller.id}
          sellerShopName={activeVideoCallSeller.shopName}
          sellerOwnerName={activeVideoCallSeller.ownerName}
          sellerMobile={activeVideoCallSeller.mobile}
          sellerIsOnline={Boolean(
            sellerPresenceMap[activeVideoCallSeller.id]?.online
          )}
          storeSettings={storeSettings}
          onClose={() => setActiveVideoCallSeller(null)}
        />
      )}
      {/* Admin-Scoped Seller Panel Inspector Overlay (Lazy-loaded, zero PIN change) */}
      {inspectedSeller && (
        <div className="fixed inset-0 z-[140] bg-white overflow-y-auto">
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-[#F0FDFA] p-6 text-center">
                <div className="space-y-2">
                  <Loader2 className="w-7 h-7 animate-spin text-[#0F766E] mx-auto" />
                  <p className="text-sm font-extrabold text-slate-800">
                    दुकान पैनल लोड हो रहा है ({inspectedSeller.shopName})...
                  </p>
                  <button
                    type="button"
                    onClick={() => setInspectedSeller(null)}
                    className="mt-2 min-h-[38px] px-4 rounded-xl bg-slate-900 text-white text-xs font-extrabold cursor-pointer"
                  >
                    ← एडमिन में वापस
                  </button>
                </div>
              </div>
            }
          >
            <LazySellerApp
              products={products}
              orders={orders}
              storeSettings={storeSettings}
              adminInspectSeller={{
                id: inspectedSeller.id,
                shopName: inspectedSeller.shopName,
                ownerName: inspectedSeller.ownerName,
                mobile: inspectedSeller.mobile,
                shopAddress: inspectedSeller.shopAddress,
                commissionPercent: inspectedSeller.commissionPercent,
                pinVersion: inspectedSeller.pinVersion,
              }}
              onAdminInspectAction={(action, details) =>
                appendAdminSellerAudit(inspectedSeller, action, details)
              }
              onExit={() => setInspectedSeller(null)}
              onAddProduct={(p) => {
                appendAdminSellerAudit(inspectedSeller, 'प्रोडक्ट जोड़ा गया', p.title);
                onAddProduct?.(p);
              }}
              onUpdateProduct={(productId, updates) => {
                appendAdminSellerAudit(
                  inspectedSeller,
                  'प्रोडक्ट / स्टॉक अपडेट',
                  productId
                );
                onUpdateProduct(productId, updates);
              }}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
};
